import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCTS,
  DEFAULT_SETTINGS,
  DEFAULT_NEXT_INVOICE,
  computeNextInvoice,
  computeTotals,
  normalizeBillPayload,
  amountInWords,
} from '../lib/domain.js';

const validPayload = (overrides = {}) => ({
  invoiceNo: '1819',
  dated: '2026-01-15',
  partyName: 'Sharma Garments',
  items: [{ productId: 'kids-suit', qty: 10, rate: 250 }],
  ...overrides,
});

test('catalog has exactly 4 fixed products with valid HSN codes', () => {
  assert.equal(PRODUCTS.length, 4);
  assert.deepEqual(
    PRODUCTS.map((p) => p.name),
    ['Kids Suit', 'Lower', 'Nekar', 'T-Shirt']
  );
  for (const p of PRODUCTS) {
    assert.match(p.hsn, /^\d{4,8}$/);
  }
  assert.equal(DEFAULT_NEXT_INVOICE, 1793);
});

test('auto-fills HSN from product and keeps editable custom HSN', () => {
  const bill = normalizeBillPayload(
    validPayload({
      items: [
        { productId: 'kids-suit', qty: 4, rate: 100 },
        { description: 'Lower', qty: 2, rate: 50 },
        { productId: 'nekar', qty: 1, rate: 40, hsn: '61034300' },
        { productId: 'tshirt', qty: 3, rate: 80 },
      ],
    })
  );
  assert.deepEqual(
    bill.items.map((i) => i.hsn),
    ['6111', '6103', '61034300', '6109']
  );
});

test('rejects products outside the 4 allowed products', () => {
  assert.throws(
    () => normalizeBillPayload(validPayload({ items: [{ productId: 'jeans', qty: 1, rate: 100 }] })),
    (err) => err.status === 400 && err.code === 'INVALID_PRODUCT'
  );
  assert.throws(
    () => normalizeBillPayload(validPayload({ items: [{ description: 'Jeans', qty: 1, rate: 100 }] })),
    (err) => err.status === 400 && err.code === 'INVALID_PRODUCT'
  );
});

test('GST math for CGST+SGST, IGST and Nil tax modes', () => {
  const items = [
    { productId: 'kids-suit', qty: 10, rate: 250 },
    { productId: 'lower', qty: 20, rate: 120 },
    { productId: 'nekar', qty: 15, rate: 80 },
    { productId: 'tshirt', qty: 5, rate: 150 },
  ];
  const local = computeTotals({ items, discount: 50, taxMode: 'cgst_sgst', taxRate: 5, stateCode: '08' });
  assert.equal(local.subtotal, 6850);
  assert.equal(local.discount, 50);
  assert.equal(local.taxable, 6800);
  assert.equal(local.cgst, 170);
  assert.equal(local.sgst, 170);
  assert.equal(local.igst, 0);
  assert.equal(local.grand, 7140);
  assert.equal(local.totalQty, 50);

  const igst = computeTotals({ items, discount: 0, taxMode: 'igst', taxRate: 12 });
  assert.equal(igst.cgst, 0);
  assert.equal(igst.sgst, 0);
  assert.equal(igst.igst, 822);
  assert.equal(igst.grand, 7672);

  const nil = computeTotals({ items, discount: 0, taxMode: 'none', taxRate: 5 });
  assert.equal(nil.cgst, 0);
  assert.equal(nil.sgst, 0);
  assert.equal(nil.igst, 0);
  assert.equal(nil.grand, 6850);

  const autoIgst = normalizeBillPayload(validPayload({ stateCode: '27', taxMode: undefined }));
  assert.equal(autoIgst.taxMode, 'igst');
});

test('invoice sequence auto-starts after 1819 at 1820 and never goes backwards', () => {
  assert.equal(computeNextInvoice(1793, '1793'), 1794);
  assert.equal(computeNextInvoice(1793, '1819'), 1820);
  assert.equal(computeNextInvoice(1820, '1815'), 1820);
  assert.equal(computeNextInvoice(1820, '1850'), 1851);
  assert.equal(computeNextInvoice(1820, 'CUSTOM-A'), 1820);
});

test('validation catches missing invoice number, bad HSN, bad qty and bad GSTIN', () => {
  assert.throws(() => normalizeBillPayload(validPayload({ invoiceNo: '' })), /Invoice number is required/);
  assert.throws(
    () => normalizeBillPayload(validPayload({ items: [{ productId: 'lower', hsn: 'ABC', qty: 1, rate: 10 }] })),
    /HSN/
  );
  assert.throws(() => normalizeBillPayload(validPayload({ items: [{ productId: 'lower', qty: 0, rate: 10 }] })), /quantity/);
  assert.throws(() => normalizeBillPayload(validPayload({ partyGST: 'BAD123' })), /GSTIN/);
  assert.throws(() => normalizeBillPayload(validPayload({ dated: '2026-02-31' })), /valid calendar date/);
});

test('amount in words follows Indian numbering with paise', () => {
  assert.equal(amountInWords(0), 'Rupees Zero Only');
  assert.equal(amountInWords(105.5), 'Rupees One Hundred Five and Fifty Paise Only');
  assert.equal(amountInWords(1000000), 'Rupees Ten Lakh Only');
  assert.equal(amountInWords(10000000), 'Rupees One Crore Only');
  assert.equal(amountInWords(7140), 'Rupees Seven Thousand One Hundred Forty Only');
});

test('preserves all original shop details in default settings', () => {
  assert.equal(DEFAULT_SETTINGS.gstin, '08ASZPG2729D2ZG');
  assert.equal(DEFAULT_SETTINGS.shopName, 'Garg Readymade & Hosiery');
  assert.equal(DEFAULT_SETTINGS.phone, '8955262340 / 9413578134');
  assert.equal(DEFAULT_SETTINGS.terms.length, 3);
});
