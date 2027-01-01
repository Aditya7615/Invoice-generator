import { AppError } from './errors.js';

export const DEFAULT_NEXT_INVOICE = 1793;
export const MAX_BILL_ITEMS = 20;

export const PRODUCTS = Object.freeze([
  Object.freeze({ id: 'kids-suit', name: 'Kids Suit', hsn: '6111', unit: 'Pcs.' }),
  Object.freeze({ id: 'lower', name: 'Lower', hsn: '6103', unit: 'Pcs.' }),
  Object.freeze({ id: 'nekar', name: 'Nekar', hsn: '6103', unit: 'Pcs.' }),
  Object.freeze({ id: 'tshirt', name: 'T-Shirt', hsn: '6109', unit: 'Pcs.' }),
]);

export const PRODUCT_NAMES = PRODUCTS.map((p) => p.name);

export const DEFAULT_SETTINGS = Object.freeze({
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
});

const TAX_MODES = ['cgst_sgst', 'igst', 'none'];
const COPY_TYPES = ['Original Copy', 'Duplicate Copy'];

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function round3(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}

export function money(n) {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(round2(n));
}

export function qtyText(n) {
  const value = Number(n) || 0;
  return Number.isInteger(value) ? String(value) : String(round3(value));
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDate(iso) {
  const s = String(iso || '');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

export function cleanText(value, maxLen = 200) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function numericInvoiceValue(invoiceNo) {
  const s = String(invoiceNo ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) ? n : null;
}

export function computeNextInvoice(currentNext, invoiceNo) {
  const base =
    Number.isInteger(Number(currentNext)) && Number(currentNext) >= 1
      ? Number(currentNext)
      : DEFAULT_NEXT_INVOICE;
  const n = numericInvoiceValue(invoiceNo);
  if (n === null) return base;
  return Math.max(base, n + 1);
}

export function computeTotals(input) {
  const items = normalizeItems(input.items);
  const subtotal = round2(items.reduce((sum, it) => sum + it.amount, 0));
  const totalQty = round3(items.reduce((sum, it) => sum + it.qty, 0));

  let discount = Number(input.discount ?? 0);
  if (!Number.isFinite(discount) || discount < 0) {
    throw new AppError(400, 'Discount must be a non-negative number.', 'INVALID_DISCOUNT');
  }
  discount = Math.min(round2(discount), subtotal);
  const taxable = round2(subtotal - discount);

  let taxMode = input.taxMode;
  if (!TAX_MODES.includes(taxMode)) {
    const sc = cleanText(input.stateCode, 10);
    taxMode = sc && sc !== '08' ? 'igst' : 'cgst_sgst';
  }

  let taxRate = input.taxRate === undefined || input.taxRate === '' ? DEFAULT_SETTINGS.taxRate : Number(input.taxRate);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 28) {
    throw new AppError(400, 'GST rate must be between 0 and 28 percent.', 'INVALID_TAX_RATE');
  }
  taxRate = round2(taxRate);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  if (taxMode === 'cgst_sgst') {
    const totalGst = round2((taxable * taxRate) / 100);
    cgst = round2(totalGst / 2);
    sgst = round2(totalGst - cgst);
  } else if (taxMode === 'igst') {
    igst = round2((taxable * taxRate) / 100);
  }

  const taxTotal = round2(cgst + sgst + igst);
  const grand = round2(taxable + taxTotal);

  return {
    items,
    subtotal,
    discount,
    taxable,
    taxMode,
    taxRate,
    cgst,
    sgst,
    igst,
    taxTotal,
    grand,
    totalQty,
  };
}

function findProduct(item) {
  if (item.productId) {
    const byId = PRODUCTS.find((p) => p.id === String(item.productId));
    if (byId) return byId;
  }
  const label = cleanText(item.description ?? item.name, 80).toLowerCase();
  return PRODUCTS.find((p) => p.name.toLowerCase() === label) || null;
}

export function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'Add at least one product item to the bill.', 'EMPTY_ITEMS');
  }
  if (rawItems.length > MAX_BILL_ITEMS) {
    throw new AppError(
      400,
      `Maximum ${MAX_BILL_ITEMS} item rows are allowed per bill so it fits on one A4 page.`,
      'TOO_MANY_ITEMS'
    );
  }

  return rawItems.map((raw, index) => {
    const product = findProduct(raw || {});
    if (!product) {
      throw new AppError(
        400,
        `Row ${index + 1}: only these 4 products are allowed (${PRODUCT_NAMES.join(', ')}).`,
        'INVALID_PRODUCT'
      );
    }
    const hsn = cleanText(raw.hsn === undefined || raw.hsn === '' ? product.hsn : raw.hsn, 12).replace(/\s+/g, '');
    if (!/^\d{2,10}$/.test(hsn)) {
      throw new AppError(400, `Row ${index + 1} (${product.name}): enter a valid numeric HSN code.`, 'INVALID_HSN');
    }
    const qty = Number(raw.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 1000000) {
      throw new AppError(400, `Row ${index + 1} (${product.name}): quantity must be greater than zero.`, 'INVALID_QTY');
    }
    const rate = Number(raw.rate ?? 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100000000) {
      throw new AppError(400, `Row ${index + 1} (${product.name}): rate must be zero or positive.`, 'INVALID_RATE');
    }
    const unit = cleanText(raw.unit || product.unit, 20) || 'Pcs.';
    const cleanQty = round3(qty);
    const cleanRate = round2(rate);
    return {
      productId: product.id,
      description: product.name,
      hsn,
      qty: cleanQty,
      unit,
      rate: cleanRate,
      amount: round2(cleanQty * cleanRate),
    };
  });
}

function validateDate(value) {
  const s = cleanText(value, 10) || todayISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new AppError(400, 'Invoice date must be in YYYY-MM-DD format.', 'INVALID_DATE');
  }
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new AppError(400, 'Please enter a valid calendar date.', 'INVALID_DATE');
  }
  return s;
}

export function normalizeBillPayload(payload = {}, settings = DEFAULT_SETTINGS) {
  if (!payload || typeof payload !== 'object') {
    throw new AppError(400, 'Invalid bill payload.', 'INVALID_PAYLOAD');
  }
  const invoiceNo = cleanText(payload.invoiceNo, 30);
  if (!invoiceNo) {
    throw new AppError(400, 'Invoice number is required.', 'MISSING_INVOICE_NO');
  }

  const partyName = cleanText(payload.partyName, 120);
  if (!partyName) {
    throw new AppError(400, 'Party (customer) name is required.', 'MISSING_PARTY');
  }

  const partyGST = cleanText(payload.partyGST, 20).toUpperCase();
  if (partyGST && !/^[0-9A-Z]{15}$/.test(partyGST)) {
    throw new AppError(400, 'Party GSTIN must be 15 characters (or leave it blank for unregistered party).', 'INVALID_GSTIN');
  }

  const stateCode = cleanText(payload.stateCode ?? settings.stateCode ?? '08', 10) || '08';
  const placeOfSupply = cleanText(payload.placeOfSupply, 80) || settings.placeOfSupply || 'Rajasthan (08)';
  const totals = computeTotals({
    items: payload.items,
    discount: payload.discount,
    taxMode: payload.taxMode,
    taxRate: payload.taxRate,
    stateCode,
  });

  const sameAsBilling =
    payload.sameAsBilling !== undefined
      ? Boolean(payload.sameAsBilling)
      : !cleanText(payload.shipName, 120);
  const shipName = sameAsBilling ? partyName : cleanText(payload.shipName, 120) || partyName;
  const shipAddress = sameAsBilling
    ? cleanText(payload.partyAddress, 240)
    : cleanText(payload.shipAddress, 240) || cleanText(payload.partyAddress, 240);
  const shipState = sameAsBilling
    ? cleanText(payload.partyState, 80) || settings.partyState || 'Rajasthan'
    : cleanText(payload.shipState, 80) || cleanText(payload.partyState, 80) || settings.partyState || 'Rajasthan';
  const shipGST = sameAsBilling ? partyGST : (cleanText(payload.shipGST, 20).toUpperCase() || partyGST);

  return {
    invoiceNo,
    dated: validateDate(payload.dated),
    copyType: COPY_TYPES.includes(payload.copyType) ? payload.copyType : 'Original Copy',
    placeOfSupply,
    stateCode,
    reverseCharge: cleanText(payload.reverseCharge, 10) || 'N',
    transport: cleanText(payload.transport, 80),
    grNo: cleanText(payload.grNo, 60),
    delivery: cleanText(payload.delivery, 80),
    ewayNo: cleanText(payload.ewayNo, 40),
    partyName,
    partyGST,
    partyAddress: cleanText(payload.partyAddress, 240),
    partyState: cleanText(payload.partyState, 80) || settings.partyState || 'Rajasthan',
    shipName,
    shipAddress,
    shipState,
    shipGST,
    bankName: cleanText(payload.bankName !== undefined ? payload.bankName : settings.bankName, 100),
    ifsc: cleanText(payload.ifsc !== undefined ? payload.ifsc : settings.ifsc, 30).toUpperCase(),
    acNo: cleanText(payload.acNo !== undefined ? payload.acNo : settings.acNo, 40),
    branch: cleanText(payload.branch !== undefined ? payload.branch : settings.branch, 100),
    notes: cleanText(payload.notes, 200),
    ...totals,
  };
}

export function normalizeSettingsPayload(input = {}, current = DEFAULT_SETTINGS) {
  const merged = { ...DEFAULT_SETTINGS, ...current };
  const textFields = [
    ['shopName', 120],
    ['tagline', 120],
    ['greeting', 120],
    ['gstin', 20],
    ['address', 240],
    ['phone', 80],
    ['placeOfSupply', 80],
    ['stateCode', 10],
    ['partyState', 80],
    ['bankName', 100],
    ['ifsc', 30],
    ['acNo', 40],
    ['branch', 100],
  ];
  const out = { ...merged };
  for (const [key, maxLen] of textFields) {
    if (input[key] !== undefined) out[key] = cleanText(input[key], maxLen);
  }
  if (input.ifsc !== undefined) out.ifsc = out.ifsc.toUpperCase();
  if (!out.shopName) out.shopName = DEFAULT_SETTINGS.shopName;

  if (input.terms !== undefined) {
    const list = Array.isArray(input.terms)
      ? input.terms.map((t) => cleanText(t, 160)).filter(Boolean)
      : String(input.terms)
          .split(/\r?\n/)
          .map((t) => cleanText(t, 160))
          .filter(Boolean);
    out.terms = list.slice(0, 6);
  }

  if (input.taxMode !== undefined && TAX_MODES.includes(input.taxMode)) out.taxMode = input.taxMode;
  if (input.taxRate !== undefined && input.taxRate !== '') {
    const rate = Number(input.taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 28) {
      throw new AppError(400, 'Default GST rate must be between 0 and 28.', 'INVALID_TAX_RATE');
    }
    out.taxRate = round2(rate);
  }
  return out;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const r = n % 10;
  return `${TENS[t]}${r ? ` ${ONES[r]}` : ''}`;
}

function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(twoDigits(r));
  return parts.join(' ');
}

function indianWords(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 10000000);
  if (crore) parts.push(`${indianWords(crore)} Crore`);
  const lakh = Math.floor((n % 10000000) / 100000);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  const thousand = Math.floor((n % 100000) / 1000);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  const rest = n % 1000;
  if (rest) parts.push(threeDigits(rest));
  return parts.join(' ');
}

export function amountInWords(amount) {
  const totalPaise = Math.max(0, Math.round((Number(amount) || 0) * 100));
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const parts = [];
  if (rupees > 0) parts.push(`Rupees ${indianWords(rupees)}`);
  if (paise > 0) parts.push(`${indianWords(paise)} Paise`);
  if (!parts.length) return 'Rupees Zero Only';
  return `${parts.join(' and ')} Only`;
}
