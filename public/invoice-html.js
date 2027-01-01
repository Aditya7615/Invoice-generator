export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtMoney(n) {
  const num = Number(n) || 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.round((num + Number.EPSILON) * 100) / 100);
}

export function fmtQty(n) {
  const num = Number(n) || 0;
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 1000) / 1000);
}

export function fmtDate(iso) {
  const s = String(iso || '');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s || '—';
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
  const out = [];
  if (h) out.push(`${ONES[h]} Hundred`);
  if (r) out.push(twoDigits(r));
  return out.join(' ');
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

function r2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function calcBillTotals(items = [], discount = 0, taxMode = 'cgst_sgst', taxRate = 5) {
  const rows = items.map((it) => {
    const qty = Number(it.qty) || 0;
    const rate = Number(it.rate) || 0;
    return { ...it, amount: r2(qty * rate) };
  });
  const subtotal = r2(rows.reduce((s, it) => s + it.amount, 0));
  const disc = Math.min(r2(Math.max(0, Number(discount) || 0)), subtotal);
  const taxable = r2(subtotal - disc);
  const rate = Math.min(28, Math.max(0, Number(taxRate) || 0));
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  if (taxMode === 'cgst_sgst') {
    const totalGst = r2((taxable * rate) / 100);
    cgst = r2(totalGst / 2);
    sgst = r2(totalGst - cgst);
  } else if (taxMode === 'igst') {
    igst = r2((taxable * rate) / 100);
  }
  const taxTotal = r2(cgst + sgst + igst);
  const grand = r2(taxable + taxTotal);
  const totalQty = r2(rows.reduce((s, it) => s + (Number(it.qty) || 0), 0));
  return { items: rows, subtotal, discount: disc, taxable, taxMode, taxRate: rate, cgst, sgst, igst, taxTotal, grand, totalQty };
}

export function buildInvoiceHtml(bill, settings = {}) {
  const b = bill || {};
  const shopName = b.shopName || settings.shopName || 'Garg Readymade & Hosiery';
  const tagline = b.tagline || settings.tagline || 'Wholesale of Readymade Item';
  const greeting = b.greeting || settings.greeting || 'Giriraj Dharan Ki Jai';
  const gstin = b.shopGST || settings.gstin || '08ASZPG2729D2ZG';
  const address = b.shopAddress || settings.address || 'Siddhi Vinayak Complex, Sindhi Colony, Sikar House, Jaipur';
  const phone = b.shopPhone || settings.phone || '8955262340 / 9413578134';
  const copyType = b.copyType || 'Original Copy';
  const terms = Array.isArray(settings.terms) && settings.terms.length
    ? settings.terms
    : [
        'Goods once sold will not be taken back.',
        'Interest @ 24% p.a. if not paid within 15 days.',
        'Subject to Jaipur Jurisdiction Only.',
      ];

  const items = Array.isArray(b.items) ? b.items : [];
  const totals = b.grand !== undefined && b.subtotal !== undefined
    ? { ...b, items }
    : calcBillTotals(items, b.discount, b.taxMode, b.taxRate);

  const taxRate = Number(totals.taxRate ?? b.taxRate ?? 5);
  const halfRate = Math.round((taxRate / 2) * 100) / 100;

  const rowsHtml = totals.items.map((it, i) => `<tr>
    <td class="c">${i + 1}</td>
    <td class="l strong">${escapeHtml(it.description || '')}</td>
    <td class="c hsn-cell">${escapeHtml(it.hsn || '')}</td>
    <td class="r">${fmtQty(it.qty)}</td>
    <td class="c">${escapeHtml(it.unit || 'Pcs.')}</td>
    <td class="r">${fmtMoney(it.rate)}</td>
    <td class="r strong">${fmtMoney(it.amount)}</td>
  </tr>`).join('');

  let taxRows = '';
  let summaryRow = '';
  if (totals.taxMode === 'igst') {
    taxRows = `<tr class="tax-line"><td colspan="6" class="r">Add : IGST @ ${taxRate}%</td><td class="r strong">${fmtMoney(totals.igst)}</td></tr>`;
  } else if (totals.taxMode === 'none') {
    taxRows = `<tr class="tax-line"><td colspan="6" class="r">GST (Not Applicable / Nil)</td><td class="r strong">0.00</td></tr>`;
  } else {
    taxRows = `<tr class="tax-line"><td colspan="6" class="r">Add : CGST @ ${halfRate}%</td><td class="r strong">${fmtMoney(totals.cgst)}</td></tr>
      <tr class="tax-line"><td colspan="6" class="r">Add : SGST @ ${halfRate}%</td><td class="r strong">${fmtMoney(totals.sgst)}</td></tr>`;
  }

  const gstLabel = totals.taxMode === 'cgst_sgst'
    ? `CGST ${halfRate}% + SGST ${halfRate}%`
    : totals.taxMode === 'igst'
      ? `IGST ${taxRate}%`
      : 'Nil';
  summaryRow = `<tr>
    <td class="c strong">${escapeHtml(gstLabel)}</td>
    <td class="r">${fmtMoney(totals.taxable)}</td>
    <td class="r">${fmtMoney(totals.cgst)}</td>
    <td class="r">${fmtMoney(totals.sgst)}</td>
    <td class="r">${fmtMoney(totals.igst)}</td>
    <td class="r strong">${fmtMoney(totals.taxTotal ?? (Number(totals.cgst || 0) + Number(totals.sgst || 0) + Number(totals.igst || 0)))}</td>
  </tr>`;

  const stateCode = b.stateCode || '08';
  const partyStateLine = `${escapeHtml(b.partyState || 'Rajasthan')}${stateCode ? ` (${escapeHtml(stateCode)})` : ''}`;
  const shipState = b.shipState || b.partyState || 'Rajasthan';
  const shipStateLine = `${escapeHtml(shipState)}${stateCode ? ` (${escapeHtml(stateCode)})` : ''}`;
  const compactClass = items.length > 14 ? ' bill-compact bill-xcompact' : items.length > 4 ? ' bill-compact' : '';

  return `<div class="bill-sheet${compactClass}">
    <div class="bill-inner">
      <header class="bill-head">
        <div class="bill-greeting">&#128591; ${escapeHtml(greeting)} &#128591;</div>
        <div class="bill-meta-top">
          <span>GSTIN : ${escapeHtml(gstin)}</span>
          <span class="bill-copy-badge">${escapeHtml(copyType)}</span>
        </div>
        <div class="bill-shop-name">${escapeHtml(shopName)}</div>
        <div class="bill-tagline">${escapeHtml(tagline)}</div>
        <div class="bill-address">${escapeHtml(address)}</div>
        <div class="bill-phone">Tel. : ${escapeHtml(phone)}</div>
        <div class="bill-title-bar"><span>TAX INVOICE</span></div>
      </header>

      <table class="bill-box bill-info">
        <tr>
          <td class="w-half">
            <div><span class="lbl">Invoice No. :</span> <span class="inv-no-big">${escapeHtml(b.invoiceNo || '—')}</span> &nbsp;&nbsp; <span class="lbl">Dated :</span> <b>${escapeHtml(fmtDate(b.dated))}</b></div>
            <div><span class="lbl">Place of Supply :</span> <b>${escapeHtml(b.placeOfSupply || 'Rajasthan (08)')}</b></div>
            <div><span class="lbl">Reverse Charge :</span> <b>${escapeHtml(b.reverseCharge || 'N')}</b> &nbsp; <span class="lbl">GR/RR :</span> <b>${escapeHtml(b.grNo || '—')}</b></div>
          </td>
          <td>
            <div><span class="lbl">Transport :</span> <b>${escapeHtml(b.transport || '—')}</b></div>
            <div><span class="lbl">Station :</span> <b>${escapeHtml(b.delivery || '—')}</b></div>
            <div><span class="lbl">E-Way Bill No. :</span> <b>${escapeHtml(b.ewayNo || '—')}</b></div>
          </td>
        </tr>
      </table>

      <table class="bill-box bill-parties">
        <tr>
          <td class="w-half">
            <div class="party-label">Billed to :</div>
            <div class="party-name">${escapeHtml(b.partyName || 'Customer Name')}</div>
            <div class="party-line">${escapeHtml(b.partyAddress || '')}</div>
            <div class="party-line">${partyStateLine}</div>
            <div class="party-line"><span class="lbl">GSTIN :</span> <b>${escapeHtml(b.partyGST || '—')}</b></div>
          </td>
          <td>
            <div class="party-label">Shipped to :</div>
            <div class="party-name">${escapeHtml(b.shipName || b.partyName || 'Customer Name')}</div>
            <div class="party-line">${escapeHtml(b.shipAddress !== undefined ? b.shipAddress : (b.partyAddress || ''))}</div>
            <div class="party-line">${shipStateLine}</div>
            <div class="party-line"><span class="lbl">GSTIN :</span> <b>${escapeHtml(b.shipGST !== undefined ? (b.shipGST || '—') : (b.partyGST || '—'))}</b></div>
          </td>
        </tr>
      </table>

      <table class="bill-items">
        <thead>
          <tr>
            <th class="c col-num">#</th>
            <th class="l col-desc">Description of Goods</th>
            <th class="c col-hsn">HSN</th>
            <th class="r col-qty">Qty.</th>
            <th class="c col-unit">Unit</th>
            <th class="r col-rate">Price</th>
            <th class="r col-amt">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="7" class="c muted-cell">No items added</td></tr>'}
          <tr class="subtotal-line"><td colspan="6" class="r">Subtotal</td><td class="r strong">${fmtMoney(totals.subtotal)}</td></tr>
          ${Number(totals.discount) > 0 ? `<tr class="tax-line"><td colspan="6" class="r">Less : Discount</td><td class="r strong">- ${fmtMoney(totals.discount)}</td></tr>` : ''}
          <tr class="taxable-line"><td colspan="6" class="r">Taxable Value</td><td class="r strong">${fmtMoney(totals.taxable)}</td></tr>
          ${taxRows}
          <tr class="grand-row">
            <td colspan="3" class="c">Grand Total</td>
            <td class="r">${fmtQty(totals.totalQty)}</td>
            <td class="c">Pcs.</td>
            <td class="r">₹</td>
            <td class="r">${fmtMoney(totals.grand)}</td>
          </tr>
        </tbody>
      </table>

      <table class="bill-box bill-taxsum">
        <thead>
          <tr>
            <th class="c" style="width:23%;">Tax Rate</th>
            <th class="r" style="width:18%;">Taxable Amt.</th>
            <th class="r" style="width:14%;">CGST</th>
            <th class="r" style="width:14%;">SGST</th>
            <th class="r" style="width:14%;">IGST</th>
            <th class="r" style="width:17%;">Total Tax</th>
          </tr>
        </thead>
        <tbody>${summaryRow}</tbody>
      </table>

      <div class="bill-words"><b>In Words :</b> ${escapeHtml(amountInWords(totals.grand))}</div>
      ${b.notes ? `<div class="bill-notes"><b>Note :</b> ${escapeHtml(b.notes)}</div>` : ''}

      <table class="bill-footer">
        <tr>
          <td class="foot-left">
            <div><span class="lbl">Bank :</span> <b>${escapeHtml(b.bankName || '')}</b> &nbsp; <span class="lbl">IFSC :</span> <b>${escapeHtml(b.ifsc || '')}</b></div>
            <div><span class="lbl">A/c No. :</span> <b>${escapeHtml(b.acNo || '')}</b> &nbsp; <span class="lbl">Branch :</span> <b>${escapeHtml(b.branch || '')}</b></div>
            <div class="terms-title">Terms &amp; Conditions :</div>
            ${terms.map((t, i) => `<div class="term-line">${i + 1}. ${escapeHtml(t)}</div>`).join('')}
          </td>
          <td class="foot-right">
            <div class="sig-label">Receiver's Signature :</div>
            <div class="sig-space"></div>
            <div class="for-line">for <b>${escapeHtml(shopName)}</b></div>
            <div class="sig-space-sm"></div>
            <div class="auth-line">Authorised Signatory</div>
          </td>
        </tr>
      </table>
    </div>
  </div>`;
}
