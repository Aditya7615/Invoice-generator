import crypto from 'node:crypto';
import {
  PRODUCTS,
  DEFAULT_SETTINGS,
  DEFAULT_NEXT_INVOICE,
  computeNextInvoice,
  normalizeBillPayload,
  normalizeSettingsPayload,
  round2,
  cleanText,
} from './domain.js';
import { AppError, isStorageConflict } from './errors.js';

function createMutex() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const result = tail.then(fn, fn);
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
}

function validId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(id);
}

function normalizeNext(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 999999999) return DEFAULT_NEXT_INVOICE;
  return n;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CAS_ATTEMPTS = 25;
const backoffMs = (attempt) => Math.floor(Math.random() * Math.min(3000, 40 * 2 ** Math.min(attempt, 6)));

export function summarizeBill(bill) {
  return {
    id: bill.id,
    invoiceNo: bill.invoiceNo,
    dated: bill.dated,
    partyName: bill.partyName,
    partyGST: bill.partyGST || '',
    partyState: bill.partyState || '',
    stateCode: bill.stateCode || '',
    placeOfSupply: bill.placeOfSupply || '',
    taxMode: bill.taxMode,
    taxRate: bill.taxRate,
    subtotal: bill.subtotal,
    discount: bill.discount,
    taxable: bill.taxable,
    cgst: bill.cgst,
    sgst: bill.sgst,
    igst: bill.igst,
    taxTotal: bill.taxTotal ?? round2((bill.cgst || 0) + (bill.sgst || 0) + (bill.igst || 0)),
    grand: bill.grand,
    totalQty: bill.totalQty,
    itemCount: bill.items.length,
    itemsPreview: bill.items.map((it) => `${it.description} (HSN ${it.hsn}) × ${it.qty}`).join(', '),
    createdAt: bill.createdAt,
    updatedAt: bill.updatedAt,
  };
}

function sortSummaries(list) {
  return [...list].sort((a, b) => {
    const an = /^\d+$/.test(a.invoiceNo) ? Number(a.invoiceNo) : null;
    const bn = /^\d+$/.test(b.invoiceNo) ? Number(b.invoiceNo) : null;
    if (an !== null && bn !== null && an !== bn) return bn - an;
    if (a.dated !== b.dated) return String(b.dated).localeCompare(String(a.dated));
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export function createBillRepository(storage, { prefix = 'invoice-app' } = {}) {
  const kState = `${prefix}/meta/state.json`;
  const kSettings = `${prefix}/meta/settings.json`;
  const kShardPrefix = `${prefix}/meta/index/`;
  const shardKey = (month) => `${kShardPrefix}${month}.json`;
  const billKey = (id) => `${prefix}/bills/${id}.json`;
  const numberKey = (invoiceNo) =>
    `${prefix}/numbers/${encodeURIComponent(String(invoiceNo).trim().toUpperCase())}.json`;

  const mutex = createMutex();

  async function casWrite(key, etag, value) {
    if (etag) return storage.writeJson(key, value, { ifMatch: etag });
    return storage.writeJson(key, value, { allowOverwrite: false });
  }

  async function readState() {
    const rec = await storage.readJson(kState);
    return { nextInvoice: normalizeNext(rec?.data?.nextInvoice), etag: rec?.etag ?? null };
  }

  async function getNextInvoice() {
    return (await readState()).nextInvoice;
  }

  async function updateStateValue(compute) {
    for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt += 1) {
      const state = await readState();
      const nextValue = normalizeNext(compute(state.nextInvoice));
      if (state.etag && nextValue === state.nextInvoice) return nextValue;
      try {
        await casWrite(kState, state.etag, { nextInvoice: nextValue, updatedAt: new Date().toISOString() });
        return nextValue;
      } catch (err) {
        if (!isStorageConflict(err)) throw err;
        await sleep(backoffMs(attempt));
      }
    }
    throw new AppError(503, 'Invoice counter is busy. Please retry saving.', 'COUNTER_BUSY');
  }

  async function allocateNextNumber() {
    return (await updateStateValue((current) => current + 1)) - 1;
  }

  async function advanceNextInvoice(invoiceNo) {
    return updateStateValue((current) => computeNextInvoice(current, invoiceNo));
  }

  async function setNextInvoice(value) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 999999999) {
      throw new AppError(400, 'Next invoice number must be a positive whole number.', 'INVALID_COUNTER');
    }
    return updateStateValue(() => n);
  }

  async function getSettings() {
    const rec = await storage.readJson(kSettings);
    const merged = { ...DEFAULT_SETTINGS, ...(rec?.data || {}) };
    if (!Array.isArray(merged.terms)) merged.terms = [...DEFAULT_SETTINGS.terms];
    return merged;
  }

  async function saveSettings(input) {
    for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt += 1) {
      const rec = await storage.readJson(kSettings);
      const current = { ...DEFAULT_SETTINGS, ...(rec?.data || {}) };
      const next = normalizeSettingsPayload(input, current);
      try {
        await casWrite(kSettings, rec?.etag || null, next);
        return next;
      } catch (err) {
        if (!isStorageConflict(err)) throw err;
        await sleep(backoffMs(attempt));
      }
    }
    throw new AppError(503, 'Settings are busy. Please retry.', 'SETTINGS_BUSY');
  }

  function monthOf(dated) {
    const m = String(dated || '').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(m) ? m : 'unknown';
  }

  async function mutateShard(month, mutator) {
    const key = shardKey(month);
    for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt += 1) {
      const rec = await storage.readJson(key);
      const bills = Array.isArray(rec?.data?.bills) ? rec.data.bills : [];
      const nextBills = sortSummaries(mutator(bills));
      try {
        await casWrite(key, rec?.etag || null, { month, bills: nextBills, updatedAt: new Date().toISOString() });
        return nextBills;
      } catch (err) {
        if (!isStorageConflict(err)) throw err;
        await sleep(backoffMs(attempt));
      }
    }
    throw new AppError(503, 'Bill list is busy. Please retry saving.', 'INDEX_BUSY');
  }

  async function readShards(from = '', to = '') {
    const fromMonth = /^\d{4}-\d{2}/.test(from) ? from.slice(0, 7) : '';
    const toMonth = /^\d{4}-\d{2}/.test(to) ? to.slice(0, 7) : '';
    const keys = (await storage.listKeys(kShardPrefix)).filter((k) => k.endsWith('.json'));
    const selected = keys.filter((k) => {
      const m = k.slice(kShardPrefix.length, -5);
      if (m === 'unknown') return true;
      if (fromMonth && m < fromMonth) return false;
      if (toMonth && m > toMonth) return false;
      return true;
    });
    const records = await Promise.all(selected.map((k) => storage.readJson(k)));
    const seen = new Set();
    const all = [];
    for (const rec of records) {
      for (const b of Array.isArray(rec?.data?.bills) ? rec.data.bills : []) {
        if (!seen.has(b.id)) {
          seen.add(b.id);
          all.push(b);
        }
      }
    }
    return all;
  }

  async function claimNumber(invoiceNo, id) {
    const key = numberKey(invoiceNo);
    try {
      await storage.writeJson(key, { id, invoiceNo, claimedAt: new Date().toISOString() }, { allowOverwrite: false });
    } catch (err) {
      if (!isStorageConflict(err)) throw err;
      const existing = await storage.readJson(key);
      if (existing?.data?.id === id) return;
      throw new AppError(
        409,
        `Invoice number ${invoiceNo} already exists. Open it from Saved Bills to edit it, or use a different invoice number.`,
        'DUPLICATE_INVOICE'
      );
    }
  }

  async function releaseNumber(invoiceNo, id) {
    try {
      const key = numberKey(invoiceNo);
      const rec = await storage.readJson(key);
      if (rec?.data?.id === id) {
        await storage.deleteJson(key, { ifMatch: rec.etag });
      }
    } catch (err) {
      console.warn('Could not release invoice number index key:', invoiceNo, err?.message);
    }
  }

  async function writeBillRecord(bill, etag = null) {
    if (etag) return storage.writeJson(billKey(bill.id), bill, { ifMatch: etag });
    return storage.writeJson(billKey(bill.id), bill, { allowOverwrite: true });
  }

  async function createBill(payload) {
    return mutex.run(async () => {
      const settings = await getSettings();
      const autoAllocate =
        !payload || payload.invoiceNo === undefined || String(payload.invoiceNo).trim() === '';
      const id = crypto.randomUUID();

      for (let attempt = 0; attempt < 15; attempt += 1) {
        const candidateNo = autoAllocate ? String(await allocateNextNumber()) : payload.invoiceNo;
        const normalized = normalizeBillPayload({ ...payload, invoiceNo: candidateNo }, settings);
        const now = new Date().toISOString();
        const bill = { id, ...normalized, createdAt: now, updatedAt: now };

        try {
          await claimNumber(bill.invoiceNo, bill.id);
        } catch (err) {
          if (autoAllocate && err?.code === 'DUPLICATE_INVOICE') continue;
          throw err;
        }

        try {
          await storage.writeJson(billKey(bill.id), bill, { allowOverwrite: false });
          await mutateShard(monthOf(bill.dated), (bills) => [
            summarizeBill(bill),
            ...bills.filter((b) => b.id !== bill.id),
          ]);
        } catch (err) {
          await storage.deleteJson(billKey(bill.id)).catch(() => {});
          await releaseNumber(bill.invoiceNo, bill.id);
          throw err;
        }

        const nextInvoice = await advanceNextInvoice(bill.invoiceNo);
        return { bill, nextInvoice };
      }

      throw new AppError(
        409,
        'Could not allocate an unused invoice number automatically. Please set the next invoice number in Settings.',
        'NUMBER_ALLOCATION_BUSY'
      );
    });
  }

  async function getBill(id) {
    if (!validId(id)) throw new AppError(400, 'Invalid bill id.', 'INVALID_ID');
    const rec = await storage.readJson(billKey(id));
    if (!rec) throw new AppError(404, 'This bill could not be found. It may have been deleted.', 'BILL_NOT_FOUND');
    return { bill: rec.data, etag: rec.etag };
  }

  async function updateBill(id, payload) {
    return mutex.run(async () => {
      const { bill: existing, etag } = await getBill(id);
      const settings = await getSettings();
      const normalized = normalizeBillPayload(payload, settings);
      const updated = {
        ...existing,
        ...normalized,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      };

      const oldNo = existing.invoiceNo;
      const noChanged = oldNo.toUpperCase() !== updated.invoiceNo.toUpperCase();
      if (noChanged) {
        await claimNumber(updated.invoiceNo, updated.id);
      }

      try {
        await writeBillRecord(updated, etag);
        const newMonth = monthOf(updated.dated);
        const oldMonth = monthOf(existing.dated);
        if (oldMonth !== newMonth) {
          await mutateShard(oldMonth, (bills) => bills.filter((b) => b.id !== updated.id));
        }
        await mutateShard(newMonth, (bills) => [
          summarizeBill(updated),
          ...bills.filter((b) => b.id !== updated.id),
        ]);
      } catch (err) {
        if (noChanged) await releaseNumber(updated.invoiceNo, updated.id);
        throw err;
      }

      if (noChanged) await releaseNumber(oldNo, updated.id);
      const nextInvoice = await advanceNextInvoice(updated.invoiceNo);
      return { bill: updated, nextInvoice };
    });
  }

  async function deleteBill(id) {
    return mutex.run(async () => {
      const { bill } = await getBill(id);
      await storage.deleteJson(billKey(id));
      await releaseNumber(bill.invoiceNo, id);
      await mutateShard(monthOf(bill.dated), (bills) => bills.filter((b) => b.id !== id));
      return { ok: true, id, nextInvoice: await getNextInvoice() };
    });
  }

  async function listBills({ q = '', from = '', to = '' } = {}) {
    const bills = await readShards(from, to);
    const query = cleanText(q, 80).toLowerCase();
    const filtered = sortSummaries(bills).filter((b) => {
      if (from && String(b.dated) < from) return false;
      if (to && String(b.dated) > to) return false;
      if (!query) return true;
      return [b.invoiceNo, b.partyName, b.partyGST, b.partyState, b.itemsPreview]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(query));
    });

    const stats = {
      count: filtered.length,
      totalSales: round2(filtered.reduce((s, b) => s + (Number(b.grand) || 0), 0)),
      totalTaxable: round2(filtered.reduce((s, b) => s + (Number(b.taxable) || 0), 0)),
      totalTax: round2(filtered.reduce((s, b) => s + (Number(b.taxTotal) || 0), 0)),
    };
    return { bills: filtered, stats };
  }

  async function bootstrap() {
    const [nextInvoice, settings, listed] = await Promise.all([
      getNextInvoice(),
      getSettings(),
      listBills(),
    ]);
    return {
      products: PRODUCTS,
      nextInvoice,
      settings,
      bills: listed.bills,
      stats: listed.stats,
      storageKind: storage.kind,
    };
  }

  return {
    getNextInvoice,
    setNextInvoice,
    getSettings,
    saveSettings,
    createBill,
    getBill: async (id) => (await getBill(id)).bill,
    updateBill,
    deleteBill,
    listBills,
    bootstrap,
  };
}
