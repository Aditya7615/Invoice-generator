# Garg Readymade & Hosiery — Billing App

Full-stack serverless billing web app for **Garg Readymade & Hosiery, Jaipur**, deployed on **Vercel** with permanent cloud storage in a **private Vercel Blob** store.

## Live Deployment

- **App URL:** https://garg-invoice.vercel.app
- **Repo:** https://github.com/Aditya7615/Invoice-generator
- **Storage:** Private Vercel Blob store `garg-invoice-blob` (bills persist across devices, browsers, redeployments, and cold starts — nothing bill-related is kept only in `localStorage`).
- **Access:** Opens directly with **no PIN lock** (PIN lock removed per shop owner request). Optional: setting `SHOP_PIN` in Vercel env vars re-enables PIN protection.

## Fixed Products & HSN Codes

Four fixed products (auto-fill HSN, and HSN remains editable per row, numeric 2–10 digits):

| Product | Default HSN | Default Unit |
| --- | --- | --- |
| Kids Suit | `6111` | Pcs. |
| Lower | `6103` | Pcs. |
| Nekar | `6103` | Pcs. |
| T-Shirt | `6109` | Pcs. |

> **Note on the 4th product:** three products were explicitly named (Kids Suit `6111`, Lower `6103`, Nekar `6103`). The fourth slot keeps the original bill's `T-Shirt` (`6109`) so the bill has 4 products; change `T-Shirt` in `lib/domain.js` and `public/app.js` (`DEFAULT_PRODUCTS`) if you want a different 4th product.

## Invoice Numbering Rules

- Counter starts at **1793**.
- Invoice number is **editable** in the form (highlighted input) with an **Auto** button to reset to the next automatic number.
- Saving invoice **1819** makes the next automatic invoice start at **1820**.
- Saving a **lower** custom number (e.g. `1750` when counter is `1821`) **never lowers** the counter.
- Non-pure-numeric numbers (e.g. `GST/1820-A`) are allowed and do not move the numeric counter.
- Saving a **duplicate** invoice number is rejected with HTTP `409` (`DUPLICATE_INVOICE`) — both via explicit number index claims (`numbers/<NO>.json` with `allowOverwrite: false`) and client pre-check. If a non-manually-typed auto number collides with another device's concurrent save, the app automatically allocates a fresh unused number on the server without losing form data.
- Deleting a bill **never lowers** `nextInvoice` (and releases that bill's number claim). Manual counter reset is available in **Settings → Next Auto Invoice Number** and via `POST /api/counter`.
- Bills can also be saved with a blank `invoiceNo` via API — the server atomically allocates `nextInvoice`.

## Bill Layout & Original Details

Every bill is rendered on a **single A4 portrait page** (`@page { size: A4 portrait; margin: 8mm; }`) in a **pure black-and-white printer-friendly format** — pure `#000` ink on `#fff` paper, crisp black rules and double top/bottom Grand Total borders, zero dark solid-fill bands or grey boxes (saves toner and avoids grey smudges on B&W printers) — and **large bold text** (14px item rows, 21px invoice number, 31px shop name, 21px Grand Total amount), with automatic density tiers so 1–20 item rows always fit on one page:

- 1–4 items: normal large-text layout
- 5–10 items: `.bill-compact`
- 11–20 items: `.bill-compact.bill-xcompact` (max `20` rows enforced in UI and backend)

All original bill details are preserved:

- `Garg Readymade & Hosiery`, `Wholesale of Readymade Item`, greeting `Giriraj Dharan Ki Jai`
- GSTIN `08ASZPG2729D2ZG`, `Siddhi Vinayak Complex, Sindhi Colony, Sikar House, Jaipur`, `Tel. : 8955262340 / 9413578134`
- `TAX INVOICE` bar, `Original Copy` / `Duplicate Copy` badge
- Invoice No., Dated, Place of Supply, State Code, Reverse Charge, GR/RR, Transport, Station / Delivery, E-Way Bill No.
- Billed To and Shipped To (party name, GSTIN, address, state + code)
- Item table: `#`, `Description of Goods`, `HSN`, `Qty.`, `Unit`, `Price`, `Amount (₹)`, Subtotal, Discount, Taxable Value, CGST/SGST (`rate/2` each, e.g. `2.5%` for 5% total) or IGST, bold bordered Grand Total row with total Qty
- Tax summary table (`Tax Rate`, `Taxable Amt.`, `CGST`, `SGST`, `IGST`, `Total Tax`)
- Amount in words (Indian numbering: Crore / Lakh / Thousand, paise supported)
- Bank / IFSC / A/c No. / Branch, Terms & Conditions (3 defaults, editable in Settings), Receiver's Signature, `for Garg Readymade & Hosiery`, `Authorised Signatory`
- Optional per-bill note / remark

## Features

- **New Bill:** live A4 preview with zoom, quick-add product chips with HSN, up to 20 item rows, tax mode auto-switch by state code (`08` = CGST+SGST, other states = IGST, can override), discount, bank & transport fields.
- **Save & Print:** save to cloud, `Save & Start Next Bill` advances cleanly, `Print / Save PDF` prints only the bill (`#print-root` isolated in `@media print`).
- **Saved Bills:** permanent cloud list with search (invoice no, party, GSTIN, item/HSN), month filter, CSV export, View/Print, Edit (update same bill), Copy (duplicate as new bill with next auto number), and Delete (with confirmation modal).
- **Settings:** shop info, default bank details (saved in cloud so future bills prefill them), tax rate, terms, and next auto invoice counter setter.
- **Mobile friendly:** On phones and tablets, item rows become labeled touch-friendly cards (Product, HSN, Qty, Unit, Rate, Amount, Delete — no horizontal scrolling), inputs use 16px+ font to avoid iOS auto-zoom, nav tabs go full width, a sticky `Edit Bill Details` / `View Live Bill` toggle shows either the form or a screen-fitted live preview, Saved Bills become responsive cards, and modals fit screen width.
- **Optional security:** Unlocked by default. If `SHOP_PIN` is set in env vars, `lib/http.js` enforces a timing-safe PIN check (`x-shop-pin` header) on every API route and the UI shows the PIN modal on HTTP 401.

## Architecture

```
api/                    Vercel serverless functions (ESM, default-exported Node req/res handlers)
  health.js             GET  /api/health      (public health, storage kind, pinProtected flag)
  bootstrap.js          GET  /api/bootstrap   (products, nextInvoice, settings, bills, stats in one call)
  bills.js              GET  /api/bills       (list/search/date filter + nextInvoice), POST /api/bills (create)
  bill.js               GET/PUT/DELETE /api/bill?id=<id> (single bill read, update, delete)
  settings.js           GET/PUT /api/settings (shop, bank, tax, terms defaults)
  counter.js            GET/POST /api/counter (read / manually set next auto invoice number)

lib/
  domain.js             PRODUCTS catalog, DEFAULT_SETTINGS, validation, totals, invoice counter math, amountInWords
  repository.js         Storage-agnostic bill repository (mutex + CAS retries, number claims, monthly index shards)
  runtime.js            Storage & prefix selection (Vercel Blob vs local filesystem, env-isolated prefixes)
  http.js               PIN auth (timingSafeEqual), JSON body parsing, method checks, error-to-HTTP mapping
  storage/
    blob.js             Private Vercel Blob adapter (get/put/del/list, ifMatch CAS, allowOverwrite:false, W/ etag normalization)
    file.js             Local filesystem adapter with per-key locks and atomic rename (dev fallback)
    memory.js           In-memory adapter for unit tests

public/
  index.html            App shell, PIN modal, 3 tabs, print modal, confirm modal
  app.js                UI state, API client (x-shop-pin), live preview, Saved Bills, Settings
  invoice-html.js       Pure shared HTML string builder for bills (also imported by tests)
  styles.css            App UI + bill print stylesheet (A4 portrait, density tiers)

scripts/
  build.mjs             Copies public/ -> dist/ (Vercel static outputDirectory)
  check-syntax.mjs      Syntax-checks all JS modules
  dev-server.mjs        Local HTTP server running the real api/*.js handlers + static files
  cdp-client.mjs        Headless Chrome DevTools Protocol helper
  verify-e2e.mjs        Full browser end-to-end test including PIN, counter, print PDF & persistence
```

### Blob Data Layout & Concurrency

Default Blob prefixes are isolated by environment so local/preview testing never touches shop bills:

- Production (`VERCEL_ENV=production`): `invoice-app/`
- Preview (`VERCEL_ENV=preview`): `invoice-app-preview/`
- Local dev (`npm run dev` with Blob token): `invoice-app-dev/`
- Override anytime with `BLOB_PREFIX`.

Inside the prefix:

- `bills/<uuid>.json` — full saved bill JSON (single source of truth for a bill).
- `numbers/<INVOICE_NO>.json` — invoice-number claim marker written with `allowOverwrite: false` (atomic cross-instance duplicate guard).
- `meta/state.json` — `{ nextInvoice }` updated via compare-and-swap (`ifMatch` on Blob ETag).
- `meta/settings.json` — shop & bill default settings via CAS.
- `meta/index/YYYY-MM.json` — monthly bill-summary shards via CAS (keeps list/search fast without a single hot global index blob; reads merge relevant shards in parallel).

Blob ETags returned through CDN headers can be weak (`W/"..."`) or quoted (`"..."`); `lib/storage/blob.js` normalizes both before sending `ifMatch`.

If the app is running on Vercel **without** Blob configured, API routes return `503 STORAGE_UNCONFIGURED` rather than pretending to save. Locally without Blob credentials, `npm run dev` falls back to `.data/` files on disk.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `SHOP_PIN` | No (unset = no lock) | Optional PIN required in `x-shop-pin` header when set. Leave unset for lock-free access. |
| `BLOB_READ_WRITE_TOKEN` | For cloud storage | Static read-write token for the private Blob store (auto-added by `vercel storage connect --add-rw-token`). |
| `BLOB_STORE_ID` | Optional | Blob store id (used with `VERCEL_OIDC_TOKEN` only on Vercel itself when `BLOB_READ_WRITE_TOKEN` is not set). |
| `BLOB_PREFIX` | Optional | Blob key prefix override. |
| `PORT` | Optional (local) | Local dev server port (default `3000`). |
| `LOCAL_DATA_DIR` | Optional (local) | Directory for local `.data` file storage (default `.data`). |

## Local Development

Prerequisites: Node.js 22 (`package.json` engines `22.x`), npm.

```bash
npm install
cp .env.example .env.local   # add Blob token if testing cloud storage locally (PIN optional, blank = no lock)
npm run dev                  # http://localhost:3000
```

To run locally against real Vercel Blob credentials pulled from the linked Vercel project:

```bash
vercel link
vercel env pull .env.local
npm run dev
```

Because `lib/runtime.js` uses `invoice-app-dev` locally when `BLOB_PREFIX` is not set, local testing against real Blob does not touch production `invoice-app` bills.

## Tests & Verification

```bash
npm run check         # syntax check all JS modules
npm test              # 17 unit/API/repository/HTML tests (node --test)
npm run build         # build dist/ static output
npm run verify:e2e    # full headless-Chrome E2E against a temp local server (needs Chrome installed)
```

What is verified:

- **Unit & API tests (`npm test`):** fixed catalog & HSN rules, HSN editability, CGST/SGST/IGST/nil math, `1819 → 1820` monotonic counter, lower-number non-regression, GSTIN/HSN/qty/date validation, amount-in-words, PIN enforcement & full CRUD over HTTP handlers, bill HTML field completeness & XSS escaping, cross-instance duplicate 409 and concurrent index/counter CAS, update/delete semantics, settings persistence, server-side blank-number auto-allocation and collision handling.
- **Browser E2E (`npm run verify:e2e`):** PIN modal, wrong-PIN rejection, default `1793` and 4 HSN chips, saving `1819` → `1820`, printed PDF via Chrome `Page.printToPDF` verified with `pypdf` as **1 page A4 portrait (`595×842pt`)** containing invoice number, HSNs, product names and signatory text, `Save & Start Next` resets to `1820`, lower custom number keeps `1821`, duplicate `1819` blocked in UI, Saved Bills search & Edit, full page reload persistence. Also verified A4 1-page portrait fit for 1, 4, 5, 6, 8, 12, 14, 15 and 20 item rows with long party names/addresses, and no horizontal overflow at 390px, 768px, 1024px and 1440px viewports.
- **Real Vercel Blob smoke test:** verified `allowOverwrite: false` and `ifMatch` precondition behavior, `W/` weak ETag normalization, cold-start read persistence, 10 concurrent multi-instance auto-allocated creates across two months (10/10 succeeded, no lost index entries, unique numbers), cross-month update shard moves, and concurrent deletes with non-regressing counter.
- **Live production browser & API verification:** tested on `https://garg-invoice.vercel.app` (PIN gate, wrong PIN, save bill to cloud, Saved Bills view, print PDF 1-page A4 portrait, delete via UI confirm, and reset test counter back to `1793`).

## Vercel Deployment & Setup

The project is linked to Vercel project `invoice-generator` (team `aditya7615s-projects`), connected to GitHub `Aditya7615/Invoice-generator` so pushes to `main` deploy to production automatically.

Environment variables already configured on Vercel (`production`, `preview`, `development`):

- `BLOB_READ_WRITE_TOKEN`, `BLOB_STORE_ID` (from private store `garg-invoice-blob` connected with `--add-rw-token`)

`SHOP_PIN` is intentionally **not** set, so the app opens with no PIN lock. To re-enable a PIN lock later:

```bash
printf '%s\n' 'YOUR_NEW_PIN' | vercel env add SHOP_PIN production
# repeat for preview/development if desired, then redeploy (or push an empty commit)
vercel deploy --prod --yes
# To remove the lock again:
vercel env rm SHOP_PIN production --yes
```

To deploy manually:

```bash
npm run build
vercel deploy --prod --yes
```

## CI

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests (Node 22, `npm ci`, `npm run check`, `npm test`, `npm run build`, `test -f dist/index.html`). It uses no secrets and no browser dependencies, so it does not send spurious failure emails.
