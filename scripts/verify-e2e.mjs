import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome } from './cdp-client.mjs';

const root = process.cwd();
const port = 3215 + Math.floor(Math.random() * 100);
const pin = '8642';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-e2e-data-'));
fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, ['scripts/dev-server.mjs'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    SHOP_PIN: pin,
    LOCAL_DATA_DIR: dataDir,
    BLOB_READ_WRITE_TOKEN: '',
    BLOB_STORE_ID: '',
    VERCEL_OIDC_TOKEN: '',
    VERCEL: '',
  },
  stdio: 'pipe',
});

let serverLog = '';
server.stdout.on('data', (d) => {
  serverLog += d.toString();
});
server.stderr.on('data', (d) => {
  serverLog += d.toString();
});

const baseUrl = `http://127.0.0.1:${port}`;
for (let i = 0; i < 40; i += 1) {
  try {
    const r = await fetch(`${baseUrl}/api/health`);
    if (r.ok) break;
  } catch {
    // wait for server
  }
  await sleep(150);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

let chrome;
try {
  chrome = await launchChrome();
  await chrome.navigate(baseUrl);

  await chrome.waitFor(`!document.getElementById('pin-modal').classList.contains('hidden')`);
  console.log('PASS: PIN gate shown on first visit');

  // Wrong PIN rejected
  await chrome.evaluate(`
    document.getElementById('pin-input').value = '0000';
    document.getElementById('pin-submit-btn').click();
  `);
  await sleep(900);
  assert(
    await chrome.evaluate(`!document.getElementById('pin-modal').classList.contains('hidden')`),
    'Wrong PIN should not unlock'
  );
  console.log('PASS: Wrong PIN rejected');

  // Correct PIN unlocks
  await chrome.evaluate(`
    document.getElementById('pin-input').value = '${pin}';
    document.getElementById('pin-submit-btn').click();
  `);
  await chrome.waitFor(
    `window.__GARG_APP__ && window.__GARG_APP__.state.formInitialized === true && document.getElementById('pin-modal').classList.contains('hidden')`
  );

  const initial = await chrome.evaluate(`({
    next: window.__GARG_APP__.state.nextInvoice,
    input: document.getElementById('f-invNo').value,
    chips: document.querySelectorAll('.prod-chip').length,
    chipsText: document.getElementById('quick-products').innerText,
  })`);
  assert(initial.next === 1793 && initial.input === '1793', 'Initial next invoice should be 1793');
  assert(initial.chips === 4, 'Exactly 4 product chips');
  for (const label of ['Kids Suit', '6111', 'Lower', '6103', 'Nekar', 'T-Shirt', '6109']) {
    assert(initial.chipsText.includes(label), `Missing product label ${label}`);
  }
  console.log('PASS: Default next invoice 1793 and 4 products with HSN');

  // Fill a full bill with invoice 1819 and all 4 products
  await chrome.evaluate(`
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal('f-invNo', '1819');
    setVal('f-partyName', 'Balaji Garments & Hosiery');
    setVal('f-partyAddress', 'Shop 42, Kishanpole Bazaar, Jaipur');
    setVal('f-partyGST', '08AABCS1234F1Z8');
    setVal('f-bankName', 'Punjab National Bank');
    setVal('f-ifsc', 'PUNB0123456');
    setVal('f-acNo', '1234567890123');
    setVal('f-branch', 'Jaipur Main');
    document.querySelectorAll('.prod-chip').forEach((chip) => chip.click());
    const rows = document.querySelectorAll('#items-body .item-row');
    const values = [[50, 285], [100, 135], [40, 95], [60, 120]];
    rows.forEach((row, i) => {
      const q = row.querySelector('.it-qty');
      q.value = String(values[i][0]);
      q.dispatchEvent(new Event('input', { bubbles: true }));
      const r = row.querySelector('.it-rate');
      r.value = String(values[i][1]);
      r.dispatchEvent(new Event('input', { bubbles: true }));
    });
  `);

  const previewCheck = await chrome.evaluate(`(() => {
    const sheet = document.querySelector('#live-preview .bill-sheet');
    return {
      text: sheet.innerText,
      height: sheet.getBoundingClientRect().height,
      grand: document.getElementById('sum-grand').textContent,
    };
  })()`);
  assert(previewCheck.text.includes('6111') && previewCheck.text.includes('6109'), 'Preview contains HSN codes');
  assert(previewCheck.text.includes('1819'), 'Preview contains invoice number');
  assert(previewCheck.height < 1062, `4-item sheet height ${previewCheck.height}px should fit A4 portrait`);
  assert(previewCheck.grand === '₹40,687.50', `Expected grand ₹40,687.50, got ${previewCheck.grand}`);

  await chrome.evaluate(`document.getElementById('save-bill-btn').click()`);
  await chrome.waitFor(`!window.__GARG_APP__.state.saving && window.__GARG_APP__.state.bills.length === 1`);

  const afterFirst = await chrome.evaluate(`({
    next: window.__GARG_APP__.state.nextInvoice,
    savedNo: window.__GARG_APP__.state.bills[0].invoiceNo,
    editingId: window.__GARG_APP__.state.editingId,
  })`);
  assert(afterFirst.next === 1820, `After saving 1819 next should be 1820, got ${afterFirst.next}`);
  console.log('PASS: Saving 1819 advances next auto invoice to 1820');

  // Print preview PDF via print modal (uses @media print A4 portrait)
  await chrome.evaluate(`document.getElementById('preview-print-btn').click()`);
  await chrome.waitFor(`!document.getElementById('print-modal').classList.contains('hidden')`);
  const pdfPath = path.join(root, 'artifacts/e2e-bill-1819.pdf');
  await chrome.printPdf(pdfPath);
  await chrome.evaluate(`document.getElementById('print-close-btn').click()`);

  const pdfCheck = JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        `import warnings, json; warnings.filterwarnings('ignore'); from pypdf import PdfReader; r=PdfReader(${JSON.stringify(pdfPath)}); p=r.pages[0]; print(json.dumps({'pages':len(r.pages),'w':float(p.mediabox.width),'h':float(p.mediabox.height),'text':p.extract_text()}))`,
      ],
      { encoding: 'utf8' }
    )
  );
  assert(pdfCheck.pages === 1, `Printed PDF must be 1 page, got ${pdfCheck.pages}`);
  assert(pdfCheck.w < pdfCheck.h, 'Printed PDF must be portrait');
  for (const needle of ['1819', 'Kids Suit', 'Nekar', '6111', '6103', 'Authorised Signatory']) {
    assert(pdfCheck.text.includes(needle), `PDF text missing "${needle}"`);
  }
  console.log(`PASS: Printed bill PDF is 1-page A4 portrait (${pdfCheck.w.toFixed(0)}x${pdfCheck.h.toFixed(0)}pt) with all details`);

  // Save & Start Next -> resets form to 1820 and does NOT duplicate 1819
  await chrome.evaluate(`document.getElementById('save-next-btn').click()`);
  await chrome.waitFor(`!window.__GARG_APP__.state.saving && document.getElementById('f-invNo').value === '1820'`);
  assert(
    await chrome.evaluate(`window.__GARG_APP__.state.bills.length === 1`),
    'Save & Start Next on already-saved bill should update, not duplicate'
  );
  console.log('PASS: Save & Start Next Bill resets form to 1820 without duplicating');

  // Save bill 1820
  await chrome.evaluate(`
    document.getElementById('f-partyName').value = 'Shree Nath Cloth House';
    document.getElementById('f-partyName').dispatchEvent(new Event('input', { bubbles: true }));
    const q = document.querySelector('.it-qty');
    q.value = '25';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const r = document.querySelector('.it-rate');
    r.value = '200';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('save-bill-btn').click();
  `);
  await chrome.waitFor(`!window.__GARG_APP__.state.saving && window.__GARG_APP__.state.bills.length === 2`);
  assert(await chrome.evaluate(`window.__GARG_APP__.state.nextInvoice`) === 1821, 'Next after 1820 should be 1821');

  // Lower custom number does not reduce next
  await chrome.evaluate(`
    document.getElementById('clear-form-btn').click();
    document.getElementById('f-invNo').value = '1750';
    document.getElementById('f-invNo').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('f-partyName').value = 'Small Custom Bill';
    document.getElementById('f-partyName').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.it-qty').value = '10';
    document.querySelector('.it-qty').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.it-rate').value = '100';
    document.querySelector('.it-rate').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('save-bill-btn').click();
  `);
  await chrome.waitFor(`!window.__GARG_APP__.state.saving && window.__GARG_APP__.state.bills.length === 3`);
  assert(await chrome.evaluate(`window.__GARG_APP__.state.nextInvoice`) === 1821, 'Lower number must not lower next');
  console.log('PASS: Lower custom number (1750) does not reduce next counter (1821)');

  // Duplicate 1819 rejected with clear toast
  await chrome.evaluate(`
    document.getElementById('clear-form-btn').click();
    document.getElementById('f-invNo').value = '1819';
    document.getElementById('f-invNo').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('f-partyName').value = 'Duplicate Attempt';
    document.getElementById('f-partyName').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.it-qty').value = '5';
    document.querySelector('.it-qty').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('save-bill-btn').click();
  `);
  await chrome.waitFor(
    `[...document.querySelectorAll('.toast.error')].some(el => el.textContent.includes('already exists'))`
  );
  assert(await chrome.evaluate(`window.__GARG_APP__.state.bills.length`) === 3, 'Duplicate must not be stored');
  console.log('PASS: Duplicate invoice number rejected in UI');

  // Saved Bills view, search, and edit
  await chrome.evaluate(`document.querySelector('.nav-tab[data-view="saved"]').click()`);
  await chrome.waitFor(`document.querySelectorAll('#saved-list .bill-card').length === 3`);
  await chrome.evaluate(`
    document.getElementById('s-search').value = '1819';
    document.getElementById('s-search').dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert(await chrome.evaluate(`document.querySelectorAll('#saved-list .bill-card').length`) === 1, 'Search filters to 1');
  await chrome.evaluate(`document.querySelector('#saved-list button[data-action="edit"]').click()`);
  await chrome.waitFor(`window.__GARG_APP__.state.activeView === 'new' && document.getElementById('f-invNo').value === '1819'`);
  console.log('PASS: Saved Bills list, search and Edit-to-form work');

  // Reload persistence check (bills come from backend filesystem store, not browser state)
  await chrome.evaluate(`indexedDB.databases()`);
  await chrome.send('Page.reload');
  await chrome.waitFor(
    `window.__GARG_APP__ && window.__GARG_APP__.state.formInitialized === true && window.__GARG_APP__.state.bills.length === 3`
  );
  const reloaded = await chrome.evaluate(`({
    next: window.__GARG_APP__.state.nextInvoice,
    input: document.getElementById('f-invNo').value,
  })`);
  assert(reloaded.next === 1821, 'After reload nextInvoice should still be 1821');
  assert(reloaded.input === '1821', 'New bill input after reload should default to 1821');
  console.log('PASS: Bills and invoice counter persist after full browser reload');

  console.log('\nALL END-TO-END BROWSER CHECKS PASSED');
} catch (err) {
  console.error('E2E FAILED:', err.message);
  console.error('Server log:\n', serverLog);
  process.exitCode = 1;
} finally {
  if (chrome) await chrome.close();
  server.kill('SIGKILL');
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
}
