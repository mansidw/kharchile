# iOS SMS Daily Expense Tracker (Scriptable + Shortcuts)

A **100% private, zero-backend** daily expense tracker for iPhone. Whenever a bank, credit card, UPI, or meal-card debit SMS arrives, Apple Shortcuts logs it locally to your iCloud Drive, your **Home Screen widget** updates with today's spend (automatically resetting to **₹0 at local midnight**), and tapping the widget opens a full **offline interactive dashboard**.

## Preview

|                             Home Screen Widget                              |                               Interactive Dashboard                               |                                    Shortcuts Automation                                     |
| :-------------------------------------------------------------------------: | :-------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------: |
| <img src="./screenshots/widget.png" alt="Home Screen Widget" width="240" /> | <img src="./screenshots/dashboard.png" alt="Interactive Dashboard" width="240" /> | <img src="./screenshots/shortcut-setup.png" alt="Apple Shortcuts Automation" width="240" /> |
|                Daily & monthly spend with midnight ₹0 reset                 |                   Tap widget for charts, top merchants & search                   |                         Appends debit SMS silently to iCloud Drive                          |

## Features

- **Automatic SMS Logging:** Parses debit and spend SMS alerts across common Indian bank, UPI, credit card, and wallet formats (`Rs.`, `INR`, `₹`, `debited by`, double-`on` card alerts, etc.).
- **Zero-Backend & Private:** All data stays in your personal **iCloud Drive → Scriptable** folder as `daily_expenses.json` and `daily_expenses.csv` (ready to open in Excel or Numbers anytime). No servers, no cloud logins, no tracking.
- **Midnight Auto-Reset Widget:** Shows today's total spend, transaction count, last merchant, and running monthly total—plus an in-place `↻` refresh button.
- **Interactive Tap-to-Open Dashboard:**
  - Switch between **Today**, **7 Days**, **Month**, and **All Time**
  - Interactive bar chart (tap any bar to inspect spend and transaction count)
  - Ranked **Top Merchants** breakdown with percentage share
  - Searchable transaction history with expandable raw SMS and delete support
  - **`+ Add`** modal for cash or untracked expenses
- **Smart Filtering:** Ignores OTPs, incoming credits, trailing `Avl Bal` / `Avl Limit` numbers, duplicate triggers, and (optionally) NEFT/IMPS/RTGS transfers.

---

## Prerequisites & Dependencies

There are **zero external JavaScript/npm dependencies**—everything runs on native iOS APIs.

- **iPhone** running iOS 17 or later
- **[Scriptable](https://apps.apple.com/app/scriptable/id1405459188)** (free on the App Store — **v1.8+** recommended for the in-widget `↻` button)
- **Apple Shortcuts** (pre-installed on iOS)
- **iCloud Drive** enabled for Scriptable

---

## Setup Guide (5 Minutes)

### Step 1: Enable iCloud Drive for Scriptable

1. Open iPhone **Settings → [Your Name] → iCloud → Drive → Apps Syncing to iCloud Drive**.
2. Confirm **Scriptable** is toggled **ON**.
3. Open the **Scriptable** app once so iOS creates the **iCloud Drive → Scriptable** folder.

> **Why this matters:** Shortcuts writes incoming texts to `iCloud Drive → Scriptable/sms_inbox.txt`. If iCloud Drive is off for Scriptable, the app falls back to local storage and won't see the file written by Shortcuts.

---

### Step 2: Import `DailyExpenseTracker.js` into Scriptable

Choose either method on your iPhone:

- **Option A (Fastest — Copy & Paste):**
  1. Open [`DailyExpenseTracker.js`](./DailyExpenseTracker.js) in this repo and tap **Copy raw file**.
  2. Open **Scriptable**, tap **`+`**, paste the code, and tap the title at the top to name it **`DailyExpenseTracker`**.
  3. Tap **Done**.

- **Option B (Via iCloud Drive):**
  1. Download `DailyExpenseTracker.js` and save it to **Files → iCloud Drive → Scriptable**.
  2. Open **Scriptable**—the script appears automatically once iCloud syncs.

Tap **Play (`▶`)** inside Scriptable once to confirm the dark interactive dashboard opens cleanly with `₹0`.

---

### Step 3: Set Up the Apple Shortcuts Automations

> Apple does not allow sharing Personal Automations via links, so you need to create two quick Message automations once. Both append to the same `sms_inbox.txt` file (avoiding Scriptable's Contacts-permission bug on Message triggers).

#### Automation 1: `Check debit` (Catches UPI & bank account debits)

1. Open Apple **Shortcuts** → **Automation** tab → **`+`** → **Message**.
2. Set the filter to **`Message contains debited`** and remove any empty **`Sender`** filter so it catches all banks.
   - _Tip (iOS 27+):_ If you see `Configure "Sender" to enable this automation`, swipe left on `Sender is Sender` to delete it (or change `Sender` to `Message` and type `debited`).
3. Turn **Run Immediately** ON (or **Confirm Before Run** OFF) and tap **Next → New Blank Automation**.
4. Add a **Text** action and enter these exact 5 lines (inserting `Current Date` and `Content` as blue variables from above the keyboard):
   ```text
   ===START===
   [Current Date]
   ===BODY===
   [Content]
   ===END===
   ```

   - Tap the **`Current Date`** pill → set **Date Format** to **ISO 8601**.
   - Tap the **`Message`** variable pill (if it says `Message` instead of `Content`) → select **`Content`**.
5. Add an **Append to Text File** action below **Text**:
   - Tap the **`Shortcuts`** folder pill → **Replace** → select **iCloud Drive → Scriptable** → **Open**.
   - Set **File Path** to `sms_inbox.txt`.
   - Expand (`›`) and make sure **Make New Line** is **ON**.
6. _(Optional — instant Home Screen redraw)_ Add Scriptable's **Refresh All Widgets** action below **Append to Text File** (note: this briefly opens Scriptable when your phone is unlocked; skip it if you prefer zero screen pop-ups and tapping `↻` on the widget).
7. Save the automation.

#### Automation 2: `Check spent` (Catches credit cards & meal cards)

Repeat the exact same steps as `Check debit`, changing only the trigger keyword to **`Message contains spent`** and still pointing **Append to Text File** to the exact same **`sms_inbox.txt`**.

> **Important:** Do **not** add `spent` as a second filter inside `Check debit`—Shortcuts treats multiple filters in one trigger as **AND** (requiring both words in the same SMS). Always use separate automations for separate keywords.

---

### Step 4: Add the Widget to Your Home Screen

1. Touch and hold an empty spot on your Home Screen → **Edit** (or **`+`**) → **Add Widget**.
2. Search for **Scriptable** and add a **Small** (or **Medium**) widget.
3. Long-press the newly added widget → **Edit Widget**:
   - **Script:** `DailyExpenseTracker`
   - **When Interacting:** **`Run Script`** _(Required so tapping the widget opens the interactive dashboard instead of the Scriptable app library.)_

---

### Step 5: Test Without Spending Money

1. Have a friend text you a dummy message such as:
   ```text
   INR 250.00 spent using Bank Card XX1234 on 22-Dec-26 on SWIGGY. Avl Limit: INR 50,000.00
   ```
2. Tap **`↻`** on the top-right of your Home Screen widget.
   - The widget updates to **`₹250`** (`1 txn · Last: ₹250 (SWIGGY)`).
3. Tap the body of the widget to open the full **Expenses** dashboard, tap the `SWIGGY` row, and tap **Delete entry** (twice) to clear your test spend back to `₹0`.

---

## Customization

Edit the `CONFIG` block at the top of `DailyExpenseTracker.js`:

```javascript
const CONFIG = {
  currencySymbol: "₹",
  locale: "en-IN",
  ignoreBankTransfers: true, // Set to false to include NEFT/IMPS/RTGS transfers
  refreshIntervalMins: 15,
};
```

- **Other bank wording (e.g., HDFC `Sent Rs.`):** Create one more Message automation with a specific phrase like `Sent Rs.` (avoid a bare `sent`, which would fire on regular texts) pointing to the same `sms_inbox.txt`.

---

## Data Storage & Export

All files live inside **Files → iCloud Drive → Scriptable**:

| File                  | Purpose                                                                                        |
| :-------------------- | :--------------------------------------------------------------------------------------------- |
| `sms_inbox.txt`       | Temporary queue written by Shortcuts; automatically cleared after Scriptable imports it        |
| `daily_expenses.json` | Structured store powering the widget and dashboard                                             |
| `daily_expenses.csv`  | Spreadsheet-ready log (`Date,Time,Amount,Merchant,RawSMS`) for Excel / Numbers / Google Sheets |

---

## Known iOS Quirks & Troubleshooting

- **Widget doesn't update immediately after an SMS:** Shortcuts writes to `sms_inbox.txt` immediately, while iOS refreshes Home Screen widgets every ~15–30 minutes to save battery. Tap **`↻`** on the widget for an instant silent reload, or add Scriptable's **Refresh All Widgets** action at the end of your Shortcuts automations.
- **Apple's `"Running Check debit"` notification banner:** Apple intentionally omits the _Notify When Run_ toggle for Message automations. You can optionally suppress Shortcuts notifications via **Settings → Screen Time → See All App & Website Activity → Notifications → Shortcuts** (note: iOS resets this after a reboot).
- **Dashboard opens Scriptable library instead of the chart:** Long-press the widget → **Edit Widget** → change **When Interacting** from _Open App_ to **`Run Script`**.

---

## License

MIT License — free to use, modify, and share.
