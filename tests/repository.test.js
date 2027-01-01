import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStorage } from '../lib/storage/memory.js';
import { createBillRepository } from '../lib/repository.js';

function sampleBill(invoiceNo, overrides = {}) {
  return {
    invoiceNo: String(invoiceNo),
    dated: '2026-01-20',
    partyName: 'Kumar Readymade',
    partyState: 'Rajasthan',
    stateCode: '08',
    items: [
      { productId: 'kids-suit', qty: 12, rate: 300 },
      { productId: 'lower', qty: 6, rate: 150 },
    ],
    discount: 0,
    taxMode: 'cgst_sgst',
    taxRate: 5,
    ...overrides,
  };
}

test('saving 1819 makes next auto-start 1820, stores bill permanently in storage', async () => {
  const storage = createMemoryStorage();
  const repo = createBillRepository(storage, { prefix: 'test' });

  const initial = await repo.bootstrap();
  assert.equal(initial.nextInvoice, 1793);
  assert.equal(initial.products.length, 4);
  assert.equal(initial.bills.length, 0);

  const created = await repo.createBill(sampleBill(1819));
  assert.equal(created.bill.invoiceNo, '1819');
  assert.equal(created.nextInvoice, 1820);
  assert.equal(created.bill.items[0].hsn, '6111');
  assert.equal(created.bill.items[1].hsn, '6103');

  const fetched = await repo.getBill(created.bill.id);
  assert.equal(fetched.grand, created.bill.grand);

  // A fresh repository instance over the same storage sees the persisted data (simulating restart / new serverless container).
  const repo2 = createBillRepository(storage, { prefix: 'test' });
  const after = await repo2.bootstrap();
  assert.equal(after.nextInvoice, 1820);
  assert.equal(after.bills.length, 1);
  assert.equal(after.bills[0].invoiceNo, '1819');

  // Saving a lower custom invoice number never lowers nextInvoice.
  await repo.createBill(sampleBill('1795'));
  assert.equal(await repo.getNextInvoice(), 1820);

  // Saving a higher number moves nextInvoice forward.
  const third = await repo.createBill(sampleBill(1900));
  assert.equal(third.nextInvoice, 1901);
});

test('duplicate invoice numbers are rejected with 409 (even across instances)', async () => {
  const storage = createMemoryStorage();
  const repoA = createBillRepository(storage, { prefix: 'race' });
  const repoB = createBillRepository(storage, { prefix: 'race' });

  const results = await Promise.allSettled([
    repoA.createBill(sampleBill(1819)),
    repoB.createBill(sampleBill(1819)),
  ]);

  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.status, 409);
  assert.equal(failed[0].reason.code, 'DUPLICATE_INVOICE');

  const listed = await repoA.listBills();
  assert.equal(listed.bills.length, 1);
});

test('concurrent distinct invoices across instances do not lose index or counter updates', async () => {
  const storage = createMemoryStorage();
  const repos = Array.from({ length: 4 }, () => createBillRepository(storage, { prefix: 'conc' }));
  const numbers = [1819, 1820, 1821, 1822, 1823, 1824, 1825, 1826];

  await Promise.all(
    numbers.map((n, i) => repos[i % repos.length].createBill(sampleBill(n)))
  );

  const repo = repos[0];
  const next = await repo.getNextInvoice();
  assert.equal(next, 1827);
  const listed = await repo.listBills();
  assert.equal(listed.bills.length, numbers.length);
});

test('editing a bill updates number index, and deleting never lowers nextInvoice', async () => {
  const storage = createMemoryStorage();
  const repo = createBillRepository(storage, { prefix: 'edit' });

  const { bill } = await repo.createBill(sampleBill(1819));
  assert.equal(await repo.getNextInvoice(), 1820);

  const updated = await repo.updateBill(bill.id, sampleBill(1850, { partyName: 'New Party Name' }));
  assert.equal(updated.bill.partyName, 'New Party Name');
  assert.equal(updated.bill.invoiceNo, '1850');
  assert.equal(updated.nextInvoice, 1851);

  // Old invoice number was released and can be used again if desired.
  const reused = await repo.createBill(sampleBill(1819));
  assert.equal(reused.bill.invoiceNo, '1819');
  assert.equal(reused.nextInvoice, 1851);

  const del = await repo.deleteBill(bill.id);
  assert.equal(del.ok, true);
  await assert.rejects(() => repo.getBill(bill.id), (e) => e.status === 404);
  assert.equal(await repo.getNextInvoice(), 1851);

  const search = await repo.listBills({ q: '6111' });
  assert.equal(search.bills.length, 1);
});

test('settings and counter setters persist and validate', async () => {
  const storage = createMemoryStorage();
  const repo = createBillRepository(storage, { prefix: 'set' });

  const settings = await repo.saveSettings({
    bankName: 'State Bank of India',
    ifsc: 'sbin0001234',
    acNo: '1234567890',
    branch: 'Sikar House Jaipur',
    terms: 'Goods once sold not returnable\nPayment in 15 days',
  });
  assert.equal(settings.ifsc, 'SBIN0001234');
  assert.deepEqual(settings.terms, ['Goods once sold not returnable', 'Payment in 15 days']);

  const reloaded = await repo.getSettings();
  assert.equal(reloaded.bankName, 'State Bank of India');
  assert.equal(reloaded.gstin, '08ASZPG2729D2ZG');

  const bill = await repo.createBill(sampleBill(1800, { bankName: '' }));
  assert.equal(bill.bill.bankName, ''); // explicit blank respected

  assert.equal(await repo.setNextInvoice(1793), 1793);
  await assert.rejects(() => repo.setNextInvoice(-5), (e) => e.status === 400);
});

test('blank invoiceNo auto-allocates from nextInvoice and survives manual counter reset collisions', async () => {
  const storage = createMemoryStorage();
  const repo = createBillRepository(storage, { prefix: 'auto' });

  const a1 = await repo.createBill(sampleBill(''));
  assert.equal(a1.bill.invoiceNo, '1793');
  assert.equal(a1.nextInvoice, 1794);

  const a2 = await repo.createBill(sampleBill(''));
  assert.equal(a2.bill.invoiceNo, '1794');
  assert.equal(a2.nextInvoice, 1795);

  await repo.setNextInvoice(1793);
  const a3 = await repo.createBill(sampleBill(''));
  assert.equal(a3.bill.invoiceNo, '1795');
  assert.equal(a3.nextInvoice, 1796);

  const concurrent = await Promise.all([
    createBillRepository(storage, { prefix: 'auto' }).createBill(sampleBill('')),
    createBillRepository(storage, { prefix: 'auto' }).createBill(sampleBill('')),
    createBillRepository(storage, { prefix: 'auto' }).createBill(sampleBill('')),
  ]);
  const numbers = concurrent.map((r) => Number(r.bill.invoiceNo));
  assert.equal(new Set(numbers).size, 3);
  assert.ok(numbers.every((n) => n >= 1796));
  assert.equal((await repo.bootstrap()).bills.length, 6);
  assert.equal(await repo.getNextInvoice(), 1799);
});
