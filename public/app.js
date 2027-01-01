import { buildInvoiceHtml, calcBillTotals, amountInWords, fmtMoney, fmtDate, escapeHtml } from '/invoice-html.js';

const DEFAULT_PRODUCTS = [
  { id: 'kids-suit', name: 'Kids Suit', hsn: '6111', unit: 'Pcs.' },
  { id: 'lower', name: 'Lower', hsn: '6103', unit: 'Pcs.' },
  { id: 'nekar', name: 'Nekar', hsn: '6103', unit: 'Pcs.' },
  { id: 'tshirt', name: 'T-Shirt', hsn: '6109', unit: 'Pcs.' },
];

const DEFAULT_SETTINGS = {
  shopName: 'Garg Readymade & Hosiery',
  tagline: 'Wholesale of Readymade Item',
  greeting: 'Giriraj Dharan Ki Jai',
  gstin: '08ASZPG2729D2ZG',
  address: 'Siddhi Vinayak Complex, Sindhi Colony, Sikar House, Jaipur',
  phone: '8955262340 / 9413578134',
  placeOfSupply: 'Rajasthan (08)',
  stateCode: '08',
  partyState: 'Rajasthan',
  bankName: '',
  ifsc: '',
  acNo: '',
  branch: '',
  taxMode: 'cgst_sgst',
  taxRate: 5,
  terms: [
    'Goods once sold will not be taken back.',
    'Interest @ 24% p.a. if not paid within 15 days.',
    'Subject to Jaipur Jurisdiction Only.',
  ],
};

const UNITS = ['Pcs.', 'Dz.', 'Set', 'Pair', 'Nos.', 'Box'];
const $ = (id) => document.getElementById(id);

const state = {
  products: DEFAULT_PRODUCTS,
  settings: { ...DEFAULT_SETTINGS },
  nextInvoice: 1793,
  bills: [],
  stats: { count: 0, totalSales: 0, totalTaxable: 0, totalTax: 0 },
  pin: localStorage.getItem('garg_shop_pin') || sessionStorage.getItem('garg_shop_pin') || '',
  editingId: null,
  invoiceManual: false,
  taxManual: false,
  formInitialized: false,
  items: [],
  zoom: 0.72,
  printingBill: null,
  saving: false,
  activeView: 'new',
};

let rowSeq = 1;

function todayLocalISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast${type === 'error' ? ' error' : ''}`;
  el.textContent = message;
  $('toast-wrap').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 6500 : 4200);
}

function setCloudStatus(mode, text) {
  const pill = $('cloud-pill');
  pill.classList.toggle('offline', mode !== 'online');
  $('cloud-text').textContent = text;
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (state.pin) headers['x-shop-pin'] = state.pin;

  const res = await fetch(path, { ...options, headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));

  if (res.status === 401) {
    openPinModal(data.error || 'Please enter your shop PIN.');
    const err = new Error(data.error || 'Shop PIN required');
    err.auth = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

function openPinModal(message = '') {
  $('pin-modal').classList.remove('hidden');
  $('pin-error').textContent = message && !message.includes('PIN to continue') ? message : '';
  $('pin-input').value = '';
  setTimeout(() => $('pin-input').focus(), 60);
}

async function bootstrap() {
  try {
    const data = await api('/api/bootstrap');
    state.products = Array.isArray(data.products) && data.products.length === 4 ? data.products : DEFAULT_PRODUCTS;
    state.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
    state.nextInvoice = Number(data.nextInvoice) || 1793;
    state.bills = Array.isArray(data.bills) ? data.bills : [];
    state.stats = data.stats || computeClientStats(state.bills);

    setCloudStatus('online', 'Cloud Storage Connected');
    $('pin-modal').classList.add('hidden');
    renderQuickProducts();
    populateSettingsForm();

    if (!state.formInitialized) {
      resetForm();
      state.formInitialized = true;
    } else {
      if (!state.invoiceManual) $('f-invNo').value = String(state.nextInvoice);
      renderItems();
      refreshDerived();
    }
    renderSavedView();
    updateGlobalStats();
  } catch (err) {
    if (err.auth) {
      setCloudStatus('offline', 'Locked');
      return;
    }
    setCloudStatus('offline', 'Cloud Unavailable');
    if (!state.formInitialized) {
      resetForm();
      state.formInitialized = true;
      renderQuickProducts();
      populateSettingsForm();
      renderSavedView();
      updateGlobalStats();
    }
    toast(err.message || 'Could not connect to cloud backend.', 'error');
  }
}

function computeClientStats(bills) {
  return {
    count: bills.length,
    totalSales: Math.round(bills.reduce((s, b) => s + (Number(b.grand) || 0), 0) * 100) / 100,
    totalTaxable: Math.round(bills.reduce((s, b) => s + (Number(b.taxable) || 0), 0) * 100) / 100,
    totalTax: Math.round(bills.reduce((s, b) => s + (Number(b.taxTotal) || 0), 0) * 100) / 100,
  };
}

async function refreshBillsFromServer() {
  const data = await api('/api/bills');
  state.bills = Array.isArray(data.bills) ? data.bills : [];
  state.nextInvoice = Number(data.nextInvoice) || state.nextInvoice;
  state.stats = computeClientStats(state.bills);
  renderSavedView();
  updateGlobalStats();
}

function updateGlobalStats() {
  $('stat-next').textContent = String(state.nextInvoice);
  $('stat-count').textContent = String(state.stats.count || state.bills.length);
  $('stat-sales').textContent = '₹' + Math.round(Number(state.stats.totalSales) || 0).toLocaleString('en-IN');
  $('nav-count').textContent = String(state.bills.length);
  $('inv-hint').textContent = `Next auto: ${state.nextInvoice} · ${
    state.invoiceManual ? 'Custom number typed' : 'Auto numbering active'
  }`;
}

function makeItem(product, overrides = {}) {
  const p = product || state.products[0];
  return {
    key: rowSeq++,
    productId: p.id,
    description: p.name,
    hsn: p.hsn,
    qty: '',
    unit: p.unit || 'Pcs.',
    rate: '',
    untouched: false,
    ...overrides,
  };
}

function renderQuickProducts() {
  $('quick-products').innerHTML = state.products
    .map(
      (p) => `<button type="button" class="prod-chip" data-prod="${escapeHtml(p.id)}">
        <span class="pc-name">+ ${escapeHtml(p.name)}</span>
        <span class="pc-hsn">HSN ${escapeHtml(p.hsn)}</span>
      </button>`
    )
    .join('');
}

function renderItems() {
  $('items-body').innerHTML = state.items
    .map((it, idx) => {
      const prodOptions = state.products
        .map((p) => `<option value="${escapeHtml(p.id)}"${p.id === it.productId ? ' selected' : ''}>${escapeHtml(p.name)}</option>`)
        .join('');
      const unitList = UNITS.includes(it.unit) ? UNITS : [it.unit || 'Pcs.', ...UNITS];
      const unitOptions = unitList
        .map((u) => `<option value="${escapeHtml(u)}"${u === (it.unit || 'Pcs.') ? ' selected' : ''}>${escapeHtml(u)}</option>`)
        .join('');
      const amt = (Number(it.qty) || 0) * (Number(it.rate) || 0);
      return `<div class="item-row" data-key="${it.key}">
        <div class="row-num">${idx + 1}</div>
        <label class="ic ic-prod"><span class="m-lbl">Product</span><select class="it-prod">${prodOptions}</select></label>
        <label class="ic ic-hsn"><span class="m-lbl">HSN Code</span><input type="text" class="it-hsn" inputmode="numeric" maxlength="10" value="${escapeHtml(it.hsn)}" placeholder="HSN" /></label>
        <label class="ic ic-qty"><span class="m-lbl">Qty</span><input type="number" class="it-qty" min="0" step="any" inputmode="decimal" value="${escapeHtml(it.qty)}" placeholder="0" /></label>
        <label class="ic ic-unit"><span class="m-lbl">Unit</span><select class="it-unit">${unitOptions}</select></label>
        <label class="ic ic-rate"><span class="m-lbl">Rate ₹</span><input type="number" class="it-rate" min="0" step="0.01" inputmode="decimal" value="${escapeHtml(it.rate)}" placeholder="0.00" /></label>
        <div class="ic ic-amt"><span class="m-lbl">Amount ₹</span><div class="row-amt">₹${fmtMoney(amt)}</div></div>
        <button type="button" class="icon-del it-del" title="Remove row" aria-label="Remove item row">×</button>
      </div>`;
    })
    .join('');
}

function collectDraft() {
  const val = (id) => $(id).value.trim();
  const partyName = val('f-partyName');
  const partyAddress = val('f-partyAddress');
  const partyState = val('f-partyState') || state.settings.partyState || 'Rajasthan';
  const partyGST = val('f-partyGST').toUpperCase();
  const stateCode = val('f-stateCode') || '08';
  const same = $('same-as-billing').checked;

  return {
    invoiceNo: val('f-invNo'),
    dated: val('f-dated') || todayLocalISO(),
    copyType: $('f-copyType').value,
    placeOfSupply: val('f-placeOfSupply') || 'Rajasthan (08)',
    stateCode,
    reverseCharge: $('f-reverseCharge').value || 'N',
    grNo: val('f-grNo'),
    transport: val('f-transport'),
    delivery: val('f-delivery'),
    ewayNo: val('f-ewayNo'),
    partyName,
    partyGST,
    partyAddress,
    partyState,
    sameAsBilling: same,
    shipName: same ? partyName : val('f-shipName') || partyName,
    shipAddress: same ? partyAddress : val('f-shipAddress') || partyAddress,
    shipState: same ? partyState : val('f-shipState') || partyState,
    shipGST: same ? partyGST : val('f-shipGST').toUpperCase() || partyGST,
    bankName: val('f-bankName'),
    ifsc: val('f-ifsc').toUpperCase(),
    acNo: val('f-acNo'),
    branch: val('f-branch'),
    notes: val('f-notes'),
    taxMode: $('f-taxMode').value,
    taxRate: Number($('f-taxRate').value) || 0,
    discount: Number($('f-discount').value) || 0,
    items: state.items.map((it) => ({
      productId: it.productId,
      description: it.description,
      hsn: String(it.hsn || '').trim(),
      qty: Number(it.qty) || 0,
      unit: it.unit || 'Pcs.',
      rate: Number(it.rate) || 0,
    })),
  };
}

function refreshDerived() {
  const draft = collectDraft();
  const totals = calcBillTotals(draft.items, draft.discount, draft.taxMode, draft.taxRate);
  const rate = totals.taxRate;
  const halfRate = Math.round(rate * 50) / 100;

  $('sum-sub').textContent = '₹' + fmtMoney(totals.subtotal);
  $('sum-taxable').textContent = '₹' + fmtMoney(totals.taxable);
  $('sum-disc').textContent = '₹' + fmtMoney(totals.discount);
  $('sum-disc-row').style.display = totals.discount > 0 ? 'flex' : 'none';

  $('sum-cgst-row').style.display = totals.taxMode === 'cgst_sgst' ? 'flex' : 'none';
  $('sum-sgst-row').style.display = totals.taxMode === 'cgst_sgst' ? 'flex' : 'none';
  $('sum-igst-row').style.display = totals.taxMode === 'igst' ? 'flex' : 'none';
  $('sum-cgst-label').textContent = `CGST @ ${halfRate}%`;
  $('sum-sgst-label').textContent = `SGST @ ${halfRate}%`;
  $('sum-igst-label').textContent = `IGST @ ${rate}%`;
  $('sum-cgst').textContent = '₹' + fmtMoney(totals.cgst);
  $('sum-sgst').textContent = '₹' + fmtMoney(totals.sgst);
  $('sum-igst').textContent = '₹' + fmtMoney(totals.igst);
  $('sum-grand').textContent = '₹' + fmtMoney(totals.grand);
  $('sum-words').textContent = amountInWords(totals.grand);
  $('stat-current').textContent = '₹' + fmtMoney(totals.grand);

  document.querySelectorAll('#items-body .item-row').forEach((rowEl) => {
    const idx = state.items.findIndex((it) => String(it.key) === rowEl.dataset.key);
    if (idx >= 0 && totals.items[idx]) {
      rowEl.querySelector('.row-amt').textContent = '₹' + fmtMoney(totals.items[idx].amount);
    }
  });

  const previewBill = { ...draft, ...totals, items: totals.items };
  state.lastPreviewBill = previewBill;
  $('live-preview').innerHTML = buildInvoiceHtml(previewBill, state.settings);
  updateGlobalStats();
}

function updateRateChips() {
  const current = String(Number($('f-taxRate').value));
  document.querySelectorAll('.rate-chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.rate === current);
  });
}

function resetForm() {
  state.editingId = null;
  state.invoiceManual = false;
  state.taxManual = false;
  $('edit-banner').classList.add('hidden');

  const s = state.settings;
  $('f-invNo').value = String(state.nextInvoice);
  $('f-dated').value = todayLocalISO();
  $('f-copyType').value = 'Original Copy';
  $('f-placeOfSupply').value = s.placeOfSupply || 'Rajasthan (08)';
  $('f-stateCode').value = s.stateCode || '08';
  $('f-reverseCharge').value = 'N';
  $('f-grNo').value = '';
  $('f-transport').value = '';
  $('f-delivery').value = '';
  $('f-ewayNo').value = '';

  $('f-partyName').value = '';
  $('f-partyGST').value = '';
  $('f-partyState').value = s.partyState || 'Rajasthan';
  $('f-partyAddress').value = '';
  $('same-as-billing').checked = true;
  $('ship-fields').classList.add('hidden');
  $('f-shipName').value = '';
  $('f-shipGST').value = '';
  $('f-shipAddress').value = '';
  $('f-shipState').value = s.partyState || 'Rajasthan';

  $('f-taxMode').value = s.taxMode || 'cgst_sgst';
  $('f-taxRate').value = String(s.taxRate ?? 5);
  $('f-discount').value = '0';
  $('f-bankName').value = s.bankName || '';
  $('f-ifsc').value = s.ifsc || '';
  $('f-acNo').value = s.acNo || '';
  $('f-branch').value = s.branch || '';
  $('f-notes').value = '';
  updateRateChips();

  state.items = [makeItem(state.products[0], { untouched: true })];
  renderItems();
  refreshDerived();
}

function populateForm(bill) {
  state.invoiceManual = true;
  state.taxManual = true;
  $('f-invNo').value = String(bill.invoiceNo || '');
  $('f-dated').value = bill.dated || todayLocalISO();
  $('f-copyType').value = bill.copyType || 'Original Copy';
  $('f-placeOfSupply').value = bill.placeOfSupply || state.settings.placeOfSupply || 'Rajasthan (08)';
  $('f-stateCode').value = bill.stateCode || '08';
  $('f-reverseCharge').value = bill.reverseCharge || 'N';
  $('f-grNo').value = bill.grNo || '';
  $('f-transport').value = bill.transport || '';
  $('f-delivery').value = bill.delivery || '';
  $('f-ewayNo').value = bill.ewayNo || '';

  $('f-partyName').value = bill.partyName || '';
  $('f-partyGST').value = bill.partyGST || '';
  $('f-partyState').value = bill.partyState || 'Rajasthan';
  $('f-partyAddress').value = bill.partyAddress || '';

  const same =
    (bill.shipName || bill.partyName) === bill.partyName &&
    (bill.shipAddress ?? (bill.partyAddress || '')) === (bill.partyAddress || '') &&
    (bill.shipState || bill.partyState || 'Rajasthan') === (bill.partyState || 'Rajasthan');
  $('same-as-billing').checked = same;
  $('ship-fields').classList.toggle('hidden', same);
  $('f-shipName').value = bill.shipName || bill.partyName || '';
  $('f-shipGST').value = bill.shipGST || bill.partyGST || '';
  $('f-shipAddress').value = bill.shipAddress ?? (bill.partyAddress || '');
  $('f-shipState').value = bill.shipState || bill.partyState || 'Rajasthan';

  $('f-taxMode').value = bill.taxMode || 'cgst_sgst';
  $('f-taxRate').value = String(bill.taxRate ?? 5);
  $('f-discount').value = String(bill.discount ?? 0);
  $('f-bankName').value = bill.bankName || '';
  $('f-ifsc').value = bill.ifsc || '';
  $('f-acNo').value = bill.acNo || '';
  $('f-branch').value = bill.branch || '';
  $('f-notes').value = bill.notes || '';
  updateRateChips();

  state.items = (bill.items && bill.items.length ? bill.items : [makeItem(state.products[0])]).map((it) => ({
    key: rowSeq++,
    productId: it.productId || (state.products.find((p) => p.name === it.description) || state.products[0]).id,
    description: it.description || state.products[0].name,
    hsn: it.hsn || '',
    qty: String(it.qty ?? ''),
    unit: it.unit || 'Pcs.',
    rate: String(it.rate ?? ''),
  }));
  renderItems();
  refreshDerived();
}

function validateDraftClient(draft) {
  if (!draft.invoiceNo) return 'Invoice number cannot be empty.';
  if (!draft.partyName) return 'Please enter Party / Customer name.';
  if (draft.partyGST && !/^[0-9A-Z]{15}$/.test(draft.partyGST.toUpperCase())) {
    return 'Party GSTIN must be exactly 15 characters (or leave blank).';
  }
  if (!draft.items.length) return 'Please add at least one product row.';
  for (const it of draft.items) {
    if (!(Number(it.qty) > 0)) return `Enter a quantity greater than 0 for ${it.description}.`;
    if (!/^\d{2,10}$/.test(String(it.hsn))) return `Enter a valid numeric HSN code for ${it.description}.`;
  }
  return null;
}

function setSavingUI(saving) {
  state.saving = saving;
  $('save-bill-btn').disabled = saving;
  $('save-next-btn').disabled = saving;
  $('save-bill-btn').textContent = saving ? 'Saving...' : 'Save Bill to Cloud';
  $('save-next-btn').textContent = saving ? 'Saving...' : 'Save & Start Next Bill';
}

async function saveCurrent({ resetAfter = false } = {}) {
  if (state.saving) return;
  let draft = collectDraft();
  if (!state.editingId && !draft.invoiceNo) draft.invoiceNo = String(state.nextInvoice);
  const errMsg = validateDraftClient(draft);
  if (errMsg) {
    toast(errMsg, 'error');
    return;
  }

  setSavingUI(true);
  try {
    const isEdit = Boolean(state.editingId);
    const url = isEdit ? `/api/bill?id=${encodeURIComponent(state.editingId)}` : '/api/bills';
    let data;
    try {
      data = await api(url, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(draft) });
    } catch (err) {
      if (!isEdit && err?.code === 'DUPLICATE_INVOICE' && !state.invoiceManual) {
        draft = { ...draft, invoiceNo: '' };
        data = await api(url, { method: 'POST', body: JSON.stringify(draft) });
        toast(`Invoice #${draft.invoiceNo || ''} was already used on another device; allocated #${data.bill.invoiceNo} automatically.`);
      } else {
        throw err;
      }
    }
    state.nextInvoice = Number(data.nextInvoice) || state.nextInvoice;
    state.editingId = data.bill.id;
    state.invoiceManual = true;
    $('f-invNo').value = String(data.bill.invoiceNo);

    try {
      await refreshBillsFromServer();
    } catch {
      updateGlobalStats();
    }

    if (resetAfter) {
      const savedNo = data.bill.invoiceNo;
      resetForm();
      toast(`Saved Invoice #${savedNo} to cloud! Next bill auto-starts at ${state.nextInvoice}.`);
    } else {
      $('edit-banner-text').textContent = `Invoice #${data.bill.invoiceNo} is saved in cloud (Next auto: ${state.nextInvoice}). Save again to update, or start the next bill.`;
      $('cancel-edit-btn').textContent = 'Start Next Bill';
      $('edit-banner').classList.remove('hidden');
      refreshDerived();
      toast(`Invoice #${data.bill.invoiceNo} saved permanently in cloud storage.`);
    }
  } catch (err) {
    if (!err.auth) toast(err.message || 'Could not save bill to cloud.', 'error');
  } finally {
    setSavingUI(false);
  }
}

function switchView(view) {
  state.activeView = view;
  document.querySelectorAll('.nav-tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  ['new', 'saved', 'settings'].forEach((v) => {
    $(`view-${v}`).classList.toggle('active', v === view);
  });
  if (view === 'saved') renderSavedView();
  if (view === 'new' && window.innerWidth <= 1180) setMobileMode('form');
}

function setMobileMode(mode) {
  document.body.classList.toggle('mobile-mode-form', mode === 'form');
  document.body.classList.toggle('mobile-mode-preview', mode === 'preview');
  $('mobile-form-btn').classList.toggle('active', mode === 'form');
  $('mobile-preview-btn').classList.toggle('active', mode === 'preview');
  if (mode === 'preview') requestAnimationFrame(() => fitInitialZoom());
}

function getFilteredBills() {
  const q = $('s-search').value.trim().toLowerCase();
  const month = $('s-month').value;
  return state.bills.filter((b) => {
    if (month && !String(b.dated || '').startsWith(month)) return false;
    if (!q) return true;
    return [b.invoiceNo, b.partyName, b.partyGST, b.partyState, b.itemsPreview]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });
}

function renderSavedView() {
  const filtered = getFilteredBills();
  const totalSales = filtered.reduce((s, b) => s + (Number(b.grand) || 0), 0);
  const totalTax = filtered.reduce((s, b) => s + (Number(b.taxTotal) || 0), 0);

  $('s-total-count').textContent = String(filtered.length);
  $('s-total-sales').textContent = '₹' + Math.round(totalSales).toLocaleString('en-IN');
  $('s-total-tax').textContent = '₹' + Math.round(totalTax).toLocaleString('en-IN');
  $('s-next-inv').textContent = String(state.nextInvoice);

  if (!filtered.length) {
    $('saved-list').innerHTML = `<div class="empty-state">
      <h3>No saved bills found</h3>
      <p>${state.bills.length ? 'Try changing your search or month filter.' : 'Save your first bill from the New Bill tab — it will be stored permanently in cloud storage.'}</p>
    </div>`;
    return;
  }

  $('saved-list').innerHTML = filtered
    .map(
      (b) => `<div class="bill-card">
        <div>
          <div class="bc-inv">#${escapeHtml(b.invoiceNo)}</div>
          <div class="bc-date">${escapeHtml(fmtDate(b.dated))}</div>
        </div>
        <div>
          <div class="bc-party">${escapeHtml(b.partyName || '—')}</div>
          <div class="bc-meta">${b.partyGST ? `GSTIN: ${escapeHtml(b.partyGST)} · ` : ''}${escapeHtml(b.partyState || '')}${b.stateCode ? ` (${escapeHtml(b.stateCode)})` : ''}</div>
        </div>
        <div class="bc-items">${escapeHtml(b.itemsPreview || `${b.itemCount || ''} items`)}</div>
        <div>
          <div class="bc-amt">₹${fmtMoney(b.grand)}</div>
          <div class="bc-tax">Qty ${escapeHtml(b.totalQty ?? '')} · Tax ₹${fmtMoney(b.taxTotal ?? 0)}</div>
        </div>
        <div class="bc-actions">
          <button class="btn btn-sm" type="button" data-action="view" data-id="${escapeHtml(b.id)}">View / Print</button>
          <button class="btn btn-sm" type="button" data-action="edit" data-id="${escapeHtml(b.id)}">Edit</button>
          <button class="btn btn-sm" type="button" data-action="duplicate" data-id="${escapeHtml(b.id)}" title="Copy items and party into a new bill">Copy</button>
          <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-id="${escapeHtml(b.id)}">Delete</button>
        </div>
      </div>`
    )
    .join('');
}

function openConfirm(title, text, yesLabel = 'Confirm') {
  return new Promise((resolve) => {
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    $('confirm-yes').textContent = yesLabel;
    $('confirm-modal').classList.remove('hidden');
    const close = (val) => {
      $('confirm-modal').classList.add('hidden');
      resolve(val);
    };
    $('confirm-no').onclick = () => close(false);
    $('confirm-yes').onclick = () => close(true);
  });
}

function openPrintModal(bill) {
  state.printingBill = bill;
  $('modal-paper-box').innerHTML = buildInvoiceHtml(bill, state.settings);
  $('print-root').innerHTML = buildInvoiceHtml(bill, state.settings);
  $('print-modal').classList.remove('hidden');
  fitModalZoom();
}

function fitModalZoom() {
  const wrap = document.querySelector('.modal-paper-wrap');
  if (!wrap) return;
  const avail = wrap.clientWidth - 16;
  const z = Math.max(0.25, Math.min(0.86, avail / 733));
  $('modal-paper-box').style.zoom = String(z);
}

function printBill(bill) {
  state.printingBill = bill || state.lastPreviewBill;
  $('print-root').innerHTML = buildInvoiceHtml(state.printingBill, state.settings);
  window.print();
}

async function handleSavedAction(action, id) {
  const summary = state.bills.find((b) => b.id === id);
  try {
    if (action === 'delete') {
      const label = summary ? `#${summary.invoiceNo} (${summary.partyName})` : 'this bill';
      const ok = await openConfirm(
        'Delete Saved Bill?',
        `Bill ${label} will be permanently removed from cloud storage. Your next automatic invoice number (${state.nextInvoice}) will not move backwards.`,
        'Delete Permanently'
      );
      if (!ok) return;
      const data = await api(`/api/bill?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.nextInvoice = Number(data.nextInvoice) || state.nextInvoice;
      await refreshBillsFromServer();
      toast(`Bill deleted. Next auto invoice number remains ${state.nextInvoice}.`);
      return;
    }

    const { bill } = await api(`/api/bill?id=${encodeURIComponent(id)}`);
    if (action === 'view') {
      openPrintModal(bill);
    } else if (action === 'edit') {
      state.editingId = bill.id;
      populateForm(bill);
      $('edit-banner-text').textContent = `Editing saved Invoice #${bill.invoiceNo} — saving will update this bill. (Auto next number is ${state.nextInvoice}.)`;
      $('cancel-edit-btn').textContent = 'Cancel Edit';
      $('edit-banner').classList.remove('hidden');
      switchView('new');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (action === 'duplicate') {
      state.editingId = null;
      populateForm({ ...bill, invoiceNo: String(state.nextInvoice), dated: todayLocalISO(), copyType: 'Original Copy' });
      state.invoiceManual = false;
      $('f-invNo').value = String(state.nextInvoice);
      refreshDerived();
      switchView('new');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      toast(`Copied items into a new bill with auto invoice #${state.nextInvoice}.`);
    }
  } catch (err) {
    if (!err.auth) toast(err.message || 'Action failed.', 'error');
  }
}

function exportCsv() {
  const rows = getFilteredBills();
  if (!rows.length) {
    toast('No bills to export.', 'error');
    return;
  }
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = [
    'Invoice No', 'Date', 'Party Name', 'Party GSTIN', 'Party State', 'Place of Supply',
    'Products & HSN', 'Total Qty', 'Subtotal', 'Discount', 'Taxable', 'CGST', 'SGST', 'IGST', 'Grand Total', 'GR/RR', 'Transport',
  ];
  const lines = [head.map(esc).join(',')];
  for (const b of rows) {
    lines.push(
      [
        b.invoiceNo, b.dated, b.partyName, b.partyGST || '', b.partyState || '', b.placeOfSupply || '',
        b.itemsPreview || '', b.totalQty, b.subtotal, b.discount, b.taxable, b.cgst, b.sgst, b.igst, b.grand, '', '',
      ]
        .map(esc)
        .join(',')
    );
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `garg-invoices-${todayLocalISO()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function populateSettingsForm() {
  const s = state.settings;
  const map = {
    'st-shopName': s.shopName,
    'st-tagline': s.tagline,
    'st-greeting': s.greeting,
    'st-gstin': s.gstin,
    'st-address': s.address,
    'st-phone': s.phone,
    'st-placeOfSupply': s.placeOfSupply,
    'st-stateCode': s.stateCode,
    'st-partyState': s.partyState,
    'st-taxMode': s.taxMode,
    'st-taxRate': s.taxRate,
    'st-terms': (s.terms || []).join('\n'),
    'st-bankName': s.bankName,
    'st-ifsc': s.ifsc,
    'st-acNo': s.acNo,
    'st-branch': s.branch,
    'st-nextInvoice': state.nextInvoice,
  };
  for (const [id, value] of Object.entries(map)) $(id).value = value ?? '';
}

function setZoom(z) {
  state.zoom = Math.min(1.3, Math.max(0.25, Math.round(z * 100) / 100));
  $('preview-zoom-box').style.zoom = String(state.zoom);
  $('zoom-label').textContent = `${Math.round(state.zoom * 100)}%`;
}

function fitInitialZoom() {
  const stage = document.querySelector('.preview-stage');
  if (!stage || !stage.clientWidth) return;
  const width = stage.clientWidth - 24;
  if (width > 120) setZoom(Math.min(0.95, width / 733));
}

function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('quick-new-btn').addEventListener('click', () => {
    switchView('new');
    resetForm();
  });
  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pin-input').value.trim();
    if (!pin) {
      $('pin-error').textContent = 'Please enter your PIN.';
      return;
    }
    state.pin = pin;
    if ($('pin-remember').checked) {
      localStorage.setItem('garg_shop_pin', pin);
      sessionStorage.removeItem('garg_shop_pin');
    } else {
      sessionStorage.setItem('garg_shop_pin', pin);
      localStorage.removeItem('garg_shop_pin');
    }
    $('pin-submit-btn').disabled = true;
    $('pin-submit-btn').textContent = 'Checking...';
    try {
      await bootstrap();
      if ($('pin-modal').classList.contains('hidden')) {
        $('pin-error').textContent = '';
      }
    } finally {
      $('pin-submit-btn').disabled = false;
      $('pin-submit-btn').textContent = 'Unlock Billing';
    }
  });

  $('f-invNo').addEventListener('input', () => {
    state.invoiceManual = true;
    refreshDerived();
  });
  $('use-auto-btn').addEventListener('click', () => {
    $('f-invNo').value = String(state.nextInvoice);
    state.invoiceManual = false;
    refreshDerived();
    toast(`Invoice number set to next auto number ${state.nextInvoice}.`);
  });

  $('f-stateCode').addEventListener('input', () => {
    const sc = $('f-stateCode').value.trim();
    if (!state.taxManual) {
      $('f-taxMode').value = sc === '08' ? state.settings.taxMode || 'cgst_sgst' : 'igst';
    }
    if (sc === '08' && (!$('f-placeOfSupply').value.trim() || /Rajasthan/i.test($('f-placeOfSupply').value))) {
      $('f-placeOfSupply').value = state.settings.placeOfSupply || 'Rajasthan (08)';
    }
    refreshDerived();
  });

  $('f-taxMode').addEventListener('change', () => {
    state.taxManual = true;
    refreshDerived();
  });

  $('f-taxRate').addEventListener('input', () => {
    updateRateChips();
    refreshDerived();
  });
  document.querySelectorAll('.rate-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('f-taxRate').value = chip.dataset.rate;
      updateRateChips();
      refreshDerived();
    });
  });

  $('same-as-billing').addEventListener('change', () => {
    const same = $('same-as-billing').checked;
    $('ship-fields').classList.toggle('hidden', same);
    refreshDerived();
  });

  const formInputs = [
    'f-dated', 'f-copyType', 'f-placeOfSupply', 'f-reverseCharge', 'f-grNo', 'f-transport', 'f-delivery', 'f-ewayNo',
    'f-partyName', 'f-partyGST', 'f-partyState', 'f-partyAddress', 'f-shipName', 'f-shipGST', 'f-shipAddress', 'f-shipState',
    'f-discount', 'f-bankName', 'f-ifsc', 'f-acNo', 'f-branch', 'f-notes',
  ];
  formInputs.forEach((id) => $(id).addEventListener('input', refreshDerived));

  $('quick-products').addEventListener('click', (e) => {
    const btn = e.target.closest('.prod-chip');
    if (!btn) return;
    const p = state.products.find((x) => x.id === btn.dataset.prod);
    if (!p) return;
    if (state.items.length >= 20) {
      toast('Maximum 20 item rows per bill so the bill fits on a single A4 page.', 'error');
      return;
    }
    const replacePristine = state.items.length === 1 && state.items[0].untouched;
    if (replacePristine) {
      state.items[0] = makeItem(p);
    } else {
      state.items.push(makeItem(p));
    }
    renderItems();
    refreshDerived();
  });

  $('add-row-btn').addEventListener('click', () => {
    if (state.items.length >= 20) {
      toast('Maximum 20 item rows per bill so the bill fits on a single A4 page.', 'error');
      return;
    }
    state.items.push(makeItem(state.products[0]));
    renderItems();
    refreshDerived();
    const rows = document.querySelectorAll('#items-body .it-prod');
    rows[rows.length - 1]?.focus();
  });

  $('items-body').addEventListener('input', (e) => {
    const rowEl = e.target.closest('.item-row');
    if (!rowEl) return;
    const idx = state.items.findIndex((it) => String(it.key) === rowEl.dataset.key);
    if (idx < 0) return;
    const it = state.items[idx];
    it.untouched = false;
    if (e.target.classList.contains('it-hsn')) it.hsn = e.target.value;
    else if (e.target.classList.contains('it-qty')) it.qty = e.target.value;
    else if (e.target.classList.contains('it-rate')) it.rate = e.target.value;
    else if (e.target.classList.contains('it-unit')) it.unit = e.target.value;
    refreshDerived();
  });

  $('items-body').addEventListener('change', (e) => {
    const rowEl = e.target.closest('.item-row');
    if (!rowEl) return;
    const idx = state.items.findIndex((it) => String(it.key) === rowEl.dataset.key);
    if (idx < 0) return;
    if (e.target.classList.contains('it-prod')) {
      const p = state.products.find((x) => x.id === e.target.value) || state.products[0];
      state.items[idx] = { ...state.items[idx], productId: p.id, description: p.name, hsn: p.hsn, unit: p.unit || 'Pcs.' };
      renderItems();
      refreshDerived();
    }
  });

  $('items-body').addEventListener('click', (e) => {
    const del = e.target.closest('.it-del');
    if (!del) return;
    const rowEl = del.closest('.item-row');
    const key = rowEl?.dataset.key;
    state.items = state.items.filter((it) => String(it.key) !== String(key));
    if (!state.items.length) state.items.push(makeItem(state.products[0], { untouched: true }));
    renderItems();
    refreshDerived();
  });

  $('save-bill-btn').addEventListener('click', () => saveCurrent({ resetAfter: false }));
  $('save-next-btn').addEventListener('click', () => saveCurrent({ resetAfter: true }));
  $('clear-form-btn').addEventListener('click', () => {
    resetForm();
    toast(`New blank bill ready at invoice number ${state.nextInvoice}.`);
  });
  $('cancel-edit-btn').addEventListener('click', () => {
    resetForm();
  });

  $('preview-print-btn').addEventListener('click', () => openPrintModal(state.lastPreviewBill));
  $('preview-top-print').addEventListener('click', () => openPrintModal(state.lastPreviewBill));
  $('print-close-btn').addEventListener('click', () => $('print-modal').classList.add('hidden'));
  $('print-modal').addEventListener('click', (e) => {
    if (e.target === $('print-modal')) $('print-modal').classList.add('hidden');
  });
  $('print-now-btn').addEventListener('click', () => printBill(state.printingBill));

  $('zoom-out').addEventListener('click', () => setZoom(state.zoom - 0.06));
  $('zoom-in').addEventListener('click', () => setZoom(state.zoom + 0.06));

  $('mobile-form-btn').addEventListener('click', () => setMobileMode('form'));
  $('mobile-preview-btn').addEventListener('click', () => setMobileMode('preview'));

  $('s-search').addEventListener('input', renderSavedView);
  $('s-month').addEventListener('input', renderSavedView);
  $('s-clear').addEventListener('click', () => {
    $('s-search').value = '';
    $('s-month').value = '';
    renderSavedView();
  });
  $('s-refresh').addEventListener('click', async () => {
    try {
      await refreshBillsFromServer();
      toast('Bill list refreshed from cloud.');
    } catch (err) {
      if (!err.auth) toast(err.message || 'Refresh failed.', 'error');
    }
  });
  $('s-csv').addEventListener('click', exportCsv);
  $('saved-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (btn) handleSavedAction(btn.dataset.action, btn.dataset.id);
  });

  $('save-settings-btn').addEventListener('click', async () => {
    const btn = $('save-settings-btn');
    btn.disabled = true;
    try {
      const payload = {
        shopName: $('st-shopName').value,
        tagline: $('st-tagline').value,
        greeting: $('st-greeting').value,
        gstin: $('st-gstin').value,
        address: $('st-address').value,
        phone: $('st-phone').value,
        placeOfSupply: $('st-placeOfSupply').value,
        stateCode: $('st-stateCode').value,
        partyState: $('st-partyState').value,
        taxMode: $('st-taxMode').value,
        taxRate: Number($('st-taxRate').value) || 0,
        terms: $('st-terms').value,
        bankName: $('st-bankName').value,
        ifsc: $('st-ifsc').value,
        acNo: $('st-acNo').value,
        branch: $('st-branch').value,
      };
      const data = await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      state.settings = { ...state.settings, ...data.settings };
      populateSettingsForm();
      refreshDerived();
      toast('Shop settings and bank defaults saved to cloud.');
    } catch (err) {
      if (!err.auth) toast(err.message || 'Could not save settings.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('save-counter-btn').addEventListener('click', async () => {
    const btn = $('save-counter-btn');
    btn.disabled = true;
    try {
      const next = Number($('st-nextInvoice').value);
      const data = await api('/api/counter', { method: 'POST', body: JSON.stringify({ nextInvoice: next }) });
      state.nextInvoice = Number(data.nextInvoice) || state.nextInvoice;
      populateSettingsForm();
      if (!state.editingId || !state.invoiceManual) {
        $('f-invNo').value = String(state.nextInvoice);
        state.invoiceManual = false;
      }
      refreshDerived();
      toast(`Next auto invoice number set to ${state.nextInvoice}.`);
    } catch (err) {
      if (!err.auth) toast(err.message || 'Could not update counter.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('print-modal').classList.add('hidden');
      $('confirm-modal').classList.add('hidden');
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.activeView === 'new') saveCurrent({ resetAfter: false });
    }
  });

  window.addEventListener('beforeprint', () => {
    if (!$('print-modal').classList.contains('hidden') && state.printingBill) {
      $('print-root').innerHTML = buildInvoiceHtml(state.printingBill, state.settings);
    } else if ($('print-root').innerHTML.trim() === '' && state.lastPreviewBill) {
      $('print-root').innerHTML = buildInvoiceHtml(state.lastPreviewBill, state.settings);
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 1180) {
      document.body.classList.remove('mobile-mode-form', 'mobile-mode-preview');
      $('mobile-form-btn').classList.add('active');
      $('mobile-preview-btn').classList.remove('active');
    } else if (!document.body.classList.contains('mobile-mode-form') && !document.body.classList.contains('mobile-mode-preview')) {
      setMobileMode('form');
    }
    if ($('print-modal') && !$('print-modal').classList.contains('hidden')) fitModalZoom();
    if (document.body.classList.contains('mobile-mode-preview')) fitInitialZoom();
  });
}

bindEvents();
if (window.innerWidth <= 1180) setMobileMode('form');
fitInitialZoom();
bootstrap();

window.__GARG_APP__ = { state, buildInvoiceHtml, refreshDerived, resetForm };
