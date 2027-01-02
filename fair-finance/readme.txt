== Fair Finance ==
Contributors: marcinwosinek
Tags: finance, budgeting, events
Requires at least: 7.0
Tested up to: 7.2
Requires PHP: 8.0
Stable tag: 1.11.0
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Budgeting, financial entries, and reconciliation for fair event management.

== Description ==

Fair Finance provides budgeting, financial entries, and reconciliation features for event organizers using the Fair Event Plugins suite.

== Installation ==

1. Upload the plugin files to `/wp-content/plugins/fair-finance`.
2. Activate the plugin through the **Plugins** screen in WordPress.

== Changelog ==

## 1.11.0

### Minor Changes

- 231bf22: Archive completed budgets in Fair Finance. An archived budget keeps its entries and statistics, receives no new entries, and its balance cannot change until it is reactivated. When archiving, keep the outstanding balance or transfer it to another active budget. Events, connected sites and fees keep a budget that is archived, but only active budgets can be newly chosen.
- 70524cc: Deleting or anonymizing a participant now also removes the link to them from registrations, tickets, form responses, payments and finance entries, and nothing links those records again. Amounts stay as they are. When deleting, you can choose to erase the linked form responses. If a plugin is switched off or was removed, its part waits and finishes when it returns: open Data cleanup on the participants list to see what is pending and try again. Update all Fair Event plugins together.
- e394499: Record event cash that an organizer kept in one step. On an event's Finance tab, cash income can be settled by a transfer from the organizer's budget to the event's budget: create the transfer with the income, or link one already recorded in Fair Finance. The income counts once in the event's sales and result, and Fair Finance Entries shows only the transfer. Correcting or deleting the income keeps its transfer in step, and a linked transfer is corrected from the event. Existing cash income can be settled later; nothing is converted on upgrade.

### Patch Changes

- f70b0b7: Budgets page: Archive moves into each budget's ⋮ menu, and archived budgets are grouped in one collapsed row with their count, combined balance, income and costs. Open the row to view, edit, reactivate or delete them.
- Updated dependencies [c848f4e]
- Updated dependencies [70524cc]
    - fair-payments-connector@2.12.0

## 1.10.0

### Minor Changes

- 05c9297: The Settlements list now uses the standard WordPress list table. Page numbers can be chosen directly, all columns stay readable on phones, an account without settlements says how to return to the full list, and a list that can't be loaded offers a retry while keeping the settlements already shown.
- b9abcbc: These plugins now require WordPress 7.0 or later, the same minimum as the rest
  of the Fair Event Plugins. Upgrade WordPress before installing this release:
  older WordPress versions won't install it, and those sites stay on the release
  they already have without receiving further fixes.

### Patch Changes

- c1f3438: Search fields on the Audience tab, in the email consent popup, in both post-link popups and on the Finance matching and reconciliation screens now use the standard WordPress search field, with a button that clears the search. Clearing a search keeps what you already selected, and a slow response no longer brings back results of an earlier search for posts.
- f30202d: Linking a finance entry, split allocation, transfer or transaction to an event now uses the WordPress searchable selector: events can be chosen with the keyboard, events of the same name are told apart by date, and a failed search is reported. In Fair Finance, a link that isn't an event goes in its own URL field. Removing a split allocation no longer moves an unfinished link search to another allocation. On the transaction page, dates of a recurring event show the event's title.
- f0e1af1: Errors and warnings when adding, matching, transferring or splitting financial entries, and when the count of entries without a budget cannot be loaded, now appear as standard WordPress notices that screen readers announce. They stay until you retry or resolve them.
- f99f349: The Finance Entries list now uses the standard WordPress data table. Filters, the tag chart, CSV export, pages and row actions work as before; sort from the menu on a column header. The allocations of a split or transfer open inside its row, and on small screens each value still shows with its label.
- 6e704c3: Tag suggestions in the entry, split and transfer editors now use the standard WordPress popover and buttons, and open where there is room for them instead of running below the visible part of the editor. Typing a new tag, clearing one and picking one with the keyboard work as before.
- 6ad7b50: Fair Finance and Fair Form now check and save their feature settings through the same shared code. Stored preferences, `wp-config.php` constants and filters stay separate for each plugin and work as before.
- 5bfe6c5: The transfer dialog in Fair Finance and the transaction page in Fair Payments Connector now use the shared participant search. The linked participant is shown in the field and can be cleared there, results can be chosen with the keyboard, results wrap on small screens, and a failed search is reported. The choice can't be changed while a save is running.
- 2378510: The scheduled mailing body, the evidence of past settlement decisions, the marketing publication and revision history, and an event feed's subscription addresses now use the standard WordPress text area and collapsible panels.
- Updated dependencies [a99533e]
- Updated dependencies [f30202d]
- Updated dependencies [6ad7b50]
- Updated dependencies [5bfe6c5]
- Updated dependencies [86e045b]
- Updated dependencies [b9abcbc]
    - fair-payments-connector@2.11.0
    - fair-events-shared@0.9.5

## 1.9.2

### Patch Changes

- 5308706: Fair Finance and Fair Form now choose between WordPress.org language packs and their shipped script translations through one shared helper. Language packs stay the default; the existing option, `wp-config.php` constants and filter still decide when the bundled translations are used.
- Updated dependencies [bc7ff9d]
- Updated dependencies [cadf34e]
- Updated dependencies [f59f00b]
- Updated dependencies [5308706]
- Updated dependencies [0f7ccc1]
- Updated dependencies [bc3ae3a]
- Updated dependencies [03b0f67]
    - fair-payments-connector@2.10.0
    - fair-events-shared@0.9.4

## 1.9.1

### Patch Changes

- d7a3125: The Income vs. Expense by Tag chart on the Entries page now follows the active filters, summarizing every matching entry across pages instead of all entries.
- Updated dependencies [7cca843]
- Updated dependencies [1584ec8]
    - fair-payments-connector@2.9.1

## 1.9.0

### Minor Changes

- 3d543c9: Record who created each budget transfer and when, and show "Created by" and "Created at" in the Edit Transfer dialog. The date field is now labelled "Accounting date". Existing transfers keep their creation time and show the creator as "Unknown".
- 00ba77a: Add a Tag field to the New Transfer and Edit Transfer dialogs. The Entries tag filter lists a tagged transfer once under its tag, or under "No tag" when it has none, and the tag chart no longer counts transfers as income or expenses.

### Patch Changes

- 43f101f: Show the event search again after clearing an entry's saved link, so it can be replaced right away, and keep a slow event search from replacing newer results in the entry form and split dialog.
- e3781a0: Reconciliation now keeps Mollie fees with their transactions in payouts that include refunds. When a settlement report lists the rounding Mollie withheld with the payment fees, each payment is allocated at its recorded net amount, and each refund absorbs its share of the refund fees, without a separate costs line. When the fee evidence doesn't support this, the existing split with one settlement-costs line is kept, and the reason is shown.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.
- 7180dac: Open the transfer editor, with its source budget, target budget and single amount, when editing one leg of a transfer shown on its own, instead of the split editor. Saving a transfer now updates its existing legs in place and keeps its tag, and on sites without Fair Events its event link.
- Updated dependencies [9120435]
- Updated dependencies [8108691]
- Updated dependencies [ccf96e2]
- Updated dependencies [6fb60c0]
    - fair-payments-connector@2.9.0
    - fair-events-shared@0.9.3

## 1.8.0

### Minor Changes

- 6c273c6: Add a “No tag” option to the Tag filter on the Entries page to find entries and split allocations that still need a tag.

### Patch Changes

- a5e3137: Close an admin list's "More actions" menu when Escape is pressed right after opening it, before focus has moved into the menu; focus stays on the menu button.
- Updated dependencies [a5e3137]
- Updated dependencies [2baa2cc]
- Updated dependencies [b1c5eaf]
    - fair-events-shared@0.9.2
    - fair-payments-connector@2.8.3

## 1.7.0

### Minor Changes

- eac8612: Bank-imported entries keep their bank origin. The entry editor shows "Bank import" with the originating account, or "account unknown", instead of the "Paid from" selector, and the API refuses to record a bank import, or any of its split allocations, as event cash or personal funds. Descriptions, budgets, event links and tags stay editable. The import dialog can record which bank account the file comes from, and an account can be added there by name; existing imports stay without an account. Imports that were already recorded as event cash or personal funds keep that record, show a notice, and can still be edited otherwise.
- a985a6d: The event Finance tab now leads with the event result: total sales, total costs including payment fees, and the net event result. Below them it shows how each total was reached: online payments with Mollie and Fair Events fees and the amount after fees, cash sales, and expenses by how they were paid (bank, event cash, personally per payer, or not recorded). A bank payout line shows how much of the online money is awaiting payout, paid out by Mollie or received in the bank, according to saved settlements and confirmed reconciliations. Amounts without evidence show as status unknown, never as received. Totals now cover every payment, not only the first 100. A payment shared with other dates counts only this date's share, with a proportional part of its fees. The fees used to be left out of the balance. When a source can't be read, or fees aren't recorded yet, the result is marked incomplete and says why. Online payments, expenses, cash sales and purchase-attempt history are collapsed until opened, with failed, expired and canceled attempts in their own collapsed section. Each expense now appears once. Budget settings move to the bottom. Fair Finance's event summary also returns bank-paid and unclassified expense totals.
- 8dc4722: Keep net payment allocations when a Mollie settlement includes adjustments such as invoice compensation. When the fees recorded on each payment match the payment fees in the settlement evidence, every payment is allocated at its net amount, and each separately listed adjustment gets its own allocation. Fees are not deducted twice. Missing or disagreeing fees, and unexplained differences, are explained instead of balanced. Settlements that are already split keep their existing allocations.
- 1076a76: Set a tag on each allocation in the Split Entry popup. New allocations start with the entry's tag and can be changed or cleared one by one; editing a split shows and keeps the saved tags. The "untagged" entries filter now lists untagged allocations instead of their split entry, and tag suggestions can be chosen with the keyboard.

### Patch Changes

- 15bb1fa: The Financial Entries screen shows entry descriptions as readable text, instead of HTML codes such as `&nbsp;`, `&amp;` or `&quot;`. This covers ordinary entries, split and transfer allocations, the split entry they belong to, action labels, confirmations and notices, and the split editor's entry summary. Existing entries display correctly; stored descriptions and the values shown in edit fields are unchanged.
- baa8674: Transaction links in saved-settlement reconciliation now open the selected transaction's Payments Connector detail page.
- 0a38f40: Event names show readable text wherever they appear, instead of HTML codes such as `&nbsp;`, `&amp;` or `&#8220;`. This covers transaction descriptions on the Payments Connector Transactions list and detail screens, including existing transactions, which are not rewritten. It also covers event names in the admin lists, calendars, selectors and dialogs of every Fair plugin, Fair Audience email subjects, the payment description shown at Mollie checkout, structured event data (JSON-LD), the experimental iCal source export and timeline, and the weekly summary page and email. Event names that look like HTML are shown as text and are never interpreted as markup.
- 846b58c: Saving a split in the split editor now updates its existing allocations in place instead of recreating them, so each allocation keeps its ID, tag (including an intentionally untagged one) and payment links.
- 0635ddf: The Unbudgeted entries filter lists a split entry only when at least one of its allocations has no budget, so fully budgeted splits no longer clutter it. Unsplit entries still appear only when they have no budget, eligible splits still expand to show every allocation and can be edited, and the result count and pages count each listed entry once.
- Updated dependencies [0a38f40]
- Updated dependencies [d97b732]
    - fair-events-shared@0.9.1
    - fair-payments-connector@2.8.2

## 1.6.0

### Minor Changes

- 7c4f113: The event's Finance tab has a new "Income and expenses" section for administrators. Record cash received at the event, such as a day's gate sales, and expenses paid from event cash or from an organizer's personal funds, with the payer's name. The section shows cash income, cash expenses, net cash movement, total expenses and personally paid amounts by payer, and the event's Total Income now adds recorded cash income to online payments. The operations are ordinary Fair Finance accounting entries, work without Fair Payments Connector, and existing entries keep their meaning. Fair Finance's entry list and editor show and keep each entry's payment source, and entries recorded as event cash or personally paid cannot be split, matched to online payments or reconciled with a settlement.

### Patch Changes

- ec28559: Event Notifications, Event Feeds, Financial Entries and Payment Transactions now share one list layout: the page title with its add and import actions beside it, then a toolbar with search and the frequent filters, More filters for the less-used ones, Clear filters while a filter is active, and the result count ("51–100 of 236 transactions"). A summary lists the filters behind the shown rows, including those inside a collapsed More filters, and pagination sits below the table on the right. Selected transactions show their count next to Export Selected. Empty lists offer their first step (add or import), and lists with no matches offer to clear the filters. Each page keeps its existing search, filters, sorting, pagination and actions.
- 879fb37: The Edit Financial Entry dialog shows the entry's values as soon as it opens. Changing a field right away, such as picking a budget, no longer resets the other fields to blank defaults and leaves Update Entry available.
- 10cef12: The Finance Entries list is easier to scan. Each entry's description comes first, with its tag, payment source, participant and, for split and transfer entries, a "Show allocations" toggle underneath. Amounts are right-aligned, and the Matched column reads "Yes" or "No" with a marker. Each row now shows one action: Edit, or Edit split for split entries and their allocations. Split, Match or Unmatch, and Delete are in each row's "⋮" menu, and a split entry's Delete explains that it must be unsplit first. Expanded allocations name the entry they belong to. If the list fails to load or refresh, a Try again button reloads it without losing the rows already shown, and filters that match nothing offer Clear filters. On tablets and phones each entry is shown as a labeled block instead of a wide table.
- f483b31: Confirmation dialogs in Audience Experimental, Events Experimental, Payments Connector Experimental, Finance, and Platform now come from one shared implementation. Their wording, pending state, inline errors, retry, keyboard focus, and wrapping titles work exactly as before.
- 1308cee: Feature flags now resolve through the shared Fair Event Plugins library, with no change to existing settings, defaults, wp-config constants or filters. Fair Finance and Fair Events Experimental now bundle the shared library, so Fair Finance shows the shared settings screen even when it is the only active Fair plugin.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

- Updated dependencies [ec28559]
- Updated dependencies [0b2af6f]
- Updated dependencies [f483b31]
- Updated dependencies [c49a950]
- Updated dependencies [8d78e04]
- Updated dependencies [3a06a5b]
    - fair-payments-connector@2.8.1
    - fair-events-shared@0.9.0

## 1.5.0

### Minor Changes

- a38ffab: The **Entries** page now shows how many financial entries are still waiting for a budget, above the entries table. The number covers the whole ledger, whatever filters, page or sorting the table shows. It counts each split allocation without a budget, not the split entry itself. It updates after you save, delete, import, split, unsplit, match or unmatch an entry, or save a transfer. While the number is loading the page says so, and if it can't be loaded you can retry, so neither is shown as zero.

### Patch Changes

- 7b40dc0: Fix the Link filter on the Entries page hiding costs that were linked to an event by pasting its address. Selecting an event now also shows entries whose link matches that event's page, while entries assigned to another event stay excluded, and events linked only by address are listed in the same Link dropdown.
- Updated dependencies [3fb6f61]
- Updated dependencies [b9b2d66]
- Updated dependencies [5502f19]
- Updated dependencies [678ee59]
- Updated dependencies [d354f24]
- Updated dependencies [88e5777]
    - fair-events-shared@0.8.0
    - fair-payments-connector@2.8.0

## 1.4.1

### Patch Changes

- b67ae0b: Deleting a budget, deleting an entry or transfer, and unsplitting an entry now ask in a dialog instead of the browser's own prompt.

    - Budget deletion names the budget and says how many entries move to Unbudgeted.
    - Entry deletion names the entry with its date and amount, says that a transfer's two budget allocations go with it, and that matched transactions are not deleted.
    - Unsplit opens over the split editor and lists every allocation it deletes. Cancelling returns to the editor with your changes intact.
    - Failures stay in the dialog for a retry, and nothing can be submitted twice while a request runs.

- 86ed5f0: Unmatching a financial entry now opens a confirmation instead of the browser's own prompt. It names the entry and lists every transaction it will be unlinked from, flagging any whose record no longer exists, and says what stays: the entry, its split allocations and the payment-provider transactions.

    - An entry that belongs to a saved settlement reconciliation can't be unmatched from Entries. The dialog says so before you try and links to Reconciliation, where the association can be released. Previously the refusal only showed as a notice at the top of the page, so it looked like Unmatch did nothing.
    - Unmatching is now all-or-nothing: if removing a link fails, nothing changes. The error shows in the dialog so you can try again, and you can't submit twice while it runs.
    - After unmatching, the list refreshes in place. If the refresh fails, a notice says so; the unmatch itself still happened.

- 6db7432: Admin screens no longer briefly show old state after an action has finished.

    - Event notifications: the "settings saved" notice, removing the old preview and clearing the "Unsaved changes" marker now happen together. The preview is also removed when a save changed nothing. The message shown after adding a notification goes away as soon as you open another view.
    - Payments settings: after a mode change, disconnect or reconnect, the Mollie profile and payment methods of the previous mode or connection are no longer shown.
    - Finance settlement import: a matched settlement report now shows with its suggested entry already selected.
    - Manage event Groups tab: switching events clears the previous event's rules, messages and selections at once, and a change still saving for the previous event no longer shows its result on the new one.

- Updated dependencies [3c373a3]
- Updated dependencies [625a7ec]
- Updated dependencies [56ba4ee]
- Updated dependencies [5bc7dde]
- Updated dependencies [6db7432]
- Updated dependencies [0fb18d4]
    - fair-payments-connector@2.7.0
    - fair-events-shared@0.7.1

## 1.4.0

### Minor Changes

- acde8e2: Budgets, financial entries, reconciliation and settlements are now fully translated on sites running in German, Spanish, French or Polish. Text that still belonged to Fair Payments Connector's translations — and so stayed in English — now uses Fair Finance's own, with the existing translations carried over. Wording is unchanged.

    The admin screens' JavaScript translations are now loaded too, and **Settings → Fair Event Plugins** gains a Fair Finance row to load the translation files shipped with the plugin instead of WordPress.org language packs.

- b3ce35a: Reconcile saved API and CSV settlements locally with explicit bank context, exact payout explanations, partial decisions, immutable confirmation evidence, stale-preview protection, and optional supported allocations. Preserve existing CSV reconciliation and manual allocations, and guard account convergence while saved bank associations depend on it.
- 68963d8: Split reconciled bank entries the same way from every starting point. Saved-settlement review, the bank-transfer screen and legacy CSV review now share one allocation planner: supported splits are part of full confirmation, settlement-level fees and adjustments become explicit signed allocations, refunds stay signed allocations of their payment, and a split is only created when its amounts sum exactly to the bank entry. Both review screens preview the proposed allocations with their amounts, event links and budgets, explain when no split is created, and a fully reconciled settlement whose bank entry was never split can apply its missing split without releasing the association.
- b85caf7: Suggest saved settlements for a selected bank entry on the Reconciliation screen, with their matching reasons, and open the settlement review with that bank entry already proposed. Filter the review's bank candidates by description without losing the selected entry, and show saved settlement associations, including their current state, among the matched entries.

### Patch Changes

- f95eda6: Event dates are now stored and exchanged only as dates with optional start and end times. The `start_datetime` and `end_datetime` fields are gone from the `fair-events/v1/event-dates` API: requests that send them are rejected, and responses no longer include them. List sorting uses `orderby=start_date`. The public events feed sends `start` and `end` only for a time that is set (or the day boundaries of an all-day event), and `null` instead of an invented midnight. Events imported from another Fair Events site without a start time are no longer skipped. On upgrade, the old datetime columns are removed once every event date has been converted. Admin screens, emails and date labels across the plugins show a time only when one is set.
- Updated dependencies [1f4534e]
- Updated dependencies [68ef130]
- Updated dependencies [f32a184]
- Updated dependencies [24cb456]
- Updated dependencies [21cf6c7]
- Updated dependencies [79f6ea4]
- Updated dependencies [b3ce35a]
- Updated dependencies [8192e1d]
- Updated dependencies [d6adc05]
- Updated dependencies [6b51b60]
- Updated dependencies [f95eda6]
- Updated dependencies [157e1ea]
- Updated dependencies [b05c7e3]
- Updated dependencies [f7cce69]
    - fair-payments-connector@2.6.0
    - fair-events-shared@0.7.0

## 1.3.0

### Minor Changes

- dcdef69: Loading Mollie settlements now starts with **Load new**: it brings in only
  the settlements that are not saved yet and leaves the ones already loaded
  from Mollie unchanged, saying so when nothing new was found. **Reload all**
  stays available as the lesser action for retrieving every settlement again.

    An import that failed or was interrupted can be continued or replaced by
    another import. After a failed request the page reads the import back from
    the server instead of leaving its buttons disabled, and an import the server
    still counts as running is shown as such with a way to refresh its status.

    While Fair Finance is active, the External Updates page of Fair Payments
    Connector has a **Mollie settlements** section that loads new settlements
    and continues an import left unfinished on either page. Settlement imports
    appear in its operation log, one entry per import.

- 6906403: Save Mollie settlements on your site. A new Settlements page in Fair Finance loads payouts from Mollie or from a settlement CSV export, keeps them available without a Mollie connection, and shows where the two sources agree or differ.
- e25afe2: Settlements loaded from Mollie keep the report amounts exactly as Mollie
  states them, including fees, VAT and rounding differences with fractions of a
  cent, which used to be saved as unknown. A saved settlement now opens with a
  settlement summary: reported revenue, refunds, costs and adjustments, the
  report net, the payout and the exact difference between them. The Mollie
  report breakdown lists every line by period with its count, rates, net, VAT
  and gross amounts and invoice reference. Settlements saved before this
  update show "Refresh to load report details"; refreshing them from Mollie
  loads the details.
- f00414c: **Transactions** now link each matched financial entry reference to the Fair Finance **Financial Entries** screen, narrowed to that entry. This includes entries that are part of a split. The references are links only while Fair Finance is active; otherwise they stay plain text.

    **Financial Entries** opened for a single entry shows "Showing entry #N" with a **Show all entries** action, hides the filters and tag chart, and limits the totals and CSV export to that entry. A split parent keeps its nested children and is counted once in the totals. A missing entry shows an explanation, and an invalid entry link shows an error instead of the full list.

    `GET /fair-finance/v1/financial-entries` and `/financial-entries/totals` accept an optional `entry_id` (a positive integer). It takes precedence over the other filters.

### Patch Changes

- 1dfaa7d: Financial entries on an event's Finance tab and on the Reconciliation
  screen now link to the focused entry view. Each `#id` in the Payments
  table's Budget entry column, the date of each cost entry, and the date of
  each unmatched and matched reconciliation entry open that entry on the
  Entries screen. When Fair Finance is unavailable, the event's references
  stay plain text.
- 6126ba9: A saved settlement now links to the Mollie dashboard of the organization it
  was saved under: its Mollie settlement ID opens the settlements report, and
  the payment IDs of its movements open their payments. Refunds, captures and
  chargebacks link the payment they belong to. The Movements table ends with a Totals row that adds up the Settled
  column per currency, keeps deductions negative, and says when rows with an
  unknown amount were left out.
- 211afc8: Spreadsheet imports now read files with SheetJS 0.20.3, which fixes the
  prototype-pollution and denial-of-service problems of the release used before.
  Bank-entry imports (.xlsx, .xls) and Mollie settlement CSV matching give the
  same results as before.

    A file that cannot be read as a spreadsheet now shows "Failed to parse file."
    instead of an internal error message, and an empty settlement file is reported
    as empty. Choosing another file while an earlier one is still being matched no
    longer lets the earlier result appear next to the new file's error.

- Updated dependencies [dcdef69]
- Updated dependencies [8e7c2de]
- Updated dependencies [9321736]
- Updated dependencies [6906403]
- Updated dependencies [e25afe2]
- Updated dependencies [e1f6379]
- Updated dependencies [f00414c]
    - fair-payments-connector@2.5.0

## 1.2.0

### Minor Changes

- bc63391: Request Mollie settlement access when Fair Finance is active. Connecting to Mollie asks for the same permissions as before, plus permission to read settlements on sites running Fair Finance. The site records the permissions Mollie actually granted and treats settlement access as available only when that permission was granted.

    A site connected before this change keeps accepting payments. Its connection settings now offer **Reconnect**, which goes through the Mollie authorization again without disconnecting first, and Fair Finance's Reconciliation page explains when settlement access still needs to be authorized and links there. Cancelling or failing an authorization leaves the existing connection as it was and says so, instead of ending on an error page.

### Patch Changes

- 9413f36: Load the plugins' own scripts with WordPress's `defer` strategy. The Add to Calendar button script, the payment return notification script, and the admin and editor scripts of these plugins no longer pause page parsing while they download; they stay in the footer and behave as before. WordPress still loads a script the usual way where deferring would break ordering — Manage Event while a plugin adds tabs to it (Fair Audience does), and Fair Events → Settings while an extension adds a settings tab.

## 1.1.0

### Minor Changes

- 1cda6dd: Add an optional Budget selector to each Connected Site, so a transaction imported from that site retains a durable link to its local id. During reconciliation, an unmatched imported transaction now shows its source site's configured budget, and the administrator can review, change, or clear that proposal before confirming a match — an existing budget assignment is always preserved, and no budget is proposed when selected transactions resolve to different sites. Removing a Connected Site or its linked budget never breaks existing data; both simply resolve to no budget going forward.
- 7362ce4: Add a budget selector to the Manage Event Finance tab, applying to the whole event/series. When Fair Finance pre-generates a reconciliation split for a settlement transfer, or matches a bank entry to a single transaction, each allocation now preselects the budget linked to its payment's event (falling back to no budget when the event has none, is unlinked, or its budget was deleted). Organisers can still override any preselected budget before saving.

### Patch Changes

- Updated dependencies [19d0333]
    - fair-events-shared@0.6.2

## 1.0.5

### Patch Changes

- f0aa452: Fixed broken links left over from the Budgets/Entries/Reconciliation screens' move from Payments Connector into Finance: the budgets list's "View" links (for a specific budget and for unbudgeted entries) now point at the current `fair-finance-entries` admin page instead of the retired, unregistered slug that produced a permissions-denied page. The transactions list's entry column, whose deep link into a specific entry never actually worked, now shows the entry ids as plain text instead of a dead link.
- Updated dependencies [7281a45]
- Updated dependencies [84cfda0]
- Updated dependencies [8d196d7]
- Updated dependencies [9ae94d2]
- Updated dependencies [1f9fcc1]
    - fair-events-shared@0.5.0

## 1.0.4

### Patch Changes

- a7c09e1: Fix the budgets page's responsive card layout not applying on mobile (its styles were still scoped to the old fair-payments-connector class names), and stack the finance entries summary totals vertically below 600px instead of letting them overlap.

## 1.0.3

### Patch Changes

- c60efeb: Fix the Budget Movements link in the Budgets admin page — it was pointing to the wrong route and now correctly navigates to the fair-finance-entries view for the selected budget.

## 1.0.2

### Patch Changes

- f46e6ec: Remove budgetingEnabled feature flag — budgeting is now always active.

## 1.0.1

### Patch Changes

- ead4d69: Fix Finance tab API paths and gate the tab on the fair-finance plugin being active

## 1.0.0

### Major Changes

- 17770eb: Split budgets, financial entries, and reconciliation out of fair-payments-connector into a new fair-finance plugin. fair-finance introduces the plugin from scratch (major); fair-payments-connector loses the extracted functionality (minor).

### Minor Changes

- f9e4993: Add tag field to financial entries with income/expense-by-tag chart, and CSV export of financial entries scoped to a budget.

## 0.1.0

### Added

- Initial plugin scaffold.
