import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInvoiceHtml, amountInWords } from '../public/invoice-html.js';
import { computeTotals, DEFAULT_SETTINGS } from '../lib/domain.js';

test('bill HTML contains all required original shop, party, HSN and tax details', () => {
  const items = [
    { productId: 'kids-suit', description: 'Kids Suit', hsn: '6111', qty: 10, unit: 'Pcs.', rate: 250 },
    { productId: 'lower', description: 'Lower', hsn: '6103', qty: 5, unit: 'Pcs.', rate: 200 },
  ];
  const totals = computeTotals({ items, discount: 100, taxMode: 'cgst_sgst', taxRate: 5, stateCode: '08' });
  const html = buildInvoiceHtml(
    {
      ...totals,
      invoiceNo: '1819',
      dated: '2026-01-20',
      placeOfSupply: 'Rajasthan (08)',
      partyName: 'M/s Test Shop',
      partyGST: '08ABCDE1234F1Z5',
      partyAddress: 'Johari Bazaar, Jaipur',
      partyState: 'Rajasthan',
      bankName: 'HDFC Bank',
      ifsc: 'HDFC0001234',
      acNo: '50200012345',
      branch: 'Jaipur',
    },
    DEFAULT_SETTINGS
  );

  for (const expected of [
    'bill-sheet',
    'Garg Readymade &amp; Hosiery',
    '08ASZPG2729D2ZG',
    'Giriraj Dharan Ki Jai',
    'Wholesale of Readymade Item',
    'Siddhi Vinayak Complex, Sindhi Colony, Sikar House, Jaipur',
    '8955262340 / 9413578134',
    'TAX INVOICE',
    'Original Copy',
    '1819',
    '20/01/2026',
    'Place of Supply',
    'Reverse Charge',
    'Billed to',
    'Shipped to',
    'M/s Test Shop',
    '08ABCDE1234F1Z5',
    '6111',
    '6103',
    'Kids Suit',
    'Lower',
    'Bank',
    'HDFC Bank',
    'HDFC0001234',
    'Terms &amp; Conditions',
    "Receiver's Signature",
    'Authorised Signatory',
    amountInWords(totals.grand),
  ]) {
    assert.ok(html.includes(expected), `Missing expected text: ${expected}`);
  }
  assert.ok(!html.includes('bill-compact'));
});

test('bill HTML escapes user input and switches to compact mode above 4 items', () => {
  const items = Array.from({ length: 8 }, (_, i) => ({
    description: 'Lower',
    hsn: '6103',
    qty: i + 1,
    unit: 'Pcs.',
    rate: 100,
    amount: (i + 1) * 100,
  }));
  const html = buildInvoiceHtml({
    invoiceNo: '<script>alert(1)</script>',
    partyName: '<b>XSS</b>',
    dated: '2026-01-01',
    items,
    subtotal: 3600,
    taxable: 3600,
    cgst: 90,
    sgst: 90,
    igst: 0,
    grand: 3780,
    taxMode: 'cgst_sgst',
    taxRate: 5,
    totalQty: 36,
    discount: 0,
  });
  assert.ok(html.includes('bill-sheet bill-compact'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('<b>XSS</b>'));
  assert.ok(html.includes('&lt;b&gt;XSS&lt;/b&gt;'));
});
