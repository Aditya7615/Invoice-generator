import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStorage } from '../lib/storage/memory.js';
import { createBillRepository } from '../lib/repository.js';
import health from '../api/health.js';
import bootstrap from '../api/bootstrap.js';
import billsApi from '../api/bills.js';
import billApi from '../api/bill.js';
import settingsApi from '../api/settings.js';
import counterApi from '../api/counter.js';

function mockReq(method, url, body, headers = {}) {
  return { method, url, headers, body };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    },
  };
}

async function call(handler, method, url, body, headers) {
  const req = mockReq(method, url, body, headers);
  const res = mockRes();
  await handler(req, res);
  return res;
}

test('API handlers enforce PIN and support full bill CRUD + counter', async (t) => {
  const prevPin = process.env.SHOP_PIN;
  process.env.SHOP_PIN = '2468';
  globalThis.__INVOICE_REPOSITORY__ = createBillRepository(createMemoryStorage(), { prefix: 'api-test' });

  t.after(() => {
    if (prevPin === undefined) delete process.env.SHOP_PIN;
    else process.env.SHOP_PIN = prevPin;
    delete globalThis.__INVOICE_REPOSITORY__;
  });

  const healthRes = await call(health, 'GET', '/api/health');
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.pinProtected, true);

  const noPin = await call(bootstrap, 'GET', '/api/bootstrap');
  assert.equal(noPin.statusCode, 401);

  const badPin = await call(bootstrap, 'GET', '/api/bootstrap', undefined, { 'x-shop-pin': '0000' });
  assert.equal(badPin.statusCode, 401);

  const auth = { 'x-shop-pin': '2468' };
  const boot = await call(bootstrap, 'GET', '/api/bootstrap', undefined, auth);
  assert.equal(boot.statusCode, 200);
  assert.equal(boot.body.nextInvoice, 1793);
  assert.equal(boot.body.products.length, 4);

  const payload = {
    invoiceNo: '1819',
    dated: '2026-01-25',
    partyName: 'Jaipur Hosiery Mart',
    items: [{ productId: 'nekar', qty: 20, rate: 90 }],
    taxMode: 'cgst_sgst',
    taxRate: 5,
  };

  const created = await call(billsApi, 'POST', '/api/bills', payload, auth);
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.nextInvoice, 1820);
  assert.equal(created.body.bill.items[0].hsn, '6103');

  const dup = await call(billsApi, 'POST', '/api/bills', payload, auth);
  assert.equal(dup.statusCode, 409);

  const list = await call(billsApi, 'GET', '/api/bills');
  assert.equal(list.statusCode, 401);
  const listAuth = await call(billsApi, 'GET', '/api/bills?q=Jaipur', undefined, auth);
  assert.equal(listAuth.statusCode, 200);
  assert.equal(listAuth.body.bills.length, 1);

  const id = created.body.bill.id;
  const got = await call(billApi, 'GET', `/api/bill?id=${id}`, undefined, auth);
  assert.equal(got.statusCode, 200);
  assert.equal(got.body.bill.items[0].hsn, '6103');

  const upd = await call(billApi, 'PUT', `/api/bill?id=${id}`, { ...payload, discount: 20 }, auth);
  assert.equal(upd.statusCode, 200);
  assert.equal(upd.body.bill.discount, 20);

  const setNext = await call(counterApi, 'POST', '/api/counter', { nextInvoice: 5000 }, auth);
  assert.equal(setNext.statusCode, 200);
  assert.equal(setNext.body.nextInvoice, 5000);

  const badCounter = await call(counterApi, 'POST', '/api/counter', { nextInvoice: -10 }, auth);
  assert.equal(badCounter.statusCode, 400);

  const setSaved = await call(settingsApi, 'PUT', '/api/settings', { bankName: 'PNB', ifsc: 'pnb00011' }, auth);
  assert.equal(setSaved.statusCode, 200);
  assert.equal(setSaved.body.settings.bankName, 'PNB');

  const del = await call(billApi, 'DELETE', `/api/bill?id=${id}`, {}, auth);
  assert.equal(del.statusCode, 200);
  assert.equal(del.body.ok, true);
  assert.equal(del.body.nextInvoice, 5000);
});
