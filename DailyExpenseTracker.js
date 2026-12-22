// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: orange; icon-glyph: calculator;

/**
 * Daily Expense Tracker (iOS Scriptable + Apple Shortcuts)
 * 100% local, zero-backend SMS expense logger, Home Screen widget, and interactive dashboard.
 *
 * Dependencies: None (uses native iOS Scriptable APIs only).
 */

const CONFIG = {
  currencySymbol: "₹",
  locale: "en-IN",
  // Set to false if you want NEFT / IMPS / RTGS bank transfers counted as daily spends
  ignoreBankTransfers: true,
  // Minimum minutes between iOS background widget refreshes
  refreshIntervalMins: 15,
};

// Storage: uses iCloud Drive (Scriptable folder) with local fallback
let fm;
let usingICloud = true;
try {
  fm = FileManager.iCloud();
} catch (e) {
  fm = FileManager.local();
  usingICloud = false;
}

const dir = fm.documentsDirectory();
const inboxPath = fm.joinPath(dir, "sms_inbox.txt");
const jsonPath = fm.joinPath(dir, "daily_expenses.json");
const csvPath = fm.joinPath(dir, "daily_expenses.csv");

function getDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatCurrency(amount) {
  const hasDecimals = Math.round(amount * 100) % 100 !== 0;
  return (
    CONFIG.currencySymbol +
    Number(amount || 0).toLocaleString(CONFIG.locale, {
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

function parseDebitSMS(rawText) {
  const text = rawText.replace(/\s+/g, " ").trim();
  if (!text) return null;

  // Ignore OTPs and incoming credits
  if (
    /\b(otp|one time password|credited to your)\b/i.test(text) ||
    /\breceived\s+(?:rs\.?|inr|₹)/i.test(text)
  ) {
    return null;
  }

  // Optionally ignore bank transfers (NEFT / IMPS / RTGS)
  if (CONFIG.ignoreBankTransfers && /\b(neft|imps|rtgs)\b/i.test(text)) {
    return null;
  }

  // Require a debit/spend verb
  if (
    !/\b(debited|spent|paid|sent|deducted|withdrawn|purchase)\b/i.test(text)
  ) {
    return null;
  }

  // Strip balance, credit limit, and fraud/helpline footers before parsing
  const cleanText = text
    .split(
      /\b(?:avl\.?\s*bal|avail\.?\s*bal|available\s+bal|clear\s+balance|avl\.?\s*limit|avail\.?\s*limit|available\s+limit|balance|bal\s*[:\-]|if\s+not\s+you|not\s+you|if\s+you\s+have\s+not\s+authorized|to\s+report\s+a\s+fraud)\b/i,
    )[0]
    .trim();

  // 1. Currency-prefixed amounts (INR 430.00, Rs. 20.00, Rs. 464.00, ₹99)
  let match = cleanText.match(/(?:rs\.?|inr|₹)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);

  // 2. Fallback for messages without Rs./INR (e.g. "debited by 150.0")
  if (!match) {
    match = cleanText.match(
      /\b(?:debited|spent|paid|sent|deducted)\s+(?:by|for|of)?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i,
    );
  }
  if (!match) return null;

  const amount = parseFloat(match[1].replace(/,/g, ""));
  if (isNaN(amount) || amount <= 0) return null;

  // Extract merchant/payee across common bank & card SMS formats
  let rawMerchant = "";

  // Pattern A: NEFT/IMPS/RTGS slash format (e.g. "for NET/NEFT/PAYEE NAME/...")
  const neftMatch = cleanText.match(
    /\bfor\s+(?:net\/)?(?:neft|imps|rtgs)\/([^\/.]+)/i,
  );

  // Pattern B: Double-"on" card format (e.g. "on 22-Dec-26 on AMAZON PAY IN.")
  const onDateOnMatch = cleanText.match(
    /\bon\s+\d{1,2}[-\/][a-z0-9]{2,3}[-\/]\d{2,4}(?:\s+[\d:]+)?\s+on\s+([a-z0-9@._&\-\s]{2,40})/i,
  );

  // Pattern C: Standard "to" / "at" / "to VPA" / "towards" (UPI, wallets, meal cards)
  const stdMatch = cleanText.match(
    /\b(?:to\s+vpa|trf\s+to|to|at|towards)\s+([a-z0-9@._&\-\s]{2,40})/i,
  );

  if (neftMatch) {
    rawMerchant = neftMatch[1];
  } else if (onDateOnMatch) {
    rawMerchant = onDateOnMatch[1];
  } else if (stdMatch) {
    rawMerchant = stdMatch[1];
  }

  let merchant = rawMerchant
    .split(/\b(?:on|ref|rrn|via|upi|date|from|using)\b/i)[0]
    .replace(/[^a-z0-9@._&\-\s]/gi, "")
    .replace(/^[\s.\-_]+|[\s.\-_]+$/g, "")
    .trim();

  if (!merchant) merchant = "Expense";

  return { amount, merchant };
}

async function readFileSafe(path) {
  if (!fm.fileExists(path)) return "";
  if (usingICloud && fm.isFileStoredIniCloud(path)) {
    await fm.downloadFileFromiCloud(path);
  }
  return fm.readString(path) || "";
}

async function loadExpenses() {
  const raw = await readFileSafe(jsonPath);
  if (!raw.trim()) return [];
  try {
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

function saveAllExpenses(list) {
  const cleanList = list.map((item) => ({
    date: item.date,
    time: item.time,
    amount: item.amount,
    merchant: item.merchant,
    raw: item.raw || "",
  }));

  fm.writeString(jsonPath, JSON.stringify(cleanList, null, 2));

  const header = "Date,Time,Amount,Merchant,RawSMS\n";
  const rows = cleanList
    .map((entry) => {
      const safeMerchant = `"${String(entry.merchant).replace(/"/g, '""')}"`;
      const safeSMS = `"${String(entry.raw).replace(/"/g, '""')}"`;
      return `${entry.date},${entry.time},${entry.amount},${safeMerchant},${safeSMS}\n`;
    })
    .join("");
  fm.writeString(csvPath, header + rows);
}

async function processInbox(expenses) {
  const inboxText = await readFileSafe(inboxPath);
  if (!inboxText.trim()) return expenses;

  const blocks = inboxText.includes("===START===")
    ? inboxText.split("===START===").slice(1)
    : [inboxText];
  const newEntries = [];

  for (const block of blocks) {
    const endIdx = block.indexOf("===END===");
    const content = endIdx !== -1 ? block.slice(0, endIdx) : block;
    const parts = content.split("===BODY===");

    const rawDate = (parts[0] || "").trim();
    const rawSMS = (
      parts.length > 1 ? parts.slice(1).join("===BODY===") : content
    ).trim();

    const parsed = parseDebitSMS(rawSMS);
    if (!parsed) continue;

    let d = new Date(rawDate);
    if (isNaN(d.getTime())) d = new Date();

    const dateKey = getDateKey(d);
    const normalizedRaw = rawSMS.replace(/\s+/g, " ");

    // Skip exact duplicates (protects against overlapping Shortcuts triggers)
    const alreadyLogged = [...expenses, ...newEntries].some(
      (item) =>
        item.date === dateKey &&
        item.amount === parsed.amount &&
        item.raw === normalizedRaw,
    );
    if (alreadyLogged) continue;

    newEntries.push({
      date: dateKey,
      time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      amount: parsed.amount,
      merchant: parsed.merchant,
      raw: normalizedRaw,
    });
  }

  if (newEntries.length > 0) {
    expenses.push(...newEntries);
    saveAllExpenses(expenses);
  }

  fm.writeString(inboxPath, "");
  return expenses;
}

function parseQueryParams(url) {
  const qIdx = url.indexOf("?");
  if (qIdx === -1) return {};
  const params = {};
  const pairs = url.slice(qIdx + 1).split("&");
  for (const pair of pairs) {
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    const k = decodeURIComponent(eqIdx === -1 ? pair : pair.slice(0, eqIdx));
    const v = decodeURIComponent(eqIdx === -1 ? "" : pair.slice(eqIdx + 1));
    params[k] = v;
  }
  return params;
}

function buildDashboardHTML(uiExpenses, todayKey) {
  const safeJSON = JSON.stringify(uiExpenses)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const safeCurrency = JSON.stringify(CONFIG.currencySymbol);
  const safeLocale = JSON.stringify(CONFIG.locale);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>
  :root {
    --bg: #0d1117;
    --card: #161b24;
    --card-alt: #1d2432;
    --border: #263042;
    --text: #f3f4f6;
    --muted: #8e97a8;
    --accent: #f5a524;
    --green: #30d158;
    --red: #ff5c5c;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    margin: 0;
    padding: max(116px, calc(env(safe-area-inset-top) + 58px)) 16px calc(env(safe-area-inset-bottom, 20px) + 32px) 16px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  }
  .top-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16px;
  }
  .title-wrap h1 {
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.3px;
  }
  .title-wrap p {
    margin: 2px 0 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .add-btn {
    background: var(--accent);
    color: #0b1220;
    border: none;
    border-radius: 10px;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 700;
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    background: var(--card);
    padding: 4px;
    border-radius: 12px;
    border: 1px solid var(--border);
    margin-bottom: 16px;
  }
  .tab {
    background: transparent;
    border: none;
    color: var(--muted);
    padding: 8px 4px;
    border-radius: 9px;
    font-size: 12px;
    font-weight: 600;
  }
  .tab.active {
    background: var(--card-alt);
    color: var(--text);
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
    margin-bottom: 16px;
  }
  .kpi {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 13px 14px;
  }
  .kpi-label {
    font-size: 11px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin-bottom: 6px;
  }
  .kpi-val {
    font-size: 21px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kpi-val.accent { color: var(--accent); }
  .kpi-val.green { color: var(--green); }
  .kpi-sub {
    font-size: 11px;
    color: var(--muted);
    margin-top: 3px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 14px;
    margin-bottom: 16px;
  }
  .card-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 12px;
  }
  .card-title {
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: var(--muted);
  }
  .chart-readout {
    font-size: 12px;
    color: var(--accent);
    font-weight: 600;
  }
  .chart-bars {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    height: 140px;
    padding-top: 12px;
  }
  .bar-col {
    flex: 1;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    cursor: pointer;
  }
  .bar-track {
    width: 100%;
    flex: 1;
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }
  .bar-fill {
    width: 78%;
    max-width: 28px;
    min-height: 4px;
    border-radius: 6px 6px 2px 2px;
    background: #2f3b52;
    transition: background 0.15s, height 0.2s;
  }
  .bar-col.has-spend .bar-fill { background: #c4841d; }
  .bar-col.selected .bar-fill { background: var(--accent); box-shadow: 0 0 10px rgba(245,165,36,0.4); }
  .bar-lbl {
    margin-top: 6px;
    font-size: 10px;
    color: var(--muted);
    white-space: nowrap;
  }
  .bar-col.selected .bar-lbl { color: var(--text); font-weight: 700; }
  .merch-row { margin-bottom: 11px; }
  .merch-row:last-child { margin-bottom: 0; }
  .merch-top {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    margin-bottom: 5px;
  }
  .merch-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 62%;
  }
  .merch-amt { font-weight: 600; color: var(--text); }
  .merch-meta { font-size: 11px; color: var(--muted); font-weight: 400; margin-left: 4px; }
  .prog-bg {
    height: 6px;
    background: var(--card-alt);
    border-radius: 4px;
    overflow: hidden;
  }
  .prog-fill {
    height: 100%;
    background: var(--accent);
    border-radius: 4px;
  }
  .search-box {
    width: 100%;
    background: var(--card-alt);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 9px 12px;
    color: var(--text);
    font-size: 14px;
    margin-bottom: 12px;
    outline: none;
  }
  .txn-item {
    border-bottom: 1px solid var(--border);
    padding: 11px 0;
  }
  .txn-item:last-child { border-bottom: none; padding-bottom: 2px; }
  .txn-main {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }
  .txn-left { min-width: 0; }
  .txn-merch {
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .txn-date { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .txn-amt { font-size: 15px; font-weight: 700; color: var(--accent); white-space: nowrap; }
  .txn-detail {
    display: none;
    margin-top: 9px;
    padding: 9px 10px;
    background: var(--card-alt);
    border-radius: 10px;
    font-size: 12px;
    color: var(--muted);
    line-height: 1.45;
  }
  .txn-item.open .txn-detail { display: block; }
  .del-btn {
    margin-top: 8px;
    background: rgba(255, 92, 92, 0.14);
    color: var(--red);
    border: 1px solid rgba(255, 92, 92, 0.35);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 12px;
    font-weight: 600;
  }
  .empty {
    text-align: center;
    color: var(--muted);
    font-size: 13px;
    padding: 18px 0;
  }
  .modal-bg {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.7);
    z-index: 50;
    align-items: center;
    justify-content: center;
    padding: 18px;
  }
  .modal-bg.show { display: flex; }
  .modal {
    width: 100%;
    max-width: 360px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 18px;
  }
  .modal h2 { margin: 0 0 14px 0; font-size: 17px; }
  .field-lbl { display: block; font-size: 11px; color: var(--muted); margin: 10px 0 4px 0; text-transform: uppercase; }
  .field-in {
    width: 100%;
    background: var(--card-alt);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    color: var(--text);
    font-size: 15px;
    outline: none;
  }
  .modal-actions {
    display: flex;
    gap: 10px;
    margin-top: 16px;
  }
  .btn-sec {
    flex: 1;
    background: var(--card-alt);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
    font-size: 14px;
    font-weight: 600;
  }
  .btn-pri {
    flex: 1;
    background: var(--accent);
    color: #0b1220;
    border: none;
    border-radius: 10px;
    padding: 10px;
    font-size: 14px;
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="top-bar">
    <div class="title-wrap">
      <h1>Expenses</h1>
      <p id="subtitle"></p>
    </div>
    <button class="add-btn" onclick="openModal()">+ Add</button>
  </div>

  <div class="tabs">
    <button class="tab" data-range="today" onclick="setRange('today')">Today</button>
    <button class="tab active" data-range="week" onclick="setRange('week')">7 Days</button>
    <button class="tab" data-range="month" onclick="setRange('month')">Month</button>
    <button class="tab" data-range="all" onclick="setRange('all')">All</button>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Total Spent</div>
      <div class="kpi-val accent" id="kpiTotal"></div>
      <div class="kpi-sub" id="kpiTxns">0 transactions</div>
    </div>
    <div class="kpi">
      <div class="kpi-label" id="kpiAvgLabel">Daily Avg</div>
      <div class="kpi-val" id="kpiAvg"></div>
      <div class="kpi-sub" id="kpiAvgSub">Across period</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Top Spend</div>
      <div class="kpi-val" id="kpiMax"></div>
      <div class="kpi-sub" id="kpiMaxMerch">-</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Today</div>
      <div class="kpi-val green" id="kpiToday"></div>
      <div class="kpi-sub" id="kpiTodaySub">0 txns today</div>
    </div>
  </div>

  <div class="card">
    <div class="card-head">
      <div class="card-title" id="chartTitle">Last 7 Days</div>
      <div class="chart-readout" id="chartReadout">Tap a bar</div>
    </div>
    <div class="chart-bars" id="chartBars"></div>
  </div>

  <div class="card">
    <div class="card-head">
      <div class="card-title">Top Merchants</div>
      <div class="chart-readout" id="merchCount"></div>
    </div>
    <div id="merchantList"></div>
  </div>

  <div class="card">
    <div class="card-head">
      <div class="card-title">Transactions</div>
      <div class="chart-readout" id="listCount"></div>
    </div>
    <input class="search-box" id="searchInput" type="search" placeholder="Search merchant, amount, or SMS..." oninput="renderList()">
    <div id="txnList"></div>
  </div>

  <div class="modal-bg" id="addModal">
    <div class="modal">
      <h2>Add Manual Expense</h2>
      <label class="field-lbl" id="amtLbl">Amount</label>
      <input class="field-in" id="addAmt" type="number" inputmode="decimal" placeholder="e.g. 150">
      <label class="field-lbl">Merchant / Note</label>
      <input class="field-in" id="addMerch" type="text" placeholder="e.g. Coffee, Auto">
      <label class="field-lbl">Date</label>
      <input class="field-in" id="addDate" type="date">
      <div class="modal-actions">
        <button class="btn-sec" onclick="closeModal()">Cancel</button>
        <button class="btn-pri" onclick="submitManual()">Save</button>
      </div>
    </div>
  </div>

<script>
  var EXPENSES = ${safeJSON};
  var TODAY_KEY = "${todayKey}";
  var CURRENCY = ${safeCurrency};
  var LOCALE = ${safeLocale};
  var currentRange = "week";
  var selectedBucketKey = null;
  var confirmDeleteUid = null;
  var nextUid = EXPENSES.length + 1000;

  document.getElementById("amtLbl").textContent = "Amount (" + CURRENCY + ")";

  function fmtMoney(n) {
    var hasDec = Math.round(n * 100) % 100 !== 0;
    return CURRENCY + Number(n || 0).toLocaleString(LOCALE, {
      minimumFractionDigits: hasDec ? 2 : 0,
      maximumFractionDigits: 2
    });
  }

  function parseDateKey(str) {
    var p = (str || TODAY_KEY).split("-");
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function toDateKey(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function shortDate(str) {
    var d = parseDateKey(str);
    return d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getFilteredExpenses() {
    var todayD = parseDateKey(TODAY_KEY);
    var monthPrefix = TODAY_KEY.slice(0, 7);
    var sevenDaysAgo = new Date(todayD.getFullYear(), todayD.getMonth(), todayD.getDate() - 6);
    var sevenKey = toDateKey(sevenDaysAgo);

    return EXPENSES.filter(function(item) {
      if (currentRange === "today") return item.date === TODAY_KEY;
      if (currentRange === "week") return item.date >= sevenKey && item.date <= TODAY_KEY;
      if (currentRange === "month") return item.date && item.date.slice(0, 7) === monthPrefix;
      return true;
    });
  }

  function setRange(r) {
    currentRange = r;
    selectedBucketKey = null;
    confirmDeleteUid = null;
    var btns = document.querySelectorAll(".tab");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("active", btns[i].getAttribute("data-range") === r);
    }
    renderAll();
  }

  function renderKPIs(items) {
    var total = 0;
    var maxItem = null;
    for (var i = 0; i < items.length; i++) {
      total += items[i].amount;
      if (!maxItem || items[i].amount > maxItem.amount) maxItem = items[i];
    }

    var todayItems = EXPENSES.filter(function(e) { return e.date === TODAY_KEY; });
    var todayTotal = todayItems.reduce(function(s, e) { return s + e.amount; }, 0);

    document.getElementById("subtitle").textContent =
      "Synced from iCloud · " + EXPENSES.length + " total logged";

    document.getElementById("kpiTotal").textContent = fmtMoney(total);
    document.getElementById("kpiTxns").textContent =
      items.length + (items.length === 1 ? " transaction" : " transactions");

    var todayD = parseDateKey(TODAY_KEY);
    if (currentRange === "today") {
      document.getElementById("kpiAvgLabel").textContent = "Avg / Txn";
      var avgTxn = items.length ? total / items.length : 0;
      document.getElementById("kpiAvg").textContent = fmtMoney(avgTxn);
      document.getElementById("kpiAvgSub").textContent = "Per spend today";
    } else if (currentRange === "week") {
      document.getElementById("kpiAvgLabel").textContent = "Daily Avg";
      document.getElementById("kpiAvg").textContent = fmtMoney(total / 7);
      document.getElementById("kpiAvgSub").textContent = "Across last 7 days";
    } else if (currentRange === "month") {
      var daysElapsed = Math.max(1, todayD.getDate());
      document.getElementById("kpiAvgLabel").textContent = "Daily Avg";
      document.getElementById("kpiAvg").textContent = fmtMoney(total / daysElapsed);
      document.getElementById("kpiAvgSub").textContent = "Over " + daysElapsed + " days";
    } else {
      var uniqueDays = {};
      for (var j = 0; j < items.length; j++) uniqueDays[items[j].date] = true;
      var dayCount = Math.max(1, Object.keys(uniqueDays).length);
      document.getElementById("kpiAvgLabel").textContent = "Active Day Avg";
      document.getElementById("kpiAvg").textContent = fmtMoney(total / dayCount);
      document.getElementById("kpiAvgSub").textContent = "Across " + dayCount + " spend days";
    }

    document.getElementById("kpiMax").textContent = maxItem ? fmtMoney(maxItem.amount) : fmtMoney(0);
    document.getElementById("kpiMaxMerch").textContent = maxItem ? maxItem.merchant : "No spends";

    var todayEl = document.getElementById("kpiToday");
    todayEl.textContent = fmtMoney(todayTotal);
    todayEl.className = "kpi-val " + (todayTotal === 0 ? "green" : "accent");
    document.getElementById("kpiTodaySub").textContent =
      todayItems.length + (todayItems.length === 1 ? " txn today" : " txns today");
  }

  function buildChartBuckets() {
    var todayD = parseDateKey(TODAY_KEY);
    var buckets = [];
    var map = {};

    if (currentRange === "today" || currentRange === "week") {
      document.getElementById("chartTitle").textContent = "Last 7 Days";
      for (var i = 6; i >= 0; i--) {
        var d = new Date(todayD.getFullYear(), todayD.getMonth(), todayD.getDate() - i);
        var key = toDateKey(d);
        var lbl = d.toLocaleDateString(LOCALE, { weekday: "short" }).slice(0, 2);
        var full = d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
        var b = { key: key, label: lbl, fullLabel: full, total: 0, count: 0 };
        buckets.push(b);
        map[key] = b;
      }
      for (var j = 0; j < EXPENSES.length; j++) {
        if (map[EXPENSES[j].date]) {
          map[EXPENSES[j].date].total += EXPENSES[j].amount;
          map[EXPENSES[j].date].count += 1;
        }
      }
    } else if (currentRange === "month") {
      document.getElementById("chartTitle").textContent = "Last 10 Days";
      for (var k = 9; k >= 0; k--) {
        var dm = new Date(todayD.getFullYear(), todayD.getMonth(), todayD.getDate() - k);
        var km = toDateKey(dm);
        var b2 = {
          key: km,
          label: String(dm.getDate()),
          fullLabel: dm.toLocaleDateString(LOCALE, { day: "numeric", month: "short" }),
          total: 0,
          count: 0
        };
        buckets.push(b2);
        map[km] = b2;
      }
      for (var m = 0; m < EXPENSES.length; m++) {
        if (map[EXPENSES[m].date]) {
          map[EXPENSES[m].date].total += EXPENSES[m].amount;
          map[EXPENSES[m].date].count += 1;
        }
      }
    } else {
      document.getElementById("chartTitle").textContent = "Last 6 Months";
      for (var n = 5; n >= 0; n--) {
        var dmo = new Date(todayD.getFullYear(), todayD.getMonth() - n, 1);
        var mk = dmo.getFullYear() + "-" + String(dmo.getMonth() + 1).padStart(2, "0");
        var b3 = {
          key: mk,
          label: dmo.toLocaleDateString(LOCALE, { month: "short" }),
          fullLabel: dmo.toLocaleDateString(LOCALE, { month: "short", year: "2-digit" }),
          total: 0,
          count: 0
        };
        buckets.push(b3);
        map[mk] = b3;
      }
      for (var p = 0; p < EXPENSES.length; p++) {
        var pref = (EXPENSES[p].date || "").slice(0, 7);
        if (map[pref]) {
          map[pref].total += EXPENSES[p].amount;
          map[pref].count += 1;
        }
      }
    }
    return buckets;
  }

  function renderChart() {
    var buckets = buildChartBuckets();
    var maxVal = 0;
    for (var i = 0; i < buckets.length; i++) {
      if (buckets[i].total > maxVal) maxVal = buckets[i].total;
    }

    if (!selectedBucketKey && buckets.length > 0) {
      selectedBucketKey = buckets[buckets.length - 1].key;
    }

    var html = "";
    var activeBucket = null;
    for (var j = 0; j < buckets.length; j++) {
      var b = buckets[j];
      var pct = maxVal > 0 ? Math.round((b.total / maxVal) * 100) : 0;
      if (b.total > 0 && pct < 6) pct = 6;
      var isSel = b.key === selectedBucketKey;
      if (isSel) activeBucket = b;
      var cls = "bar-col" + (b.total > 0 ? " has-spend" : "") + (isSel ? " selected" : "");
      html += '<div class="' + cls + '" data-key="' + b.key + '" onclick="selectBar(this.dataset.key)">'
        + '<div class="bar-track"><div class="bar-fill" style="height:' + (b.total > 0 ? pct : 3) + '%"></div></div>'
        + '<div class="bar-lbl">' + escHtml(b.label) + '</div>'
        + '</div>';
    }
    document.getElementById("chartBars").innerHTML = html;

    if (activeBucket) {
      document.getElementById("chartReadout").textContent =
        activeBucket.fullLabel + ": " + fmtMoney(activeBucket.total) + " (" + activeBucket.count + ")";
    } else {
      document.getElementById("chartReadout").textContent = "Tap a bar";
    }
  }

  function selectBar(key) {
    selectedBucketKey = key;
    renderChart();
  }

  function renderMerchants(items) {
    var totals = {};
    var counts = {};
    var grandTotal = 0;
    for (var i = 0; i < items.length; i++) {
      var m = (items[i].merchant || "Expense").trim();
      totals[m] = (totals[m] || 0) + items[i].amount;
      counts[m] = (counts[m] || 0) + 1;
      grandTotal += items[i].amount;
    }

    var sorted = Object.keys(totals).map(function(name) {
      return { name: name, total: totals[name], count: counts[name] };
    }).sort(function(a, b) { return b.total - a.total; });

    document.getElementById("merchCount").textContent =
      sorted.length ? sorted.length + " unique" : "";

    var box = document.getElementById("merchantList");
    if (sorted.length === 0) {
      box.innerHTML = '<div class="empty">No expenses in this period</div>';
      return;
    }

    var top = sorted.slice(0, 5);
    var html = "";
    for (var j = 0; j < top.length; j++) {
      var pct = grandTotal > 0 ? Math.round((top[j].total / grandTotal) * 100) : 0;
      html += '<div class="merch-row">'
        + '<div class="merch-top">'
        + '<span class="merch-name">' + escHtml(top[j].name) + '</span>'
        + '<span class="merch-amt">' + fmtMoney(top[j].total)
        + '<span class="merch-meta">(' + pct + '% · ' + top[j].count + 'x)</span></span>'
        + '</div>'
        + '<div class="prog-bg"><div class="prog-fill" style="width:' + pct + '%"></div></div>'
        + '</div>';
    }
    box.innerHTML = html;
  }

  function renderList() {
    var q = (document.getElementById("searchInput").value || "").trim().toLowerCase();
    var items = getFilteredExpenses().slice().reverse();

    if (q) {
      items = items.filter(function(e) {
        return (e.merchant || "").toLowerCase().indexOf(q) !== -1
          || (e.raw || "").toLowerCase().indexOf(q) !== -1
          || String(e.amount).indexOf(q) !== -1
          || (e.date || "").indexOf(q) !== -1;
      });
    }

    document.getElementById("listCount").textContent = items.length + " shown";
    var box = document.getElementById("txnList");
    if (items.length === 0) {
      box.innerHTML = '<div class="empty">No matching transactions</div>';
      return;
    }

    var html = "";
    for (var i = 0; i < items.length; i++) {
      var e = items[i];
      var isConfirm = confirmDeleteUid === e._uid;
      html += '<div class="txn-item" id="txn-' + e._uid + '">'
        + '<div class="txn-main" onclick="toggleTxn(' + e._uid + ')">'
        + '<div class="txn-left">'
        + '<div class="txn-merch">' + escHtml(e.merchant) + '</div>'
        + '<div class="txn-date">' + escHtml(shortDate(e.date)) + ' · ' + escHtml(e.time || "") + '</div>'
        + '</div>'
        + '<div class="txn-amt">' + fmtMoney(e.amount) + '</div>'
        + '</div>'
        + '<div class="txn-detail">'
        + '<div>' + escHtml(e.raw || "Manual entry") + '</div>'
        + '<button class="del-btn" onclick="deleteTxn(event,' + e._uid + ')">'
        + (isConfirm ? 'Tap again to confirm delete' : 'Delete entry')
        + '</button>'
        + '</div>'
        + '</div>';
    }
    box.innerHTML = html;
  }

  function toggleTxn(uid) {
    var el = document.getElementById("txn-" + uid);
    if (el) el.classList.toggle("open");
  }

  function deleteTxn(ev, uid) {
    ev.stopPropagation();
    if (confirmDeleteUid !== uid) {
      confirmDeleteUid = uid;
      renderList();
      var el = document.getElementById("txn-" + uid);
      if (el) el.classList.add("open");
      return;
    }
    confirmDeleteUid = null;
    EXPENSES = EXPENSES.filter(function(e) { return e._uid !== uid; });
    renderAll();
    window.location.href = "app://delete?uid=" + encodeURIComponent(String(uid));
  }

  function openModal() {
    document.getElementById("addAmt").value = "";
    document.getElementById("addMerch").value = "";
    document.getElementById("addDate").value = TODAY_KEY;
    document.getElementById("addModal").classList.add("show");
  }

  function closeModal() {
    document.getElementById("addModal").classList.remove("show");
  }

  function submitManual() {
    var amt = parseFloat(document.getElementById("addAmt").value);
    var merch = (document.getElementById("addMerch").value || "").trim() || "Manual Expense";
    var dt = document.getElementById("addDate").value || TODAY_KEY;
    if (isNaN(amt) || amt <= 0) return;

    var now = new Date();
    var timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    var uid = nextUid++;

    EXPENSES.push({
      _uid: uid,
      date: dt,
      time: timeStr,
      amount: amt,
      merchant: merch,
      raw: "Added manually in dashboard"
    });

    closeModal();
    renderAll();
    window.location.href = "app://add?uid=" + encodeURIComponent(String(uid))
      + "&amount=" + encodeURIComponent(String(amt))
      + "&merchant=" + encodeURIComponent(merch)
      + "&date=" + encodeURIComponent(dt)
      + "&time=" + encodeURIComponent(timeStr);
  }

  function renderAll() {
    var items = getFilteredExpenses();
    renderKPIs(items);
    renderChart();
    renderMerchants(items);
    renderList();
  }

  renderAll();
</script>
</body>
</html>`;
}

// ------------------------------------------------------
// 1. Load expenses & process any new SMS entries
// ------------------------------------------------------
let expenses = await loadExpenses();
expenses = await processInbox(expenses);

const todayKey = getDateKey();

if (config.runsInWidget) {
  // ------------------------------------------------------
  // 2A. WIDGET MODE (resets to ₹0 every new day)
  // ------------------------------------------------------
  const monthPrefix = todayKey.slice(0, 7);

  const todayItems = expenses.filter((item) => item.date === todayKey);
  const todayTotal = todayItems.reduce((sum, item) => sum + item.amount, 0);

  const monthTotal = expenses
    .filter((item) => item.date && item.date.startsWith(monthPrefix))
    .reduce((sum, item) => sum + item.amount, 0);

  const lastItem =
    todayItems.length > 0 ? todayItems[todayItems.length - 1] : null;

  const widget = new ListWidget();
  widget.backgroundColor = new Color("#14171f");
  widget.setPadding(14, 16, 14, 16);

  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    1,
    0,
  );
  const nextRefresh = new Date(
    now.getTime() + CONFIG.refreshIntervalMins * 60 * 1000,
  );
  widget.refreshAfterDate =
    nextMidnight < nextRefresh ? nextMidnight : nextRefresh;

  const dateLabel = now.toLocaleDateString(CONFIG.locale, {
    day: "numeric",
    month: "short",
  });
  const headerStack = widget.addStack();
  headerStack.centerAlignContent();

  const header = headerStack.addText(`TODAY · ${dateLabel.toUpperCase()}`);
  header.font = Font.semiboldSystemFont(10);
  header.textColor = new Color("#8e97a8");

  headerStack.addSpacer();
  if (typeof headerStack.addRefreshButton === "function") {
    headerStack.addRefreshButton("↻");
  }

  widget.addSpacer(6);

  const totalText = widget.addText(formatCurrency(todayTotal));
  totalText.font = Font.boldSystemFont(30);
  totalText.textColor =
    todayTotal === 0 ? new Color("#30d158") : new Color("#f5a524");
  totalText.minimumScaleFactor = 0.6;
  totalText.lineLimit = 1;

  widget.addSpacer(4);

  const subLine = lastItem
    ? `${todayItems.length} txn · Last: ${formatCurrency(lastItem.amount)} (${lastItem.merchant})`
    : "No spends yet today";
  const subText = widget.addText(subLine);
  subText.font = Font.mediumSystemFont(12);
  subText.textColor = new Color("#e5e7eb");
  subText.lineLimit = 2;

  widget.addSpacer();

  const footer = widget.addText(`This month: ${formatCurrency(monthTotal)}`);
  footer.font = Font.regularSystemFont(11);
  footer.textColor = new Color("#8e97a8");

  Script.setWidget(widget);
} else {
  // ------------------------------------------------------
  // 2B. INTERACTIVE DASHBOARD MODE (opens when widget is tapped)
  // ------------------------------------------------------
  const uiExpenses = expenses.map((item, idx) => ({
    _uid: idx + 1,
    date: item.date,
    time: item.time,
    amount: item.amount,
    merchant: item.merchant,
    raw: item.raw || "",
  }));

  const wv = new WebView();
  wv.shouldAllowRequest = (req) => {
    const url = req.url || "";
    if (url.startsWith("app://delete")) {
      const p = parseQueryParams(url);
      const uid = Number(p.uid);
      const idx = uiExpenses.findIndex((e) => e._uid === uid);
      if (idx !== -1) {
        uiExpenses.splice(idx, 1);
        saveAllExpenses(uiExpenses);
      }
      return false;
    }
    if (url.startsWith("app://add")) {
      const p = parseQueryParams(url);
      const amount = parseFloat(p.amount);
      if (!isNaN(amount) && amount > 0) {
        uiExpenses.push({
          _uid: Number(p.uid) || Date.now(),
          date: p.date || todayKey,
          time: p.time || "",
          amount: amount,
          merchant: p.merchant || "Manual Expense",
          raw: "Added manually in dashboard",
        });
        saveAllExpenses(uiExpenses);
      }
      return false;
    }
    return true;
  };

  await wv.loadHTML(buildDashboardHTML(uiExpenses, todayKey));
  await wv.present(true);
}

Script.complete();
