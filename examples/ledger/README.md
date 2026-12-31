# Ledger

Ledger is an offline sterling cashbook for tracking project income and expenses. It uses [Capillary UI](../../docs/ui.md) alongside the native window toolbar, menu and settings. All assets are included in the checkout.

```sh
./capillary run examples/ledger
```

![Ledger in dark mode with the account tree, cash flow summary and sample transactions](../../docs/images/ledger.png)

Start with **Sample studio** to explore three months of fictional transactions. Switch to **My ledger** in the book selector for an empty book. The two books save separately, and reopening the app starts in Sample studio.

- Use **New entry** or Command/Ctrl+N. Choose Expense or Income and enter a positive amount in pounds, such as `24.95`.
- Choose a month, account or category and use the native search field to narrow the list. The totals and running cash flow include only matching entries. At narrow widths Ledger gives the table more room by hiding secondary columns and the chart.
- Switch between **Running total** and **Daily net** to compare the balance and each day's change. The chart gives equal space to dates with matching entries. Point at a date or focus the chart and use the arrow keys to read its exact value.
- Click a column heading or focus it and press Enter to sort. Repeat to reverse the order. Use the arrow keys to select a cell and F2 to edit its value. Editing an amount this way preserves its sign.
- Click an entry or press Enter on the grid to edit the full transaction, including its type. Escape cancels a draft. Delete asks for confirmation.
- Open **Arrange categories** to change the sidebar order for this session. Drag a row, use its move buttons or press Alt+Up or Alt+Down with a button focused.
- Use **Export CSV** or Command/Ctrl+E to save the current results in grid order. Expenses have negative amounts. Spreadsheet formula prefixes in descriptions are escaped.
- Open **Commands** with Command/Ctrl+K to switch books, reset filters or resize the sidebar. Change the colour scheme in native Settings.

## Explore large books

Choose **Explore large books** in the sidebar or Commands. The explorer opens a read-only sample with 10,000 entries. Choose **Sample · 1 million** or **Sample · 10 million** to generate a larger book locally. Switching sources or closing the explorer discards the current table. The two saved books stay separate.

Search descriptions, filter by status and income or expenses, and select a column heading to sort the entire result. The net and average include every matching amount, including pending and reversed entries unless filtered out. Use **Previous**, **Next** or type a page number and press Enter. Only one page of up to 100 transactions crosses the bridge at a time.

**Import CSV** accepts Ledger exports and other UTF-8 comma-separated files up to 256 KiB, 7,500 transactions and 32 columns. For example, save these lines as a CSV file and open it in the explorer.

```csv
Date,Description,Amount (GBP),Status
2026-01-02,"Café, lunch",-3.40,pending
2026-01-03,Client payment,100.00,completed
```

- Include **Description** (or **Memo**) and **Amount** (or **Amount (GBP)**). Use nonzero signed amounts up to £9,999,999.99 with at most two decimal places and no currency symbols or thousands separators. Descriptions can contain up to 512 UTF-8 bytes.
- **Date** is optional and uses YYYY-MM-DD. **Status** accepts completed, pending or reversed and defaults to completed. Headers are case-insensitive and other columns are ignored.
- The native picker reads only the file you choose. If validation fails, fix the reported record and try again. Your previous explorer book remains available.

## Implementation

[Blood](src/main.blood) declares the window and its storage, open and save grants, validates decimal amounts as integer pence and keeps native search and appearance state across web reloads. Clearing a search in the renderer uses a Blood effect to reset the native field. [The renderer](web/main.js) filters the data and renders the table, chart and dialogs. [The book model](web/book.js) validates stored data and commits each change only after the write succeeds.

[The explorer](web/explorer.js) sends filters, sort order and a page range to the dataset engine. [Blood](src/transactions.blood) generates dictionary-encoded dates, descriptions and statuses alongside signed 64-bit pence. The 10-million-row sample uses about 200 MB for the four columns alone. Allow extra memory for filtering and sorting. Use ordinary `capillary dev` while editing Ledger because the in-memory table cannot be transferred in a live Blood snapshot.

The local store is unencrypted with a 512 KiB encoded limit per book. Keep your own backups. An exported report can be explored but cannot restore a saved book. Pick **Show all transactions** from Commands before exporting the entire book.

## Checks

```sh
./capillary test examples/ledger
./capillary smoke examples/ledger
./capillary smoke examples/ledger --minimum --appearance dark
node --test tests/ui.test.mjs examples/ledger/tests/import.test.mjs

# Opt in to both large samples
./capillary smoke examples/ledger --script examples/ledger/tests/scale.js --timeout 120
```

Smoke runs use isolated storage. The default script checks editing and CSV import. The scale script checks totals, filtering, global sorting and distant pages at both sizes. Its timings in milliseconds cover the UI event through the DOM update, excluding paint. The checked-in [component files](web/capillary-ui) match the SDK's [standalone library](../../ui), so the example and projects created from it require no setup step.
