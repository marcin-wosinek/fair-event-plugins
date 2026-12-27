# Payment history migration contract

This contract covers the migration that makes Fair Events own ticket purchases
and their payment history (#2111). It is the output of stage 1 (#2137). Stages
2–5 implement it:

| Stage | Issue | Delivers                                      |
| ----- | ----- | --------------------------------------------- |
| 1     | #2137 | This contract: inventory, rules, examples     |
| 2     | #2138 | Events-owned storage and compatibility        |
| 3     | #2139 | Historical backfill and reconciliation        |
| 4     | #2140 | Payment lifecycle write cutover               |
| 5     | #2141 | Reader cutover and Fair Audience independence |

Each section is marked as one of:

- **Implemented:** what the code on `main` does today, with file paths.
- **Compatibility:** scaffolding that exists only to bridge plugin versions or
  storage generations.
- **Contract:** behaviour later stages must implement. Where this document
  names tables or columns, the names are indicative. Stage 2 fixes the schema
  but must keep every field and invariant listed here.

> **Historical since #2251.** Stages 2–5 below describe the migration as
> shipped up to `build-2.2.0`, the last release that runs it. Newer releases
> start only on a site that finished it or was installed fresh: see §8.16
> and §8.17. Its tooling is retired (§8.18), and so are its shadow writes
> (§8.19) and the Audience ledger (§8.20). An administrator can then remove
> the migration's own storage (§8.21).

Anything this contract doesn't state is not yet decided. A later stage that
needs to decide it records a timestamped `## Decision` comment on its issue
and updates this document in the same pull request.

## Contents

1. [Terms](#1-terms)
2. [Ownership](#2-ownership)
3. [Current inventory](#3-current-inventory)
4. [Admissions](#4-admissions)
5. [Charge attribution and allocation](#5-charge-attribution-and-allocation)
6. [Evidence, unresolved records and reconciliation](#6-evidence-unresolved-records-and-reconciliation)
7. [Revenue display](#7-revenue-display)
8. [Stages, compatibility and recovery](#8-stages-compatibility-and-recovery)
9. [Worked examples](#9-worked-examples)
10. [Verification for later stages](#10-verification-for-later-stages)
11. [Out of scope](#11-out-of-scope)
12. [Gaps found during the inventory](#12-gaps-found-during-the-inventory)

## 1. Terms

- **Purchase:** one `fair_events_signups` row. It records what someone bought
  for one event date. A purchase owns one ticket unit per admission
  (`fair_events_tickets`), and the units own their activity selections
  (`fair_events_ticket_activities`).
- **Admission:** one ticket unit that admits one person. A unit with status
  `confirmed` is an admission. One with `pending_payment` holds a place but
  isn't an admission yet.
- **Relationship:** one `fair_audience_event_participants` row. It records a
  participant's role on an event date (`interested`, `signed_up`,
  `collaborator`, `pending_payment`) and is unique per event date and
  participant. It is not a purchase. Several purchases by one participant on
  one date share one relationship.
- **Legacy admission:** a `signed_up` relationship with no purchase behind it.
  These come from before ticket units existed, from Fair Audience's own
  purchase route, or from an organizer adding a participant by hand.
- **Transaction:** one `fair_payment_transactions` row. Fair Payments
  Connector owns it, together with its line items (`fair_payment_line_items`)
  and its provider status. One transaction is one payment attempt.
- **Transaction total:** the transaction's `amount` and `currency`. Connector
  is authoritative for both.
- **Allocation:** the part of a transaction total that belongs to one purchase.
  The allocations of a transaction never add up to more than its total.
- **Attempt:** a transaction created for a purchase, whatever its outcome. A
  retry is a new attempt.
- **Payment link:** the Events-owned record tying one purchase to one
  transaction, with its role and allocation (§5.1).

## 2. Ownership

**Contract.** Once stage 5 is complete:

| Data                                                     | Owner                   | Notes                                                                       |
| -------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| Purchases, ticket units, activity selections             | Fair Events             | Unchanged; already Events-owned.                                            |
| Purchase ↔ transaction association, role and allocation  | Fair Events             | New payment links (§5.1). Replaces every Audience ledger use for purchases. |
| Amount, currency, provider status, fees, line items      | Fair Payments Connector | Read-only to Events. Never copied as an authoritative value.                |
| Participant profile, purchaser and holder identity       | Fair Audience           | Optional. Events stores participant IDs as plain integers.                  |
| Relationship roles (`interested`, `collaborator`)        | Fair Audience           | Never read as admissions after cutover.                                     |
| Participant fee payments (`fee_payment_id` transactions) | Fair Audience           | Out of scope; untouched.                                                    |

Events may keep a snapshot of the allocated amount and currency on a payment
link, because an allocation is derived data that Connector doesn't store. The
transaction's own status and total are always read from Connector.

## 3. Current inventory

All paths are relative to the repository root. Versions on `main` when this
was written: Fair Events 2.1.0 (DB `3.47.0`), Fair Audience 1.22.0, Fair
Payments Connector 2.7.0 (DB `30.0`).

### 3.1 Storage

| Table                                          | Plugin    | Payment-relevant columns                                                                         | Notes                                                                                                                                                     |
| ---------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fair_events_signups`                          | Events    | `amount`, `status`, `transaction_id`, `payment_expires_at`, `participant_id`, `over_capacity`    | `transaction_id` holds only the **latest** attempt; a retry overwrites it (`EventSignup::update_transaction()`).                                          |
| `fair_events_tickets`                          | Events    | `status`, `purchaser_participant_id`, `holder_participant_id`, `event_date_id`, `ticket_type_id` | One row per admission; status follows the signup (`EventTicket::sync_status_from_signup()`).                                                              |
| `fair_events_ticket_activities`                | Events    | `status`, `expires_at`, `over_capacity`                                                          | Per-ticket activity selections, including add-on holds.                                                                                                   |
| `fair_events_checkout_keys`                    | Events    | Idempotency key → checkout                                                                       | Deleted when stale (`CheckoutKey::delete_stale()`).                                                                                                       |
| `fair_audience_event_participants`             | Audience  | `label`, `payment_expires_at`, `ticket_type_id`                                                  | Relationship. Unique on (`event_date_id`, `participant_id`).                                                                                              |
| `fair_audience_event_participant_options`      | Audience  | `status`, `expires_at`, `ticket_id`                                                              | Participant-scope activity selections. `ticket_id` is set when `TicketHistoryBackfill` carried one over.                                                  |
| `fair_audience_event_participant_transactions` | Audience  | `event_participant_id`, `transaction_id`, `kind` (`charge`/`refund`)                             | The Audience ledger. Unique on (relationship, transaction, kind). Rows are written **when an attempt is created**, not when it's paid.                    |
| `fair_payment_transactions`                    | Connector | `amount`, `currency`, `status`, `event_date_id`, `participant_id`, `metadata`                    | `event_date_id`, `participant_id`, `user_id` and `post_id` can be edited by an administrator (`TransactionsController::update_item()`). `metadata` can't. |
| `fair_payment_line_items`                      | Connector | `name`, `quantity`, `unit_amount`, `total_amount`                                                | No reference to a purchase, ticket or event date. Only the name and amounts.                                                                              |

Deleting a transaction (`fair-payments-connector/src/Services/TransactionDeletionService.php`)
removes it and its line items. It fires no hook, so the Audience ledger rows
and `fair_events_signups.transaction_id` keep pointing at the deleted ID.

### 3.2 Transaction metadata sources

Every event-payment transaction carries a `metadata.source`. These keys are
the only evidence administrators can't edit, so attribution starts from them
(§6.1).

| `source`                        | Created by                                                                                                                        | Purchase evidence in metadata                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `fair-events-get-tickets`       | `GetTicketsController::create_checkout_transaction()` (`fair-events/src/API/GetTicketsController.php`)                            | `signup_id` (one purchase), or `signup_ids` (a shared `multiple_instances` purchase); `event_date_id`, `email`                          |
| `fair-events-get-tickets` retry | `GetTicketsController::retry_payment()`                                                                                           | `signup_ids`, `retry_of_transaction_id`                                                                                                 |
| `fair-audience-signup`          | `EventSignupController::create_signup()` and `create_multi_instance_signup()` (`fair-audience/src/API/EventSignupController.php`) | `participant_id`, `ticket_type_id`, `event_date_id`; `event_participant_ids` for multi-instance; `ticket_option_ids` on the single path |
| `fair-audience-signup` retry    | `EventSignupController::retry_payment()`                                                                                          | `event_participant_id` (one), `retry_of_transaction_id`                                                                                 |
| `fair-audience-activity-addon`  | `EventSignupController::add_activities()` and its retry                                                                           | `event_participant_id`, `ticket_id` (or null), `ticket_option_ids`; `retry_of_transaction_id` on retry                                  |
| `fair-audience-series-upgrade`  | `EventSignupController::maybe_start_series_upgrade_payment()`                                                                     | `event_participant_id`, `ticket_type_id` (the whole-series type)                                                                        |
| (has `fee_payment_id`)          | Fair Audience fees                                                                                                                | Out of scope.                                                                                                                           |

### 3.3 Writers

**Implemented.** Each row lists what the writer changes and where.

| Flow                                   | Entry point                                                                                             | Events writes                                                                                          | Audience writes                                                                                                                                | Connector writes                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Get tickets: free                      | `POST fair-events/v1/get-tickets` → `GetTicketsController`                                              | Signup `confirmed`, units, activities                                                                  | `SignupHookBridge::link_participant()`: participant, relationship `signed_up`, signup `participant_id`, confirmation email                     | —                                                       |
| Get tickets: paid                      | same; `create_checkout_transaction()`                                                                   | Signup `pending_payment` with a 15-minute hold, units, activities; `transaction_id`                    | `link_participant()`: relationship `pending_payment`, ledger `charge` at creation; `link_transaction()` → `TransactionParticipantLink::link()` | Transaction, line items                                 |
| Get tickets: shared multi-instance     | `GetTicketsController` multi-instance path                                                              | One signup per occurrence, each with its own `amount`; one transaction for all                         | One relationship and one ledger row per occurrence, each pointing at the **whole** transaction                                                 | One transaction                                         |
| Get tickets: paid notification         | Connector `fair_payment_paid` → `fair-events/src/Hooks/PaymentHooks.php::handle_payment_paid()`         | `EventSignup::confirm_paid()`, capacity recheck, `over_capacity`; fires `fair_events_signup_confirmed` | `SignupHookBridge::handle_signup_confirmed()`: relationship `signed_up`, ledger `charge`, confirmation email                                   | Status (via webhook or sync)                            |
| Get tickets: failed notification       | `fair_payment_failed` → `PaymentHooks::handle_payment_failed()`                                         | `EventSignup::fail_pending()`; fires `fair_events_signup_payment_failed`                               | No-op (`handle_signup_payment_failed()`); the relationship stays `pending_payment` until the expiry cron                                       | Status                                                  |
| Get tickets: retry                     | `POST fair-events/v1/get-tickets/retry-payment`                                                         | `update_transaction()` re-points every signup to the new transaction                                   | `link_transaction()` records the new transaction in the ledger                                                                                 | New transaction                                         |
| Get tickets: cancel and start over     | `POST fair-events/v1/get-tickets/cancel-payment`                                                        | `EventSignup::release_for_restart()`: rows `failed`, hold cleared                                      | —                                                                                                                                              | Status sync                                             |
| Get tickets: hold expiry               | Cron `fair_events_cleanup_expired_ticket_signups`                                                       | `EventSignup::expire_pending()` (rows kept, status `expired`)                                          | Cron `fair_audience_cleanup_expired_signups` deletes expired `pending_payment` relationships, guarded by `EventSignup::has_confirmed_signup()` | —                                                       |
| Audience purchase route                | `POST fair-audience/v1/event-signup` (still registered)                                                 | None: **no signup or ticket units**                                                                    | Relationship `pending_payment`/`signed_up`, participant-scope options, ledger `charge` at creation                                             | Transaction                                             |
| Audience purchase paid/failed          | `fair-audience/src/Hooks/PaymentHooks.php::handle_signup_paid()` / `handle_signup_failed()`             | —                                                                                                      | Relationship `signed_up`, ledger `charge`; emails                                                                                              | —                                                       |
| Audience retry                         | `POST fair-audience/v1/event-signup/retry-payment`                                                      | —                                                                                                      | Relationship back to `pending_payment`, options re-held                                                                                        | New transaction                                         |
| Activity add-on                        | `POST fair-audience/v1/event-signup/add-activities`                                                     | Per-ticket activity holds when `ticket_id` is known                                                    | Ledger `charge` at creation; participant-scope holds otherwise                                                                                 | Transaction                                             |
| Activity add-on paid/failed            | `PaymentHooks::handle_activities_added_paid()` / `handle_activities_added_failed()`                     | `EventTicketActivity::confirm()` / `release_holds()`, `over_capacity`                                  | `add_options()` / `release_pending_options()`; email                                                                                           | —                                                       |
| Series upgrade                         | `EventSignupController::maybe_start_series_upgrade_payment()` (on `POST fair-audience/v1/event-signup`) | —                                                                                                      | Ledger `charge` at creation                                                                                                                    | Transaction                                             |
| Series upgrade paid                    | `PaymentHooks::handle_series_upgrade_paid()`                                                            | —                                                                                                      | Relationship `ticket_type_id` → whole-series type, ledger `charge`; email                                                                      | —                                                       |
| Administrator moves / retypes a signup | `fair_events_signup_moved` / `fair_events_signup_ticket_type_changed`                                   | Signup and active units                                                                                | `SignupHookBridge::handle_signup_moved()` / `handle_signup_ticket_type_changed()` follow the relationship                                      | —                                                       |
| Participant link repair                | `fair-audience/src/Services/TransactionParticipantRepair.php` (upgrade routine)                         | —                                                                                                      | Ledger rows, transaction `participant_id`                                                                                                      | `participant_id`                                        |
| Participant backfill                   | `SignupHookBridge::backfill_signup_participant_ids()`                                                   | Signup `participant_id` **by email match**, unit purchaser/holder                                      | —                                                                                                                                              | —                                                       |
| Participant anonymization              | `EventSignup::anonymize_by_participant_id()`                                                            | Signup name/email cleared, `participant_id` nulled                                                     | —                                                                                                                                              | —                                                       |
| Transaction deletion                   | `DELETE fair-payments-connector/v1/transactions/{id}`                                                   | — (dangling `transaction_id`)                                                                          | — (dangling ledger rows)                                                                                                                       | Deletes transaction and line items                      |
| Transaction edit                       | `PUT fair-payments-connector/v1/transactions/{id}`                                                      | —                                                                                                      | —                                                                                                                                              | `participant_id`, `event_date_id`, `post_id`, `user_id` |

### 3.4 Readers

| Reader                                                              | Path                                                                                                                                                                        | Reads                                                                                                          | Depends on Audience?                                                                                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Statistics REST (`fair-events/v1` and the `fair-audience/v1` alias) | `fair-events/src/API/EventStatisticsController.php`                                                                                                                         | Revenue: `signed_up` relationships → ledger → paid transactions. Tickets: `EventTicketStatistics`.             | **Yes.** The route isn't registered without Audience (`fair-events/src/Core/Plugin.php`, `is_available()`). |
| Statistics page and Manage Event tab                                | `fair-events/src/Admin/event-statistics/`, `AdminPages.php` (`statisticsAvailable`, `audienceActive`)                                                                       | The REST route above                                                                                           | **Yes**, hidden without Audience                                                                            |
| Ticket statistics                                                   | `fair-events/src/Services/EventTicketStatistics.php`                                                                                                                        | Units, unbackfilled signups, legacy relationships, participant-scope options                                   | Optional: reads Audience tables directly                                                                    |
| Capacity                                                            | `fair-events/src/Services/TicketCapacity.php`                                                                                                                               | Units plus the `fair_events_capacity_legacy_admissions` and `..._legacy_activity_selections` filters           | Optional, via filters                                                                                       |
| Capacity statistics                                                 | `fair-events/src/Services/EventCapacityStatistics.php`                                                                                                                      | `TicketCapacity`                                                                                               | Optional                                                                                                    |
| Manage Event: Finance                                               | `fair-events/src/Admin/manage-event/EventFinance.js`                                                                                                                        | `fair-payments-connector/v1/transactions?event_date_id=…` (the editable column)                                | No; Connector only                                                                                          |
| Manage Event: signups list and export                               | `EventSignups.js`, `SignupExportModal.js` → `GET fair-events/v1/get-tickets`                                                                                                | Signup `transaction_id` (latest attempt only)                                                                  | No                                                                                                          |
| Signup block: payment callback and state                            | `fair-events/src/blocks/event-signup/render.php`, `Services/SignupPaymentState.php`, `SignupPaymentSession.php`                                                             | `EventSignup::get_all_by_transaction_id()`, the session cookie, the Connector transaction                      | No                                                                                                          |
| Retry and cancel                                                    | `GetTicketsController::retry_payment()` / `cancel_payment()`                                                                                                                | `EventSignup::resolve_signup_ids_from_transaction()`, which requires `signup.transaction_id` = the transaction | No                                                                                                          |
| Participant detail: events and payment status                       | `fair-audience/src/API/ParticipantsController.php`                                                                                                                          | Ledger `get_latest_charge_transaction_ids()` per relationship                                                  | Audience-owned                                                                                              |
| Audience upgrade price                                              | `EventSignupController::maybe_start_series_upgrade_payment()`                                                                                                               | `get_net_paid()`: every paid ledger charge on the relationship                                                 | Audience-owned                                                                                              |
| Audience resume and retry                                           | `EventSignupController::get_resume_payload()` / `retry_payment()`                                                                                                           | Ledger, relationship                                                                                           | Audience-owned                                                                                              |
| Connector notifications (email, Telegram)                           | `fair-payments-connector/src/Hooks/NotificationHooks.php` → `fair_payment_notification_context` → `fair-audience/src/Hooks/PaymentHooks.php::enrich_notification_context()` | Ledger → relationship (get-tickets: metadata's purchases, §6.1) → event, ticket type, activities, discount     | Enrichment only                                                                                             |
| Connector transaction view                                          | `TransactionsController` → `fair_payment_prepare_event` (Events), `fair_payment_prepare_participant` (Audience)                                                             | Transaction `event_date_id`, `participant_id`                                                                  | Participant only                                                                                            |
| Purchase confirmation emails                                        | `SignupHookBridge::send_purchase_confirmation()`, `fair-events/src/Hooks/SignupEmailHooks.php`, Audience `EmailService`                                                     | Signup, units, activities, relationship                                                                        | Audience sends when active                                                                                  |

### 3.5 Cross-plugin hooks

The migration must keep these hooks, or deprecate them in a documented way.
They're the integration surface ([RELEASES.md § Cross-plugin interface changes](./RELEASES.md)).

- Connector actions: `fair_payment_paid`, `fair_payment_failed`,
  `fair_payment_status_changed`.
- Connector filters: `fair_payment_prepare_event`,
  `fair_payment_validate_event_date_id`, `fair_payment_prepare_participant`,
  `fair_payment_resolve_participant_id`, `fair_payment_notification_context`,
  and, from stage 5, `fair_payment_prepare_purchases` (§8.15).
- Events actions: `fair_events_signup_created`,
  `fair_events_signup_transaction_created`, `fair_events_signup_confirmed`,
  `fair_events_signup_payment_failed`, `fair_events_signup_moved`,
  `fair_events_signup_ticket_type_changed`,
  `fair_events_backfill_signup_participant_ids`.
- Events filters: `fair_events_signup_transaction_participant_id`,
  `fair_events_capacity_legacy_admissions`,
  `fair_events_capacity_legacy_activity_selections`.

## 4. Admissions

`SignupHookBridge::filter_legacy_admissions()` →
`EventParticipantRepository::count_admissions_without_signup()` is the
reference for which relationships count as admissions today.
`EventTicketStatistics::get_relationships_without_signup()` implements a
slightly different rule (§12, gap G3). The contract below reconciles the two.

### 4.1 Which historical records become admissions

**Contract.** Stage 3 creates Events purchases only for legacy admissions. A
relationship is a legacy admission when all of these hold:

1. `label = 'signed_up'`.
2. The participant has no **active** purchase (status `confirmed`, or
   `pending_payment` with an unexpired hold) on the same event date. For a
   relationship with a ticket type, the participant also has no active
   purchase of that ticket type. A purchase that `failed` or `expired` never
   stands in for a relationship.
3. The participant holds no active ticket unit on that date as holder
   (`holder_participant_id`), so a ticket assigned to them by another
   purchaser isn't counted twice.

Never an admission:

- `interested` and `collaborator` relationships. A collaborator who also
  bought a ticket already has a purchase.
- `pending_payment` relationships, expired or not. An unexpired hold belongs
  to a payment in flight; the live writers resolve it. The backfill leaves it
  alone and re-examines it on its next pass (§8.3), once the hold has resolved.
- A relationship whose participant was anonymized: the relationship is kept,
  but a purchase created for it carries no name or email.

### 4.2 Shape of a backfilled purchase

**Contract.** Each legacy admission becomes exactly one purchase:

| Field                       | Value                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `event_date_id`             | The relationship's event date. For a whole-series pass, that's the series master, as Audience stores it.   |
| `ticket_type_id`            | The relationship's `ticket_type_id`, or null.                                                              |
| `quantity`                  | 1. A relationship has always stood for one admission.                                                      |
| `status`                    | `confirmed`.                                                                                               |
| `participant_id`            | The relationship's participant. It is purchaser and holder of the single unit.                             |
| `name`, `email`             | Copied from the participant profile at backfill time; empty when anonymized.                               |
| `amount`                    | The sum of the allocations given to it (§5); 0 when it has no attributed charge.                           |
| `created_at`                | The relationship's `created_at`. The original time is preserved.                                           |
| `attended_at` (on the unit) | The relationship's `attended_at`, unless `TicketHistoryBackfill` already copied it onto a ticket.          |
| Provenance                  | A backfill marker naming the source relationship ID, so a re-run finds it instead of creating another one. |

The backfilled purchase doesn't replace the relationship. The relationship
stays for Fair Audience's own features.

### 4.3 Duplicates

**Contract.**

- A relationship produces at most one backfilled purchase. The provenance
  marker is the idempotency key: a re-run that finds it updates nothing and
  creates nothing.
- Once a relationship has a backfilled purchase, criterion 2 in §4.1 is met
  by that purchase, so neither the capacity nor the statistics legacy filter
  counts it again. Stage 2 must therefore exclude backfilled relationships
  from both filters before stage 3 writes any purchase.
- Two relationships of the same participant on different dates are two
  admissions. The only exception is when one is the series master and the
  other a generated occurrence of the same whole-series pass. Then the pass
  is the admission and the occurrence relationship is reported as
  `duplicate_series_relationship`; it isn't backfilled.

### 4.4 Activities

**Contract.** Participant-scope activity selections
(`fair_audience_event_participant_options` with `ticket_id IS NULL`) are
attributed to a ticket only when the relationship has exactly one candidate
ticket on that date:

- the backfilled purchase's single unit, when the relationship was a legacy
  admission; or
- the one active unit the participant holds there, which is the rule
  `TicketHistoryBackfill` already applies.

With zero or several candidates the selection stays at participant scope and
is reported as `ambiguous_activity`. Statistics keeps reporting it as
"tickets without activity assignment", as today. The option's name is
snapshotted from `ticket_option_name`. A selection already carried over
(`ticket_id` set) is never copied twice.

### 4.5 Recurring events

**Implemented.** A whole-series purchase is stored on the series master. It
counts as a ticket on every occurrence that starts at or after the purchase
(`EventTiming::series_pass_cutoff()`), in both `TicketCapacity` and
`EventTicketStatistics`.

**Contract.** Backfilled purchases follow the same rule, using the
relationship's `created_at` as purchase time. A series upgrade (§5.6) changes
the purchase's ticket type to the whole-series type from the moment the
upgrade was paid. The cutoff is evaluated against the upgrade's paid time, so
an upgrade doesn't reach back to occurrences that had already started.

### 4.6 Purchaser and holder

**Contract.** Purchaser identity comes from the purchase
(`fair_events_signups.participant_id` and the units'
`purchaser_participant_id`). Holder identity comes from each unit. A
relationship never decides either one once a purchase exists. A purchase
without a participant is valid: Events must not need Audience to know who
bought it.

`SignupHookBridge::backfill_signup_participant_ids()` matches participants by
email. Stage 3 must not use that as attribution evidence (§6.1). It may keep
running as the existing profile link, but a purchase's payment attribution
never depends on it.

## 5. Charge attribution and allocation

### 5.1 Payment links

**Contract.** Events stores one payment link per (purchase, transaction,
role):

| Field              | Meaning                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `signup_id`        | The purchase.                                                                                                                               |
| `transaction_id`   | The Connector transaction. Not a foreign key: Connector may be inactive or the transaction may have been deleted.                           |
| `role`             | `charge` (the purchase price), `additional_charge` (activities added later), `upgrade` (a series upgrade), or `legacy_refund_record` (§11). |
| `allocated_amount` | This purchase's part of the transaction total, in the transaction's currency.                                                               |
| `currency`         | A copy of the transaction currency when the link was written.                                                                               |
| `attribution`      | `live` (written by the lifecycle), `backfill` (written from deterministic evidence), or `reconciled` (written by an administrator).         |
| `evidence`         | What established the link (§6.1).                                                                                                           |
| `created_at`       | When the attempt was created. For backfilled links, the transaction's `created_at`.                                                         |

Invariants:

- Unique on (`signup_id`, `transaction_id`, `role`). Writing the same link
  twice is a no-op.
- For every transaction, the sum of `allocated_amount` across its links is
  at most the transaction total. Equality means the transaction is fully
  attributed; anything less leaves an `unallocated_remainder` that is
  reported (§6.2).
- Links are written for every attempt, including failed ones, so the payment
  history of a purchase is complete. Only links whose transaction has
  Connector status `paid` count as revenue.
- `fair_events_signups.transaction_id` keeps its current meaning, "latest
  attempt", for the retry, cancel and session flows. It is never the payment
  history.

### 5.2 Transaction totals versus allocations

**Contract.** Readers never sum transaction totals per purchase or per date.
They sum `allocated_amount` over paid links. The transaction total appears
only where the transaction itself is shown (Connector screens, the Finance
tab's transaction lists). Statistics shows allocations.

A shared transaction is never assigned in full to more than one purchase.
Today each occurrence of a shared purchase records the whole transaction in
its relationship's ledger, so each occurrence's Statistics shows the full
amount (§12, gap G1). Allocations fix this.

### 5.3 Single-purchase transactions

**Contract.** A transaction whose evidence names exactly one purchase gets
one link with `allocated_amount` = the transaction total. When the purchase's
own `amount` differs from that total, the link is still written: Connector is
authoritative, and with one purchase there is no one else to give the money
to. The difference is reported as `amount_mismatch` for review.

### 5.4 Shared transactions

**Contract.**

- `fair-events-get-tickets` with `signup_ids`: each named purchase is
  allocated its own `fair_events_signups.amount`. The checkout wrote that
  amount from the same line items as the transaction, one line per
  occurrence. When the amounts add up to the transaction total (compared with
  `LineItemTotals` rounding), every link is written. When they don't, nothing
  is written and the transaction is reported as `allocation_mismatch`.
- `fair-audience-signup` with `event_participant_ids`: the backfilled
  purchases for those relationships share the transaction. Allocation uses
  the line items: one line per relationship, identical totals, adding up to
  the transaction total. Then each purchase gets one line's total. Any other
  shape is reported as `allocation_mismatch`. Line items name no occurrence,
  so equal lines are the only shape that can be split without guessing.

### 5.5 Retries and late payments

**Implemented.** A get-tickets retry creates a new transaction whose metadata
names the same `signup_ids` and `retry_of_transaction_id`. It re-points
`fair_events_signups.transaction_id` to the new attempt.
`resolve_signup_ids_from_transaction()` then resolves nothing for the old
attempt, so a late `paid` notification for an old attempt confirms no
purchase. An Audience retry creates a new transaction with a single
`event_participant_id`.

**Contract.**

- Every attempt gets its own links, with the allocation the attempt would
  have had. Attempts are told apart by their Connector status, and only paid
  ones count.
- The `retry_of_transaction_id` chain is kept in the evidence, so a
  purchase's history lists its attempts in order.
- When more than one attempt for the same purchase and role ends up `paid`,
  each paid attempt is real money received. All of them count as revenue,
  and the purchase is reported as `multiple_paid_attempts` so the organizer
  can act. This contract doesn't define a refund for it (§11).
- Stage 4 makes the paid handler resolve the purchase from payment links,
  not from `signup.transaction_id`. A late payment for an older attempt is
  then honoured like any other, matching what `confirm_paid()` already does
  for a released purchase.

### 5.6 Additional charges and upgrades

**Contract.**

- **Activity add-on** (`fair-audience-activity-addon`): a link with role
  `additional_charge` and `allocated_amount` = the transaction total, on the
  purchase that owns `metadata.ticket_id`. When `ticket_id` is null, use the
  relationship's backfilled purchase if it has one. Otherwise, use the
  participant's single active purchase on that date. Zero or several
  candidates: report `ambiguous_activity_charge`.
- **Series upgrade** (`fair-audience-series-upgrade`): a link with role
  `upgrade` on the purchase that the upgraded relationship represents: its
  backfilled purchase, or else the participant's single active purchase on
  that master date. Zero or several: report `ambiguous_upgrade`. The upgrade
  allocation is the upgrade transaction's total. The purchase's original
  `charge` link stays as it was. The purchase's revenue is the sum of both.
- The price of a future upgrade is the series price minus the purchase's own
  paid allocations, **not** the relationship's net paid. Today
  `get_net_paid()` sums every charge on the relationship, including those of
  other purchases on the same date (§12, gap G4).

### 5.7 Currency

**Implemented.** Statistics leaves out transactions whose currency isn't the
site currency and lists them in `excluded_currencies`.

**Contract.** Links keep their transaction's currency. Revenue sums are per
currency. Readers keep excluding, and listing, currencies other than the site
currency. Allocations are never converted between currencies.

## 6. Evidence, unresolved records and reconciliation

Matching is deterministic and evidence-based. Heuristic matching that
silently assigns ambiguous history is rejected.

### 6.1 Evidence for automatic attribution

**Contract.** The backfill may write a link only from evidence on this list.
Each link records which item it used.

| Evidence                                                                                                                                                                                  | Establishes                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata.source = fair-events-get-tickets` and `metadata.signup_id` / `signup_ids`, each naming an existing purchase                                                                     | Purchase ↔ transaction (any attempt)                                                                                                   |
| The oldest get-tickets transactions without those keys: the single purchase whose `transaction_id` equals the transaction (the existing `resolve_signup_ids_from_transaction()` fallback) | Purchase ↔ transaction                                                                                                                 |
| `metadata.source = fair-audience-signup` with `event_participant_ids` or `event_participant_id`, and the Audience ledger row for the same relationship and transaction                    | Relationship ↔ transaction; then purchase via §4                                                                                       |
| `metadata.source = fair-audience-activity-addon` / `fair-audience-series-upgrade` with `event_participant_id` (and `ticket_id`)                                                           | As §5.6                                                                                                                                |
| An Audience ledger row whose transaction has no recognised `source`                                                                                                                       | Only when that ledger row is the only link for the transaction and its relationship maps to exactly one purchase; otherwise unresolved |
| `metadata.retry_of_transaction_id`                                                                                                                                                        | Attempt order only; never the purchase by itself                                                                                       |

Never sufficient on its own: participant ID, email, event date, amount,
creation time, or any combination of them. Neither are the editable
transaction columns (`event_date_id`, `participant_id`, `post_id`,
`user_id`). They may be shown to an administrator during reconciliation as
hints.

### 6.2 Unresolved records

**Contract.** The backfill reports every record it couldn't attribute,
grouped by reason, with the source IDs. It doesn't write a partial link for
it. Reasons:

| Reason                              | Meaning                                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `no_evidence`                       | An event-payment transaction (recognised source, or an Audience ledger row) with no purchase reachable through §6.1. |
| `allocation_mismatch`               | A shared transaction whose purchases or line items don't add up to its total (§5.4).                                 |
| `amount_mismatch`                   | A single purchase linked, but its own amount differs from the transaction total (§5.3). Informational.               |
| `ambiguous_activity`                | A participant-scope activity with zero or several candidate tickets (§4.4).                                          |
| `ambiguous_activity_charge`         | An add-on charge with zero or several candidate purchases (§5.6).                                                    |
| `ambiguous_upgrade`                 | An upgrade charge with zero or several candidate purchases (§5.6).                                                   |
| `duplicate_series_relationship`     | A generated-occurrence relationship duplicating a series pass (§4.3).                                                |
| `multiple_paid_attempts`            | More than one paid attempt for one purchase and role (§5.5). Informational.                                          |
| `missing_transaction`               | A purchase, ledger row or link naming a transaction that no longer exists in Connector.                              |
| `currency_mismatch`                 | Purchases sharing one transaction recorded in different currencies.                                                  |
| `unsupported_refund_record`         | A ledger row with `kind = 'refund'` (§11).                                                                           |
| `participant_relationship_conflict` | A transaction recorded in the ledger against relationships of different participants.                                |

Unresolved records keep their source rows. Nothing is deleted to make a
report shorter.

### 6.3 Reconciliation

**Contract.**

- Only administrators (`manage_options`) can reconcile. The REST routes live
  under `fair-events/v1` and follow
  [REST_API_BACKEND.md](./REST_API_BACKEND.md): `WP_REST_Controller`, a
  `*_permissions_check` that returns 401 or 403, and no manual nonce checks.
- An administrator can link a reported transaction to a purchase, set the
  allocations of a shared transaction, remove a reconciled link, or mark a
  record as reviewed with no link. The same allocation invariant applies
  (§5.1): the total can't be exceeded.
- Every reconciliation action appends an audit record with the actor (user
  ID), timestamp (UTC), the reason it resolves, the evidence or note the
  administrator entered, and the link state before and after. Audit records
  are append-only.
- Reconciled links have `attribution = reconciled`. A backfill re-run never
  overwrites them, and never re-reports a record an administrator marked as
  reviewed.
- The admin UI follows [UI_GUIDELINES.md](./UI_GUIDELINES.md): it names the
  purchase and transaction being linked and shows the amounts on both sides.
  Confirmations use the plugin's own dialogs, never native popups.

## 7. Revenue display

### 7.1 Available, incomplete and unavailable

**Contract.** Statistics reports revenue in one of three states, and the API
says which one:

| State         | When                                                                                                              | Display                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `available`   | Connector can be read and every paid transaction reachable for this date is fully allocated.                      | The total.                                                                                                                    |
| `incomplete`  | Connector can be read, but some paid transactions for this date are unresolved, or have an unallocated remainder. | The allocated total, marked incomplete, with the count of unresolved records and a link to reconciliation for administrators. |
| `unavailable` | Connector is inactive, or its table is missing.                                                                   | No amount: "Revenue isn't available because payment information can't be read." Never 0.                                      |

Zero revenue (every purchase free, or nothing sold) is `available` with
total 0. This keeps "no payment information" apart from "no revenue" (#2111).

"Reachable for this date" means: paid transactions linked to purchases on the
date, plus unresolved transactions whose immutable metadata names this event
date. The editable `event_date_id` column only matters as a hint.

### 7.2 Series passes

**Contract** (decided 2026-11-02 on #2137). A whole-series purchase's
allocated revenue is counted once, on the series master date where it's
stored. A generated occurrence keeps counting the pass's tickets, as today.
It reports the pass revenue covering it as a separate figure, which isn't
added to the occurrence's revenue total. This replaces today's behaviour, in
which each occurrence adds the full pass price. Release notes for stage 5 must
call out the change in occurrence totals.

### 7.3 Daily series

**Contract.** The cumulative revenue chart dates each paid link by the day
its transaction was created. Today that's the ledger row's `created_at`,
which is the attempt's creation time (§3.1) and close to that day. Stage 5
keeps the "creation of the attempt" rule, so historical charts don't move.

## 8. Stages, compatibility and recovery

### 8.1 Authoritative source per stage

| Stage completed | Admissions authority                                                               | Purchase ↔ payment authority                                       | Writers                                                                                                | Readers                                           |
| --------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| 1 (now)         | Units + Audience legacy filters                                                    | Audience ledger (+ signup `transaction_id` for the latest attempt) | As §3.3                                                                                                | As §3.4                                           |
| 2               | Unchanged                                                                          | Unchanged. Events storage exists but is empty or shadow-written.   | Live writers may also write payment links (shadow writes); the ledger stays authoritative              | Unchanged                                         |
| 3               | Unchanged until verification passes                                                | Unchanged until verification passes                                | Backfill writes links and purchases with `attribution = backfill`; live writers keep writing both      | Unchanged; a verification report compares both    |
| 4               | Units; backfilled purchases replace the legacy filter for backfilled relationships | Events payment links                                               | Lifecycle writes links first. The ledger is still written for older Audience versions (compatibility). | Unchanged                                         |
| 5               | Units only                                                                         | Events payment links                                               | As 4                                                                                                   | Events readers; Statistics works without Audience |

No stage switches authority before its verification gate (§8.4) passes on
that site.

### 8.2 Writes during the backfill

**Contract.**

- The live flows keep running during the backfill. A purchase, attempt or
  status change that happens while the backfill runs is written by the live
  writer: to the ledger, and to links once stage 2 shadow writes are on.
- Before stage 4, a backfill may only add links with `attribution = backfill`
  and backfilled purchases. It never changes or deletes a `live` or
  `reconciled` link, a ledger row, a relationship or a transaction.
- The backfill's cutoff is the highest transaction ID and relationship ID it
  saw when it started (IDs, not timestamps, as in `TicketHistoryBackfill`).
  Records after the cutoff are the live writers' job. A re-run after stage 4
  only re-examines unresolved and previously skipped records.

### 8.3 Checkpoints and idempotency

**Contract.** The backfill follows the existing restartable pattern
(`fair-events/src/Services/TicketBackfill.php`,
`fair-audience/src/Services/TransactionParticipantRepair.php`):

- Its state lives in one option: status, cutoff, cursor, and counts per
  reason. The schema version is separate, so an unfinished backfill never
  blocks a schema migration.
- Work runs in bounded batches, in ID order. The cursor is saved after each
  batch.
- Every write is idempotent through a unique key: the provenance marker for
  purchases, (`signup_id`, `transaction_id`, `role`) for links. Repeating an
  interrupted batch therefore produces the same result.
- A purchase, its units and its links are written in one database
  transaction. Either all of them land or none do.
- When the cursor reaches the cutoff, a verification pass (§8.4) runs. The
  backfill is marked complete only when verification is clean, apart from
  reported unresolved records.

### 8.4 Verification gate

**Contract.** Before stage 4 or 5 switches authority on a site, a
verification report, available to administrators, must show for every event
date:

- Admission count from units and backfilled purchases = the count today's
  `EventTicketStatistics` reports (units + unbackfilled signups + legacy
  relationships).
- Revenue from paid links = the ledger-based revenue, after removing the
  differences this contract introduces on purpose: shared transactions
  (§5.4) and series passes (§7.2). The report lists each difference with its
  cause.
- No paid event-payment transaction is linked to nothing and also missing
  from the unresolved list.
- No purchase has more allocated than any of its transactions' totals.

Any difference outside those listed causes blocks cutover for that site.

### 8.5 Recovery

**Contract.**

- Source history (Audience ledger, relationships, participant-scope options,
  `signup.transaction_id`) is kept read-only until verification passes and a
  separate follow-up issue removes it. This migration never deletes it.
- **Before stage 4 cutover:** recovery means reverting to the previous plugin
  versions. The ledger is still authoritative. Backfilled links and purchases
  are inert to older code, except that backfilled purchases count as
  admissions. So stage 2 must make the legacy filters skip backfilled
  relationships in the same release that the backfill can first create them.
  An older Fair Audience that lacks this check would count them twice; the
  update order (§8.6) prevents that.
- **After stage 4 cutover:** the live writers write links first. Rolling
  back would lose payment history recorded only as links, so recovery is
  **forward repair**: fix the code, re-run the backfill for the affected
  range, reconcile what's left. Stage 4 keeps writing the ledger, so older
  Audience screens stay correct during a repair.
- Deactivating a plugin isn't a rollback. With Audience deactivated, the
  links, purchases and units stay as they were. Reactivating it must not
  change ticket counts or revenue (#2111 acceptance criterion).
- A database backup is required before the stage 3 backfill starts and
  before stage 4 cutover. The `DEPLOYMENT.md` upgrade notes for those stages
  must give the exact tables and options to export.

### 8.6 Supported versions and update order

**Contract.** Compatibility is gated by capability checks
(`method_exists()`/`class_exists()`, as `EventStatisticsController::is_available()`
does today), never by comparing version strings. Stage changesets declare a
version bump for every plugin whose code changed
([RELEASES.md](./RELEASES.md)).

| Combination                   | Must work from                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| Events alone                  | Stage 5: Statistics with tickets and capacity, revenue `unavailable`                                   |
| Events + Connector            | Stage 5: Statistics with revenue, no Audience                                                          |
| Events + Audience             | Every stage; revenue `unavailable`                                                                     |
| Events + Audience + Connector | Every stage                                                                                            |
| Newer Events + older Audience | Up to stage 3, the older Audience writing the ledger; the stage 4 activation refuses it (§8.12, §8.13) |
| Older Events + newer Audience | Every stage; Audience must skip writes that need the newer Events methods                              |

Update order for each stage release: **Connector first**, then **Events**,
then **Audience**. Events adds storage and readers before Audience changes
what it writes. The stages 3–5 upgrade notes must give the minimum versions
of each plugin, in the format of the existing `DEPLOYMENT.md` upgrade notes.
Versions are filled in when each stage is released. They aren't known yet.

### 8.7 Stage 2 storage and capabilities

**Implemented** (#2138, Fair Events DB `3.49.0`). Stage 2 adds storage and
capability checks only. The storage stays empty: nothing in the live flows
writes payment links yet, and every reader, lifecycle handler, permission,
notification and Audience ledger write is unchanged (§8.1). Stage 3
implements shadow writes for every live writer and turns them on before it
takes its cutoff (§8.8).

**Schema** (`fair-events/src/Database/Schema.php`, created by `dbDelta()` in
`Installer::create_tables()`; no data migration):

- `fair_events_signup_payment_links` (InnoDB): `id`, `signup_id`,
  `transaction_id` (not a foreign key), `role` (`charge`,
  `additional_charge`, `upgrade`, `legacy_refund_record`),
  `allocated_amount DECIMAL(10,2)`, `currency CHAR(3)`, `attribution`
  (`live`, `backfill`, `reconciled`), `evidence` (JSON `TEXT` with a `type`),
  `created_at` (the attempt's creation, copied from the transaction's
  `created_at` unless the writer gives one) and `recorded_at` (when the link
  was written). Unique key `idx_signup_transaction_role` (`signup_id`,
  `transaction_id`, `role`), which also serves purchase lookups; key
  `idx_transaction_id`.
- `fair_events_signups.legacy_event_participant_id`: nullable, unique
  (`idx_legacy_event_participant_id`). It is the provenance marker of §4.2:
  the relationship a backfilled purchase was created from. Ordinary
  purchases leave it null. It is a plain integer, so it survives Audience
  being deactivated, and the purchase's `participant_id` stays optional.

**Interfaces** (all in `fair-events/src/`):

| Class                                  | Use                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Services\PaymentLinks::write()`       | Adds one transaction's links atomically. Holds a named lock per transaction (`GET_LOCK`, `lock_name()`) and a database transaction, so concurrent writers can't exceed the total together. Returns `inserted`/`unchanged` counts, or a `WP_Error`.                                                                                                                                                                             |
| `PaymentLinks::write_in_transaction()` | The same inside a database transaction the caller opened (a purchase, its units and its links together, §8.3). The caller holds `acquire_lock()` until it commits, and rolls back on an error.                                                                                                                                                                                                                                 |
| `PaymentLinks::get_for_signup()`       | A purchase's links with each transaction's Connector status. `payment_information` is `unavailable` when the payment tables are missing (links still returned, never treated as 0); a deleted transaction has `transaction_missing`.                                                                                                                                                                                                  |
| `Services\PaymentLinkAllocation`       | The pure rules behind `write()`: field validation, `LineItemTotals` rounding compared in cents, a repeated identical link is `unchanged` (the stored row keeps its attribution and evidence), a different one is `payment_link_conflict` and refuses the whole set, and the sum never exceeds the total (`allocation_exceeds_total`).                                                                                          |
| `Models\SignupPaymentLink`             | Table access. Insert only: nothing updates or deletes a link, so a backfill can't change a `live` or `reconciled` one.                                                                                                                                                                                                                                                                                                         |
| `Services\PaymentHistoryCompatibility` | Capability checks, kept separate: `storage_available()` (DB `3.49.0` and the table exist), `purchase_provenance_available()`, `shadow_write_coverage()` (§8.8), `migration_verified()` (`fair_events_payment_history_migration` option status `verified`, set by stage 3), `ownership_cutover()` (the recorded stage 4 activation, §8.11, §8.13), `audience_lifecycle_available()` (§8.12), `payment_information_available()`. |

`write()` errors: `payment_links_unavailable` (schema not upgraded),
`payment_information_unavailable` (the payment tables are missing; an inactive Connector no longer matters, #2739),
`missing_transaction`, `payment_links_busy` (lock timeout),
`invalid_payment_transaction`, `invalid_payment_link` (with the `field`),
`duplicate_payment_link` (the same purchase and role twice in one set),
`payment_link_conflict`, `allocation_exceeds_total`,
`payment_link_unknown_purchase`, `payment_link_write_failed` (rolled back).
Nothing is written on any error.

**Admissions.** Both legacy filters skip a relationship that a purchase
names as its provenance, whatever that purchase's participant or status:
`EventTicketStatistics::get_relationships_without_signup()` when
`storage_available()`, and Audience's
`EventParticipantRepository::count_admissions_without_signup()` when the
active Events has `PaymentHistoryCompatibility::purchase_provenance_available()`.
The participant/date and ticket-type matching for ordinary purchases is
unchanged, and so is the activity attribution in Statistics. Audience
reports this support with `EventParticipantRepository::excludes_purchase_provenance()`.

**Starting the backfill.** `PaymentHistoryCompatibility::backfill_blockers()`
lists what stops stage 3 from starting: `storage_unavailable`,
`shadow_writes_incomplete`, `payment_information_unavailable` and
`audience_incompatible` (an active Audience without
`excludes_purchase_provenance()`, which would count backfilled
relationships twice, §8.5). Stage 3 must refuse to start while any is
listed. In stage 2 `shadow_writes_incomplete` is always listed; from §8.8
on it is listed until shadow writes record their coverage floors.

**Supported combinations at stage 2** (§8.6):

| Combination                   | Behaviour                                                                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Events + Audience + Connector | Unchanged. Storage exists and is empty.                                                                                                                     |
| Events + Audience             | Unchanged. `payment_information_available()` is false; `write()` refuses with `payment_information_unavailable`.                                            |
| Newer Events + older Audience | Works. Events' Statistics skips provenance relationships; the older Audience capacity filter doesn't, so the backfill is blocked (`audience_incompatible`). |
| Older Events + newer Audience | Works. Audience finds no `PaymentHistoryCompatibility` and runs its previous query, never reading the missing column.                                       |
| Events upgrade incomplete     | `storage_available()` is false until DB `3.49.0` is recorded and the table exists; both filters keep their previous queries.                                |

### 8.8 Stage 3 shadow writes

**Retired** (#2253, §8.19): what follows describes them as they ran up to
`build-2.2.0`.

**Implemented** (#2139, first of three pull requests; Fair Events DB
`3.50.0`). Every live payment writer records payment links, and Fair
Audience-only admissions get an Events purchase to link to, while the
ledger, relationships and every reader stay authoritative (§8.1, §8.2).
Nothing here changes a ledger row, relationship, transaction or existing
purchase, and nothing fires a hook.

**Attribution.** `Services\PaymentAttribution` decides a transaction's links
from the evidence of §6.1 only, so the shadow writer and the backfill reach
the same conclusion. It returns every link of the transaction, or none and
the §6.2 reason; `amount_mismatch` is a note on an attributed transaction.
Lookups go through `PaymentAttributionSources`
(`PaymentAttributionDatabase` on a site). The rules per source:

| Source                         | Purchase                                                                                                                                                             | Role and allocation                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fair-events-get-tickets`      | `signup_ids`, else `signup_id`, else the single purchase whose `transaction_id` is the transaction. A named purchase that doesn't exist: `no_evidence`.              | `charge`. One purchase: the total. Several: each its own `amount`, only when they add up (`allocation_mismatch`).                                |
| `fair-audience-signup`         | `event_participant_ids`, else `event_participant_id`, else the ledger; each confirmed by its ledger row, then the purchase naming the relationship as provenance.    | `charge`. Several: one identical line item each, else `allocation_mismatch`. A retry of a multi-occurrence purchase (G7): `allocation_mismatch`. |
| `fair-audience-activity-addon` | The purchase owning `ticket_id`; else the relationship's purchase; else the participant's single active purchase on the date. Otherwise `ambiguous_activity_charge`. | `additional_charge`, the total.                                                                                                                  |
| `fair-audience-series-upgrade` | The relationship's purchase, else the participant's single active purchase on the master date. Otherwise `ambiguous_upgrade`.                                        | `upgrade`, the total.                                                                                                                            |
| Anything else with ledger rows | Only one ledger row, whose relationship has a purchase. Otherwise `no_evidence`.                                                                                     | `charge`, the total.                                                                                                                             |

A transaction with `fee_payment_id`, or with no event source and no ledger
row, is out of scope. Ledger rows of different participants on one
transaction are `participant_relationship_conflict`. Refund-labelled ledger
rows are left to the backfill (§11).

**Shadow purchases.** `Services\ShadowPurchases` keeps one purchase in step
with a relationship that admits someone without an Events purchase: one
newer than the coverage floor that is `signed_up` and meets §4.1, or
`pending_payment` within its hold when its latest ledger charge comes from
Audience's purchase route (so a pending relationship that belongs to an
Events checkout never gets one). The purchase:

- names the relationship in `legacy_event_participant_id`, so both legacy
  filters skip it (§8.7) and the purchase's single unit counts instead;
- copies the participant's name and email, `ticket_type_id`, and the
  relationship's `created_at` converted to site time;
- follows the relationship: `signed_up` → `confirmed`; `pending_payment`
  within its hold → `pending_payment` with the same `payment_expires_at`;
  an expired hold or a deleted pending relationship → `expired`;
  `interested`, `collaborator` or a deleted confirmed relationship →
  `cancelled`. Its event date and ticket type follow moves and series
  upgrades, and its unit follows all of these;
- has the relationship's participant-scope activities and check-in copied
  onto its unit (§4.4). Activities are updated, never removed: a released
  hold lapses at its own `expires_at`;
- has `amount` = what its paid links allocate to it, or while nothing is
  paid, its latest charge attempt's allocation (§4.2);
- never has a `transaction_id`, so no Events payment handler, retry or
  confirmation email acts on it.

Because the unit carries those activities, Fair Audience's
`count_participant_scope_selections()` and Statistics'
participant-scope selections now also skip relationships named by
provenance. Audience reports this with
`EventParticipantRepository::excludes_provenance_activity_selections()`.

**Writers and the queue.** `Services\PaymentHistoryShadowWrites`:

- queues every transaction on `fair_payment_transaction_created`, with the
  relationships its metadata names;
- re-queues a transaction after the coverage floor, and the relationships
  its metadata and ledger name, on `fair_payment_status_changed`;
- does the queued work at `shutdown`, after every writer of the request:
  relationships first, then transactions, writing links with
  `attribution = live` through `PaymentLinks::write()`;
- sweeps every fifteen minutes (cron `fair_events_payment_history_shadow_work`)
  and after Audience's expiry cron for relationships out of step: new
  `signed_up` admissions without a purchase (organizers adding
  participants), purchases whose relationship changed or was deleted, and
  participant-scope activities missing from the unit.

Work lives in `fair_events_payment_shadow_work`, unique per (kind, source),
and is removed once it succeeds. A failed attempt (`failed`, with the error
code) or one whose evidence names no purchase yet (`unresolved`, with the
§6.2 reason) stays, and is retried after 2 minutes, doubling to at most a
day. Work queued inside a database transaction that its writer rolled back
is dropped with it. Outstanding work is a verification blocker
(`PaymentShadowWork::count_outstanding()`).

**Coverage.** `PaymentHistoryCompatibility::shadow_writes_supported()` needs
storage, DB `3.50.0` and a compatible Audience (both markers, or none
active). `PaymentHistoryShadowWrites::maybe_enable()` then records, once,
`shadow_writes` in `fair_events_payment_history_migration`: `enabled_at`
(UTC) and the highest transaction and relationship IDs at that moment. Up
to those floors history is the backfill's; after them it is the live
writers'. `shadow_write_coverage()` is true from then on, which clears the
`shadow_writes_incomplete` backfill blocker.

| Combination                               | Behaviour                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Events + Audience + Connector, both newer | Shadow writes on.                                                                                                                     |
| Newer Events + Audience older than this   | Shadow writes stay off (`audience_incompatible`): an older Audience would count copied activities twice.                              |
| Older Events + newer Audience             | Audience finds no provenance support and keeps its previous queries.                                                                  |
| Events without Audience                   | Shadow writes on for get-tickets; no relationship to mirror.                                                                          |
| Events + Audience without Connector       | Links can't be written (`payment_information_unavailable`); the work waits in the queue, and shadow purchases are still kept in step. |

### 8.9 Stage 3 backfill and verification

**Implemented** (#2139, second of three pull requests; Fair Events DB
`3.51.0`). `Services\PaymentHistoryBackfill` migrates history up to the
cutoffs, reports what it can't attribute, and verifies the result. It
changes no ledger row, relationship, participant-scope activity,
transaction, or `live` or `reconciled` link, and fires no hook. Ownership
and the Statistics readers don't change (§8.1).

**Starting.** An administrator runs a dry run, reviews it, confirms a
database backup and starts the backfill (`start_dry_run()`,
`start( array( 'backup_confirmed' => true ) )`). Both refuse while
`backfill_blockers()` lists anything, which now includes
`storage_unavailable` below DB `3.51.0`; the backfill also refuses without a
completed dry run over the same cutoffs (`dry_run_required`,
`dry_run_stale`) or a confirmed backup (`backup_required`). Nothing starts on
plugin upgrade. The Payment history page and its REST routes (§8.10) start
and follow it.

**Cutoffs.** The cutoffs are the shadow writes' coverage floors (§8.8), not
the highest IDs when the backfill starts (§8.2): records after the floors
are already the live writers', and leaving them to them means the backfill
never races a live writer over the same new record.

**Runs.** State lives in `fair_events_payment_history_migration`: `dry_run`
and `backfill`, each with its status, cutoffs, phase, cursor, counts and
last error, and the top-level `status`, which mirrors the backfill's
(`verified` makes `migration_verified()` true). Batches are serialized by a
named lock and run through the cron `fair_events_payment_history_backfill_batch`;
a failed batch keeps its cursor at the last record that succeeded and is
retried with a growing delay. A blocker that appears mid-run pauses the
backfill; the shadow work cron continues it once the blocker clears and
reschedules a run whose cron event was lost. The phases, in ID order:

1. **Admissions.** Each relationship is classified by
   `PaymentHistoryAdmissions` (§4.1, §4.3). A legacy admission gets its
   purchase through `ShadowPurchases::create_purchase()`, the shape shadow
   purchases have (§4.2), with its participant-scope activities copied
   onto its unit with their status and hold, its check-in unless
   `TicketHistoryBackfill` already placed it, and the links of the attempts
   its ledger names that are attributable now. All of it commits in one
   database transaction, under the relationship's lock and then each
   transaction's link lock in ascending order. `pending_payment`
   relationships are skipped and revisited. A generated occurrence's
   relationship covered by a whole-series pass on its master (a signed-up
   relationship or confirmed purchase of a whole-series type, bought before
   the occurrence's pass cutoff) is `duplicate_series_relationship`.
2. **Activities.** A relationship whose purchase names it as provenance has
   its activities copied onto that purchase's unit. Otherwise its
   activities stay at participant scope, because copying them without
   marking the read-only source row would count them twice in capacity:
   with exactly one ticket held there Statistics already assigns them to
   it; with zero or several they are `ambiguous_activity`.
3. **Transactions.** Every Connector transaction is attributed by
   `PaymentAttribution` and linked with `attribution = backfill`, or
   reported with its reason. `amount_mismatch` isn't reported for a
   backfilled or shadow purchase, whose amount comes from its links. Stored
   links that refuse the set (a different `live` or `reconciled` link, or
   no room under the total) are reported as `existing_link_conflict`, an
   addition to §6.2; nothing is changed.
4. **References.** A refund-labelled ledger row is reported as
   `unsupported_refund_record` and, when its relationship maps to one
   purchase, kept as a `legacy_refund_record` link with
   `allocated_amount = 0`, so it never uses up the transaction's total. A
   ledger row or purchase naming a deleted transaction is
   `missing_transaction`.
5. **Revisit** (backfill only). Signed-up relationships without a purchase
   are classified again, which admits checkouts that completed during the
   run, and open findings about attribution or activities are attributed
   again; a finding that resolves is marked `resolved`.
6. **Verify** (backfill only). `PaymentHistoryVerification` compares every
   event date and stores the result in
   `fair_events_payment_history_comparisons`, then runs the global checks.

**Dry run.** The same phases up to references, through the same rules:
`PaymentHistoryPlannedSources` lets `PaymentAttribution` see a planned
purchase (the negative relationship ID) for every relationship the backfill
would admit, so both reach the same conclusions. It writes no purchase,
unit, activity or link, only its own findings, and counts what it would
create, plus the paid totals per currency it would attribute and leave
unresolved. A new dry run replaces the previous dry run's findings.

**Findings** live in `fair_events_payment_history_findings`, one per
(mode, reason, source type, source ID): `transaction`, `relationship`,
`ledger_row`, `signup` or `link`, with the event date from immutable
metadata when there is one. A re-run refreshes a finding instead of adding
one. `amount_mismatch`, `multiple_paid_attempts` and
`unsupported_refund_record` are informational. `multiple_paid_attempts`
covers the `charge` and `upgrade` roles: several paid add-ons are separate
purchases of activities, not attempts.

**Verification report** (§8.4), per stored event date, so a whole-series
pass counts once on its master on both sides:

- **Admissions.** The source side counts confirmed units of ordinary
  purchases, confirmed purchases without units, and signed-up
  relationships by today's rule with provenance ignored. The target side is
  what Statistics counts now. The only allowed difference, `legacy_rule`,
  is a provenance purchase whose participant only had a failed or expired
  ordinary purchase there, which §4.1 admits and gap G3 hid.
- **Activity selections**, split the same way. Reported, never blocking.
- **Revenue** per currency and transaction: the ledger's paid transactions
  on signed-up relationships against paid link allocations. Allowed causes:
  `shared_transaction` (fully allocated across several purchases, §5.4),
  `legacy_refund_record` (§11), `unresolved` (an open finding lists it), and
  `not_in_ledger`: a paid link today's ledger reader can't reach, such as a
  purchase whose relationship isn't signed up or that Audience never
  recorded. That last cause is an addition to §8.4: such money was received,
  and stage 5 counts it. `moved_purchase` is another addition (#2236): see
  _Moved purchases_ below. Anything else is `unexpected` and blocks.
- `revenue_state` is `incomplete` when the date has unresolved money or an
  unallocated remainder (§7.1), else `available`. For a generated
  occurrence, `series_pass_revenue` is what today's Statistics adds there
  for passes: the difference §7.2 introduces at stage 5.

**Moved purchases** (#2236). An administrator's move
(`fair_events_signup_moved`) moves the purchase, its units and its links'
date, but `SignupHookBridge::handle_signup_moved()` leaves the Audience
relationship, and so its ledger rows, on the original date when the
participant has another active purchase there. The ledger then counts the
payment on the original date and the links on the new one: the original
date shows the full amount as old records and nothing as new ones, and the
new date shows `not_in_ledger`. Revenue follows the purchase's current
date, as the Events-owned Statistics query does; the transaction's metadata,
provider record, status, amount and currency are never rewritten, and the
ledger isn't repaired to agree. On the original date the difference is
`moved_purchase` only when all of these hold:

- the ledger counts the transaction there as a charge, with no refund row,
  and no link allocates any of it to a purchase on that date;
- its links (other than `legacy_refund_record`) allocate the whole
  transaction total, so it counts exactly once across the dates, and the
  global `allocation_exceeds_total` check still guards over-allocation;
- the transaction's immutable metadata `event_date_id` is that date. The
  editable Connector `event_date_id` column is never evidence, so a changed
  transaction date alone never explains a difference;
- no open finding lists it and no administrator decided it (those keep
  `unresolved` and `reconciled`).

A partly allocated, unlinked or otherwise unexplained difference still
blocks. The rule is read-only: re-running verification or the backfill
writes no links, purchases or units for it.

To confirm a site's case before relying on it (read-only, after a backup):

```sql
-- The transaction, its immutable metadata and its links' purchases now.
SELECT t.id, t.status, t.amount, t.currency, t.event_date_id AS column_date,
       JSON_EXTRACT(t.metadata, '$.event_date_id') AS metadata_date,
       lk.signup_id, lk.role, lk.allocated_amount, s.event_date_id AS purchase_date
FROM wp_fair_payment_transactions t
LEFT JOIN wp_fair_events_signup_payment_links lk ON lk.transaction_id = t.id
LEFT JOIN wp_fair_events_signups s ON s.id = lk.signup_id
WHERE t.id = <transaction>;
-- Where the ledger counts it, and whether another purchase keeps that relationship.
SELECT ep.id, ep.event_date_id, ep.participant_id, ep.label, l.kind
FROM wp_fair_audience_event_participant_transactions l
JOIN wp_fair_audience_event_participants ep ON ep.id = l.event_participant_id
WHERE l.transaction_id = <transaction>;
```

Then run `verify()` (`POST /backfill/verify`) and check that the original
date lists the transaction as `moved_purchase`, the new date as
`not_in_ledger`, and neither blocks. If the links aren't complete or don't
point at the moved purchase, the stored associations are defective and need
their own repair; this rule doesn't apply.

The global checks block on: a blocking date (`unexpected_differences`),
outstanding shadow work (`shadow_work_outstanding`), a transaction
allocated beyond its total (`allocation_exceeds_total`), and a paid event
payment (a recognised source or a ledger row, not a participant fee) with
no link and no open finding (`unlisted_paid_transactions`). They also
record `multiple_paid_attempts`, `currency_mismatch` and links naming
deleted transactions. The backfill ends `verified` or
`verification_failed`; `verify()` runs the report again.

### 8.10 Stage 3 reconciliation

**Implemented** (#2139, third of three pull requests; Fair Events DB
`3.52.0`). Administrators decide on what the backfill reported, as §6.3
requires. Ownership and the Statistics readers still don't change (§8.1).

**Interfaces.** `API\PaymentHistoryController` registers, under
`fair-events/v1/payment-history`, every route behind `manage_options` (401
logged out, 403 without it):

| Route                              | Use                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /`                            | `PaymentHistoryBackfill::status()`, plus `reconciliation_available` and finding counts per status.                                               |
| `POST /dry-run`, `/backfill`       | Start a dry run, or the backfill with `backup_confirmed`. Refusals are 409 (400 for `backup_required`).                                          |
| `POST /backfill/resume`, `/verify` | Continue a paused backfill; verify a finished one again.                                                                                         |
| `GET /comparisons`                 | The verification report, blocking dates first, then incomplete revenue.                                                                          |
| `GET /findings`                    | Findings by `mode`, `status` (`open`, `decided`, `resolved`, `all`), `reason`, `event_date_id`, source, `transaction_status` and `payment_mode`. |
| `GET /findings/{id}`               | The finding with its transaction, links, remaining balance, suggested purchases and audit trail.                                                 |
| `POST /findings/{id}/links`        | Link the finding's transaction: `links` (`signup_id`, `role`, `allocated_amount`), `note`, `expected_link_ids`.                                  |
| `POST /findings/{id}/review`       | Mark the finding reviewed with a `note`.                                                                                                         |
| `DELETE /links/{id}`               | Remove a reconciled link: `note`, `expected_link_ids`.                                                                                           |
| `GET /purchases`, `GET /audit`     | Purchase search by number, name or email; audit records, newest first.                                                                           |

`Services\PaymentHistoryReconciliation` holds the rules:

- Only backfill findings are reconciled; a dry run's are replaced by the
  next dry run (`finding_not_reconcilable`). Linking applies to transaction
  findings whose evidence named no purchase, several, or didn't add up:
  `no_evidence`, `allocation_mismatch`, `ambiguous_activity_charge`,
  `ambiguous_upgrade`, `participant_relationship_conflict`,
  `existing_link_conflict`. Any open finding can be marked reviewed,
  informational ones included.
- Links are written with `attribution = reconciled` through
  `PaymentLinks::write_in_transaction()`, so §5.1 holds: the total is never
  exceeded, and a set conflicting with stored links is refused. Roles are
  `charge`, `additional_charge` and `upgrade`. Identifying hints from the
  transaction (metadata, editable columns, the registrations it names) only
  suggest purchases (§6.1); the administrator chooses.
- Each action runs under the transaction's link lock, in one database
  transaction with the finding change and an audit record. It is refused as
  `reconciliation_stale` (409) when the finding is no longer open or the
  transaction's link IDs differ from `expected_link_ids`, so a concurrent
  decision is never overwritten. A note is required.
- Linking marks every open linkable finding of the transaction
  `reconciled`; reviewing marks the finding `reviewed`. Removing the last
  reconciled link of a transaction opens its reconciled findings again.
  `SignupPaymentLink::delete_reconciled()` is the only deletion of a link,
  and refuses `live` and `backfill` ones.
- Afterwards the affected purchases' amounts follow their links (§4.2), the
  affected event dates are compared again, and a finished backfill is
  verified again.

**Re-runs.** `PaymentHistoryFinding::record()` never reopens a `reconciled`
or `reviewed` finding, and the backfill skips a transaction with a
reconciled link or a decided finding (`transaction_reconciled`), so a
re-run neither changes nor re-reports an administrator's decision. A
reviewed transaction stays unlinked even if later evidence would attribute
it: a review can't be undone yet. Undoing one is left for a follow-up.

**Verification** treats a decided transaction as explained: its revenue
difference has the cause `reconciled`, an addition to §8.4's causes, and a
paid transaction with a decided finding isn't `unlisted_paid_transactions`.
A reviewed finding doesn't make revenue `incomplete` (§7.1): the
administrator decided the money belongs to no purchase.

**Transaction filters** (#2219). `transaction_status` (a list of Connector
statuses, any of which matches: `draft`, `pending_payment`, `open`,
`pending`, `authorized`, `paid`, `failed`, `canceled`, `expired`,
`refunded`, `charged_back`) and `payment_mode` (`all`, `test`, `live`) read
the finding's transaction as it is now in Connector (`status`, `testmode`),
not a snapshot from the run, and are independent of the run's `mode`. The
transaction is the one reconciliation uses: the source of a transaction
finding, otherwise `detail.transaction_id`. No status and `all` mode, the
defaults, list every finding; an active filter matches only findings whose
transaction exists and satisfies it, and matches nothing while Connector's
transactions can't be read. Totals and pages follow every filter; the
reason and event counts still follow only run and status.

**Audit.** `fair_events_payment_history_audit` (`Models\PaymentHistoryAudit`)
is append-only: `action` (`link`, `unlink`, `review`), `finding_id`,
`reason`, `transaction_id`, `user_id`, `note`, `before_state` and
`after_state` (the finding status and the transaction's links, JSON) and
`created_at` (UTC).

**Page.** Fair Events → Payment history (`src/Admin/payment-history/`,
listed once payment link storage exists, `manage_options`) shows the
migration's progress and blockers with its controls, the verification
report, and the findings filtered by run, status, reason, event, payment
status and payment mode. A
finding's dialog names the payment, its amount and status, the purchases
already linked and the balance left, and collects the allocation and the
note. Starting the migration is confirmed with the backup tables named.

### 8.11 Stage 4 lifecycle: get-tickets

**Implemented** (#2140, first of three pull requests; no schema change).
`Services\PurchaseLifecycle` makes the get-tickets flows write and read
payment links as the authority. It runs only once the cutover is active,
which an administrator switches on (§8.13); until then every flow behaves as
in §8.8. Fair Audience's routes
(its purchase route, add-ons and series upgrades) moved onto the same service
in the second pull request (§8.12).

**The gate.** `PaymentHistoryCompatibility::ownership_cutover()` is true
when the option `fair_events_payment_history_cutover` holds an activation
with an `activated_at` and the links storage and work queue exist (DB
`3.50.0`). The option is separate from the backfill's state and `status`,
which the backfill and shadow writes rewrite as they run: a later
`verification_failed` doesn't clear it, so authority never moves back to the
ledger (§8.5). Only the activation (§8.13) writes it.

**Writes.**

- A checkout's attempt is linked (`attribution = live`, through
  `PaymentAttribution` as in §8.8) right after the transaction exists and
  before the signup hooks run or the payment starts, so Fair Audience
  projects only what Events has recorded. When the links can't be written
  the buyer gets a 503 (`payment_not_recorded`) and nothing is charged; the
  same idempotency key continues the checkout with the same transaction.
- A retry links its new attempt before the purchases move to it, so a
  purchase never points at an attempt missing from its history.
- `fair_events_signups.transaction_id` keeps meaning "latest attempt"
  (§5.1). Retry and "Cancel and start over" resolve the purchases whose
  latest attempt is the transaction from its links
  (`current_signup_ids()`); an attempt without links (one the backfill left
  unresolved) falls back to its metadata.
- Free purchases, holds and their expiry are unchanged: they have no
  attempt to link.

**Notifications** (`Hooks\PaymentHooks` delegates to the service).

- **Paid:** the purchases are the attempt's `charge` links, whichever
  attempt is each purchase's latest, so a late payment for a superseded
  attempt confirms its purchase (§5.5). A purchase that is already
  confirmed is left alone, so a replayed or concurrent notification
  confirms and announces once. The capacity recheck and over-capacity flags
  of a lapsed hold are unchanged. When an attempt has no links yet they are
  written first; when that fails the notification is queued (work kind
  `payment`) and applied again by the retry cron. More than one paid
  attempt for a purchase records the backfill's `multiple_paid_attempts`
  finding; every paid attempt counts.
- **Failed, cancelled, expired:** only purchases whose latest attempt it is,
  and only while they await payment. A delayed failure never undoes a
  confirmation or touches a newer attempt.
- **Announcing:** `fair_events_signup_confirmed` fires after the
  confirmation committed. The request that confirmed the purchase queues a
  `confirmation` work row first and removes it after the hook ran; when the
  request dies in between, the retry cron announces it five minutes later.
  Delivery is at least once: a request that dies after the hook but before
  removing the row is announced twice.

**Queue.** The lifecycle's rows share `fair_events_payment_shadow_work`
(kinds `payment` and `confirmation`), its retry delays and its
verification blocker. After the cutover the cron keeps running them even
if shadow writes lose coverage (an older Fair Audience installed later),
and still skips the shadow work then.

**Readers.** The callback page and payment-state route read the purchases
by their latest attempt (`get_all_by_transaction_id()`) until the stage 5
readers are active; from then on they read the attempt's own links (§8.15).

### 8.12 Stage 4 lifecycle: Fair Audience routes

**Implemented** (#2140, second of three pull requests; no schema change).
Fair Audience's purchase route (`POST fair-audience/v1/event-signup`, its
multi-occurrence variant and its retry), activity add-ons and their retry,
and series upgrades run through `Services\PurchaseLifecycle` once the
cutover is active. Until then every route behaves as in §8.8.

**Capability.** Fair Audience reports it with
`FairAudience\Services\EventsLifecycle::supports_purchase_lifecycle()`;
Events reads it in `PaymentHistoryCompatibility::audience_lifecycle_available()`
(true without Audience). Events applies the Audience sources only when it is
true (`PurchaseLifecycle::handles_audience_sources()`), and Audience leaves
them to Events only when that is true, so a mismatched pair keeps the
previous behaviour on both sides. An older Audience after activation is
**not supported** (#2140 decision): it would keep confirming its own
relationships, which Events no longer follows. The activation refuses to run
while `audience_lifecycle_available()` is false (§8.13), and `DEPLOYMENT.md`
gives the update order and recovery for it. This narrows §8.6's "newer
Events + older Audience: every stage" for stage 4.

**Writes.**

- Each route records its attempt (`PurchaseLifecycle::record_attempt()`)
  after the transaction and its ledger rows exist and before the buyer is
  sent to pay. A new Audience checkout gets its purchase first: the
  relationships the metadata names are synced as shadow purchases (§8.8)
  with no coverage floor, since the backfill is over. When recording fails
  the buyer gets a 503 (`payment_not_recorded`), the add-on's holds are
  released and nothing is charged: the transaction stays a draft that never
  reached the provider.
- A retry of a checkout for several occurrences now names every
  relationship (`event_participant_ids`) and holds them all again, so the
  attempt is linked to the whole purchase set instead of being reported as
  `allocation_mismatch` (gap G7). A set with a registration that is gone or
  already paid can't be retried (409 `retry_unavailable`); the buyer signs
  up again.
- **Upgrade price** (§5.6, gap G4): the series price minus the paid
  allocations of the purchase the relationship represents
  (`PurchaseLifecycle::upgrade_credit()`, all roles but
  `legacy_refund_record`, in the site currency), not the relationship's
  `get_net_paid()`. A relationship with no single purchase can't be upgraded
  online (409 `upgrade_unavailable`). An upgrade with nothing left to pay
  changes the purchase's ticket type at once.
- The ledger is still written at creation, as before (§8.1).

**Notifications.** `Hooks\PaymentHooks` hands the paid notification to the
lifecycle, which resolves the purchases from the attempt's links (writing
them first when missing, queued as `payment` work when that fails) and makes
each change once, under the transaction's link lock:

| Source                         | Change in Events                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fair-audience-signup`         | Each linked purchase confirmed (`charge`), with the capacity recheck of §8.11. A late payment confirms an expired purchase.                                        |
| `fair-audience-activity-addon` | The activities confirmed on the purchase's ticket: the one the add-on names, else the buyer's ticket of that purchase, else its first. A lapsed hold is rechecked. |
| `fair-audience-series-upgrade` | The purchase and its active tickets get the whole-series ticket type. The original `charge` link stays.                                                            |

More than one paid `charge` or `upgrade` attempt is reported as
`multiple_paid_attempts`, as in §8.11. Audience's own paid handlers for these
sources return early. Failed notifications change nothing in Events: the
purchase follows its relationship's hold, as before. A delayed failure of an
add-on attempt leaves the holds alone when a newer attempt for some of the
same activities on the same purchase is still open or paid
(`PurchaseLifecycle::addon_attempt_superseded()`).

**Projection.** After the change commits, Events fires
`fair_events_purchase_payment_applied( $transaction, { source, role, signups } )`
and Audience follows it (`PaymentHooks::project_payment_applied()`): the
relationship becomes `signed_up` (recreated when the expiry cron removed it
before a late payment), a participant-scope add-on is confirmed at
participant scope, an upgrade sets the relationship's ticket type, the ledger
row is written, and the same emails go out. A `projection` work row
(`fair_events_payment_shadow_work`, keyed by transaction) is queued before
the hook and removed after it, so the retry cron finishes a request that
stopped in between, at least once.

**Shadow purchases after the cutover.** A sync never reverses the lifecycle:
a confirmed purchase stays confirmed while its relationship still awaits
payment or is gone, and a purchase with a paid `upgrade` link keeps its
ticket type. The sweep no longer lists those as out of step. Organizer
changes (relabelling, moves) are followed as before; removing a participant
who holds a ticket is refused in Audience, so a deleted relationship never
cancels a paid purchase.

**Readers.** Unchanged in stage 4. Statistics, the participant detail and
the resume flow read the ledger and relationships, which the projection
keeps in step, until the stage 5 readers are active (§8.14, §8.15).

### 8.13 Stage 4 activation

**Implemented** (#2140, third of three pull requests; no schema change).
`Services\PaymentHistoryCutover` switches payment authority to Events
(§8.1 stage 4). Nothing switches it on upgrade or when readiness first
passes: an administrator does, on the Payment history page.

**Blockers.** `PaymentHistoryCutover::blockers()` lists what stops the
activation, which refuses while any is listed (409 `cutover_blocked` with the
codes):

| Code                              | Condition                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `storage_unavailable`             | Fair Events is below DB `3.52.0` (the audit records the activation)                            |
| `migration_unverified`            | `migration_verified()` is false: the backfill hasn't finished with a clean verification (§8.9) |
| `shadow_writes_incomplete`        | Shadow writes don't cover the live writers (§8.8)                                              |
| `payment_information_unavailable` | Connector's transactions can't be read                                                         |
| `audience_incompatible`           | An active Audience doesn't skip provenance relationships (§8.7)                                |
| `audience_lifecycle_unavailable`  | An active Audience without the purchase lifecycle (§8.12)                                      |
| `shadow_work_outstanding`         | Shadow or lifecycle work is still queued in `fair_events_payment_shadow_work`                  |

**Activation** (`activate( array( 'backup_confirmed' => true ) )`, or `POST
fair-events/v1/payment-history/cutover` behind `manage_options`):

- Without `backup_confirmed` it is refused (400 `backup_required`); a second
  activation is `cutover_active` (409).
- It takes its own named lock and the backfill's batch lock
  (`PaymentHistoryBackfill::lock_name()`), so no other activation, backfill
  batch or verification pass runs under it (`cutover_busy` after five
  seconds). Under the locks it reads the stored activation from the database
  again, rechecks every blocker and runs the verification's global checks
  (`PaymentHistoryVerification::global_checks()`) again. Any blocker there
  is `verification_stale` (409, `verification_blockers`): the administrator
  verifies again first.
- It then writes, in one database transaction, an audit record
  (`action = activate`, `reason = ownership_cutover`, the activation in
  `after_state`) and the option `fair_events_payment_history_cutover`:
  `activated_at`, `user_id`, `backup_confirmed_at`, `reference` (the
  verification it relied on, `backfill-verification:<checked_at>`),
  `verification` (that check's time, the recheck's, the cutoffs, the
  comparison summary and the finding counts) and `audit_id`. Afterwards
  `fair_events_payment_history_cutover_activated` fires.
- Requests that read the gate before it changed finish on the stage 3 path.
  Their attempts are still linked: shadow writes keep running after the
  cutover, and a paid notification arriving after it writes missing links
  first (§8.11).

**After the activation.** Nothing undoes it: not a later
`verification_failed`, a backfill re-run, or deactivating and reactivating a
plugin. `PaymentHistoryCutover::status()` (`cutover` in the page's `GET /`)
reports the activation with the administrator's name, the queued work by
kind and status, and what needs forward repair:
`audience_lifecycle_unavailable` (an older Audience was installed: update
it), `payment_information_unavailable`, `verification_failed`, and
`storage_unavailable` (Fair Events rolled back below the storage the gate
needs, which turns the gate off until it is upgraded again). Recovery is
forward repair (§8.5): fix the code or plugin versions, let the retry cron
finish the queued work, re-run the backfill for the affected range and
reconcile what's left. Restoring the backup loses every payment recorded
only as links since the activation.

**Page.** Fair Events → Payment history shows a Payment records card once a
backfill exists. Before the activation it explains what the switch changes,
lists the blockers and offers the switch, confirmed in a dialog that names
the tables to back up, says nothing is charged, refunded or emailed and that
it can't be undone, and needs the backup confirmed. Afterwards it shows who
switched and when, the issues, and the work waiting to be retried.

### 8.14 Stage 5 statistics readers

**Implemented** (#2141, first of two pull requests; no schema change).
`Services\PaymentHistoryReaders` switches Statistics, ticket counts and
capacity to what Fair Events owns (§8.1 stage 5), and
`Services\PurchasePaymentHistory` is the shared reader of purchase payments.
Purchase details, the participant's payment history, Connector's
transaction view and notifications moved onto it in the second pull request
(§8.15).

**The gate.** `PaymentHistoryReaders::active()` is true when the option
`fair_events_payment_history_readers` holds an activation with an
`activated_at` and the links storage exists. Like the stage 4 activation it
is apart from the backfill's state: a later `verification_failed`, a missing
plugin or a new finding never clears it, so the Audience readers are never
silently restored (§8.5). Two things write it:

- **An administrator** (`activate()`, or `POST
fair-events/v1/payment-history/readers` behind `manage_options`; 401/403
  otherwise). It refuses while `blockers()` lists anything (409
  `readers_blocked` with the codes): `storage_unavailable` (below DB
  `3.52.0`), `ownership_cutover_inactive` (§8.13), `migration_unverified`,
  `verification_before_cutover` (the backfill's last verification ran before
  the stage 4 activation, so it doesn't cover what the lifecycle wrote since),
  `payment_information_unavailable`, `shadow_work_outstanding`, and
  `relationship_admissions`: stored dates where today's Statistics counts a
  signed-up relationship with no purchase by the participant and none naming
  it as provenance, the admissions the Events readers would drop. A
  relationship reported as `duplicate_series_relationship` is explained: its
  pass counts there. That and the stored comparisons (revenue from paid
  links against the ledger, §8.9) are the stage 5 comparisons. Under the
  stage 4 activation lock and the backfill's batch lock it rereads the
  option, rechecks every blocker and the verification's global checks
  (`verification_stale` with `verification_blockers` when they fail), then
  writes an audit record (`action = activate`, `reason = reader_cutover`) and
  the option (`activated_at`, `user_id`, `reference`, `verification`,
  `audit_id`) in one database transaction, and fires
  `fair_events_payment_history_readers_activated`. A second activation is
  `readers_active` (409). No backup is asked for: nothing but the option
  changes.
- **A site without source history** (`maybe_activate_without_history()`, on
  the shadow work cron and whenever Statistics checks its availability):
  no Fair Audience plugin or tables, shadow writes cover the live writers,
  and every purchase with a `transaction_id` has a link. It records
  `reason = no_source_history` once, with `add_option()`, so a fresh
  Events-only site gets Statistics with no migration and without Connector,
  and installing Fair Audience later doesn't switch it back.

**Readers after the activation.**

- `EventTicketStatistics` counts ticket units and unbackfilled confirmed
  purchases only. Relationships without a purchase and participant-scope
  activities are no longer read, so §4.4's ambiguous activities stay findings
  and are no longer in "tickets without activity assignment".
- `TicketCapacity` no longer applies `fair_events_capacity_legacy_admissions`
  and `fair_events_capacity_legacy_activity_selections`. The filters stay
  registered for the pre-activation path (§3.5).
- `EventStatisticsController` is registered when the readers are active or,
  before that, while Fair Audience provides the ledger readers (G9). Both
  namespaces and the history windows are unchanged.

**Revenue** (`PurchasePaymentHistory::event_date_revenue()`, §7):

- The sum of `allocated_amount` over the date's purchases' links whose
  transaction is `paid` in Connector, `legacy_refund_record` excluded, in the
  site currency; other currencies are listed in `excluded_currencies`.
  Every paid attempt counts (§5.5).
- `revenue_state`: `unavailable` when Connector's transactions can't be read
  (`total_sales_amount` and every `amount_series` point null);
  `incomplete` when a paid transaction linked to the date has an unallocated
  remainder, an open non-informational backfill finding names the date, or a
  paid event payment whose immutable `metadata.event_date_id` is the date has
  no link and no finding; `available` otherwise. `unresolved_payments`
  counts those payments once each and `reconciliation_url` links to Payment
  history.
- A whole-series purchase counts on its master. A generated occurrence
  reports `series_pass_revenue`: the paid allocations of the master's
  confirmed whole-series purchases bought before its pass cutoff, as ticket
  counts apply them. It isn't in the occurrence's total (§7.2).
- The chart dates each paid link by its `created_at`, the attempt's creation
  (§7.3).
- `payment_readers` says which readers answered (`events` or `audience`).
  Before the activation the ledger path also reports `revenue_state`:
  `unavailable` without Connector, otherwise `available`.

`PurchasePaymentHistory::for_signups()` returns every link of the purchases
(every role and attempt, oldest first) with its transaction as Connector has
it now, and `purchases_for_transactions()` the purchases each transaction is
linked to. Neither reads editable transaction columns, an email or
`signup.transaction_id`.

**Supported combinations after the activation** (§8.6):

| Combination                   | Statistics                                                          |
| ----------------------------- | ------------------------------------------------------------------- |
| Events alone                  | Tickets, activities and capacity; revenue `unavailable`             |
| Events + Connector            | Everything, no Audience needed                                      |
| Events + Audience             | Tickets, activities and capacity from Events; revenue `unavailable` |
| Events + Audience + Connector | Everything; Audience is not read                                    |

Before the activation, Statistics still needs Fair Audience as in §3.4.

### 8.15 Stage 5 purchase readers and completion

**Implemented** (#2141, second of two pull requests; no schema change).
Every remaining reader of purchase payments follows the same gate as
Statistics, `PaymentHistoryReaders::active()` (§8.14), and reads
`Services\PurchasePaymentHistory`. Before the activation each reader behaves
as before; afterwards none of them reads the Audience ledger, an editable
transaction column, a matching email or `signup.transaction_id` to decide
which purchase a payment belongs to.

**Readers after the activation.**

| Reader (§3.4)                                  | After the activation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Statistics, ticket statistics, capacity        | §8.14.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET fair-events/v1/get-tickets` (signup list) | Each purchase gains `payment_history`: `payment_information`, `currency`, `paid_amount` (the purchase's paid allocations in the site currency, null when unavailable) and `payments`, every link from `for_signups()` with `latest` marking the purchase's latest attempt. `transaction_id` keeps meaning the latest attempt (§5.1). `payment_history` is null before the activation.                                                                                                                                                     |
| Manage Event: Finance                          | The general list is unchanged: Connector transactions by their editable `event_date_id`, with totals (#2141 decision). A **Purchase payments** section follows, from the list above: every attempt of the date's purchases, its role and status, this purchase's share of a shared payment, and whether it counts as revenue.                                                                                                                                                                                                             |
| Signup block callback and payment state        | `PurchasePaymentHistory::signups_for_transaction()`: the attempt's `charge` links, so a buyer returning from a superseded attempt sees its own purchase. An attempt without links, and the cookie session (which only follows a purchase's latest attempt), behave as before.                                                                                                                                                                                                                                                             |
| Retry and cancel                               | Unchanged since stage 4 (§8.11): the purchases whose latest attempt it is, from links.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Participant detail (Fair Audience)             | `GET fair-audience/v1/participants/{id}/activity` reports `payment_readers` (`events` or `audience`). With `events` it adds `purchases` from `participant_purchases()`: the purchases the participant made **as the purchaser** (the purchase's participant or a ticket's purchaser), each with every payment and its paid amount. Tickets the participant only holds aren't listed, and the per-event `transaction_id`/`transaction_status` from the ledger are null; the page shows a Purchases card instead of the Transaction column. |
| Connector transaction view                     | `GET fair-payments-connector/v1/transactions/{id}` adds `purchases` from the new filter `fair_payment_prepare_purchases( null, $transaction_id )`. Fair Events answers it from `transaction_purchases()`: each linked purchase, its date, role and allocation. Null when no plugin answers (before the activation, or an older Fair Events); the page then shows no Purchases card. The editable event and participant fields are unchanged.                                                                                              |
| Connector notifications                        | Fair Audience's `enrich_notification_context()` resolves the purchases from the transaction's links (`EventsPaymentReaders::transaction_purchases()`): the event, the purchaser, the purchase's ticket type and its tickets' activities. The discount labels use the same fields. Fee payments are unchanged.                                                                                                                                                                                                                             |
| Audience upgrade price                         | Unchanged since stage 4: the purchase's paid allocations (§8.12).                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Audience resume and retry                      | Unchanged: they continue an unpaid attempt of Fair Audience's own route from its registration, and every attempt they create is linked first (§8.12). They don't attribute history.                                                                                                                                                                                                                                                                                                                                                       |
| Purchase confirmation emails                   | Unchanged: they read the purchase, its units and activities, which Fair Events owns.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Fair Audience checks the Events readers by capability
(`FairAudience\Services\EventsPaymentReaders::active()`: the classes and
methods exist and the activation is recorded), so an older Fair Events keeps
the ledger readers. Participant fee payments and every unrelated Audience
feature are untouched.

**Supported combinations after the activation** (§8.6), in addition to
§8.14. Since #2739 Fair Events reads the shared payment tables itself, so a
combination without Connector has the same payment information as with it, and
`payment_information` is `unavailable` only when those tables are missing:

| Combination                   | Purchase payments                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Events alone                  | The links are listed with `payment_information` `unavailable`, no status and no paid amount; the Finance tab is hidden. |
| Events + Connector            | Everything except the participant detail and notification enrichment, which are Fair Audience's.                        |
| Events + Audience             | The participant's purchases are listed; amounts paid are unavailable.                                                   |
| Events + Audience + Connector | Everything; the ledger isn't read.                                                                                      |
| Older Connector               | No Purchases card on the transaction view; everything else as above.                                                    |
| Older Audience                | The participant detail and notifications keep the ledger (not supported after stage 4, §8.12).                          |

**Final verification** (the migration is complete on a site when all hold):

1. Payment history shows the stage 4 switch and the Statistics switch, with
   no outstanding work and no open finding other than informational ones.
2. For a sample of dates (a paid single purchase, a retried purchase, a
   payment shared by several dates, a series pass and its occurrences),
   Statistics revenue equals the sum of the counted shares in the date's
   Purchase payments section, minus pass revenue on occurrences (§7.2).
3. The Connector view of a shared payment lists every purchase, and the
   shares add up to its total.
4. A purchaser's participant detail lists the same attempts as the Finance
   section.
5. Deactivating and reactivating Fair Audience leaves Statistics, the
   get-tickets payment history and the Connector purchases unchanged.

**Update order.** Fair Payments Connector first (it adds the filter), then
Fair Events, then Fair Audience. Each newer plugin works next to an older
one through capability checks; only the stage 4 rule about an older Fair
Audience after that switch applies (§8.12).

**Recovery.** Forward repair, as for §8.14: nothing switches the readers
back, so fix the links (backfill re-run for the range, reconciliation)
rather than the readers. Rolling Fair Events back below this release only
removes the new fields and sections; the stored links and the ledger, which
stage 4 still writes, are untouched. Source history (ledger, relationships,
participant-scope activities, `signup.transaction_id`) is kept. Deleting it
is outside this migration and needs a separate follow-up issue (§8.5, §11).

### 8.16 Permanent ownership

**Implemented** (#2251; no schema change). The runtime no longer chooses
between old and new ownership: what §8.11–§8.15 do after their activations
is what every site does, whether or not an activation is recorded.

- **Lifecycle.** `PurchaseLifecycle::active()` is always true. Fair Events'
  paid and failed notifications always go through `handle_paid()` and
  `handle_failed()`; the metadata-based path and
  `EventSignup::resolve_signup_ids_from_transaction()` are no longer used by
  Fair Events' own notifications. `current_signup_ids()` (retry, cancel,
  failure) and `signups_for_transaction()` (buyer callback, payment state)
  read links only: an attempt without links names no purchase, and the caller
  refuses the operation (409 for retry and cancel) rather than falling back to
  metadata or `signup.transaction_id`.
- **Fair Audience routes.** `EventsLifecycle::record_attempt()`,
  `upgrade_credit()` and `upgrade_without_payment()` return a 503
  `payment_not_recorded` error (reason `events_lifecycle_unavailable`) when
  Fair Events is inactive or lacks the lifecycle, instead of the old
  Audience-only behaviour. The upgrade price never falls back to the ledger.
  Fair Audience no longer confirms its own paid signups, add-ons or series
  upgrades (`PaymentHooks::handle_signup_paid()`,
  `handle_activities_added_paid()`, `handle_series_upgrade_paid()` are
  removed): Fair Events applies them and Fair Audience projects what it
  committed (§8.12). Failure handling (emails, add-on hold release) is
  unchanged.
- **Admissions and capacity.** `TicketCapacity` no longer applies
  `fair_events_capacity_legacy_admissions` or
  `fair_events_capacity_legacy_activity_selections`, and Fair Audience no
  longer registers them. A relationship without a purchase, and a
  participant-scope activity, take no place and aren't counted in
  Statistics. Fair Audience's capability markers
  (`excludes_purchase_provenance()`,
  `excludes_provenance_activity_selections()`) stay true. A free signup on
  Fair Audience's purchase route gets its purchase at once
  (`EventsLifecycle::record_signup()` → `PurchaseLifecycle::record_relationship()`),
  and so does the registration a series upgrade resolves, so neither waits
  for the shadow writer's sweep. An organizer-added relationship still
  reached Fair Events through that sweep, as on reader-activated sites since
  §8.14; since #2253 it is queued by the change itself (§8.19). A pending relationship of a
  `multiple_instances` checkout now qualifies for its own purchase even
  though the participant's other occurrences hold purchases of the same
  ticket type (`ShadowPurchases::qualifies()`); before, the attempt of a
  checkout for several occurrences couldn't be recorded.
- **Statistics.** The route is always registered and reads
  `PurchasePaymentHistory::event_date_revenue()`. `payment_readers` and
  `tickets_without_activity_assignment` are dropped from the response, and
  the Statistics page no longer shows the participant-scope activities
  notice. `EventStatisticsController::is_available()` and
  `legacy_available()` are removed.
- **Purchase readers.** The get-tickets list always carries
  `payment_history`; Connector's transaction view always gets `purchases`.
  The participant detail always lists `purchases` (empty, with
  `payment_information` `unavailable`, without Fair Events' readers) and its
  events no longer carry `transaction_id`/`transaction_status` from the
  ledger; `payment_readers` is dropped. Notification enrichment names nothing
  without Fair Events' readers. The Finance tab's Purchase payments section is
  shown to administrators (`purchasePaymentsAvailable`).
- **Shadow writes.** A shadow purchase sync always treats the lifecycle as
  authoritative (`ShadowPurchases::target_state()` lost its pre-cutover
  mode), and the retry cron runs the lifecycle's queued work whenever the
  work queue exists.

The stage 4 and stage 5 activations stay recorded but are no longer shown or
read: the migration tooling is retired (§8.18). Historical synchronization
(#2253, §8.19), the Audience ledger (#2254, §8.20) and the storage removal
(#2254, §8.21) are separate. A site that never
completed the migration can't upgrade directly to this release: Fair Events
and Fair Audience refuse to start there (§8.17).

### 8.17 Supported upgrade path

**Implemented** (#2255, prerequisite pull request; no schema change).
`Services\PaymentHistoryUpgrade` decides, once per request and before
anything else, whether this site may run a release whose purchases no longer
depend on the migration (§8.16 onward). Versions never decide (§8.6); only
recorded state does. Operator steps: [DEPLOYMENT_HISTORY.md](./DEPLOYMENT_HISTORY.md#upgrade-notes-supported-upgrade-path-after-the-payment-history-migration-2255).

**Prerequisite release.** `build-2.2.0` (Fair Payments Connector 2.8.0, Fair
Events 2.2.0, Fair Audience 2.0.0) is the last release with the complete
workflow of §8.9–§8.15 and the first with all of it. Its archives were
checked: Fair Events records DB `3.52.0`, its lifecycle still follows the
stage 4 switch, and the Payment history page carries both switches. A site
on anything older updates to it first, in the order Connector → Events →
Audience.

**Completion evidence** (option `fair_events_payment_history_completion`,
autoloaded, written once with `add_option()`, never removed): `basis`,
`recorded_at`, the `plugin_versions` running then, and for a migrated site
the activations it relied on (`ownership_cutover`: `activated_at`,
`reference`, `audit_id`; `readers`: `activated_at`, `reason`, `audit_id`;
`verification_checked_at`). Bases:

| Basis                 | Recorded when                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fresh_install`       | `Installer::install()` classifies the site as fresh (`Installer::is_fresh_install()`: no version option, no Fair Events table, no legacy event), before it creates the first table, so a failed run is still known as fresh on retry. Fresh installations never run the migration and never manufacture its records.                                                                                                                                                          |
| `migrated`            | The first request after the update sees all of: the reconciliation storage (DB ≥ `3.52.0`), the stage 4 activation, the stage 5 activation with reason `reader_cutover`, the migration `verified`, no `transaction` or `relationship` shadow work with status `failed` or `unresolved`, and no open backfill finding outside `PaymentHistoryFinding::INFORMATIONAL`. Pending work isn't counted: it runs in the request that queued it, and a refused site couldn't drain it. |
| `no_source_history`   | As `migrated`, but the intermediate release recorded the stage 5 activation with reason `no_source_history`, Fair Audience still has no tables and no shadow work failed.                                                                                                                                                                                                                                                                                                     |
| `verified_no_history` | No other basis applies, and `PaymentHistoryUpgrade::source_history()` reads every source of history below as empty. Records `sources_checked` and `connector_active` instead of activations.                                                                                                                                                                                                                                                                                  |

**Existing sites without history** (#2255 follow-up, superseding the rule
that every existing site without evidence needs the intermediate release).
An existing site whose stored data proves no migration is required starts
without Connector and without `build-2.2.0`. `source_history()` is
read-only and reads the tables directly, whether Connector or Audience is
installed or active. Each source must count zero:

| Code                        | Counted                                                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `payment_transactions`      | Connector transactions whose metadata has no `fee_payment_id` (§3.2), or no metadata                                                                                                                                            |
| `signup_payment_references` | Signups with a `transaction_id` (including a deleted transaction) or `amount > 0`                                                                                                                                               |
| `payment_links`             | Payment links                                                                                                                                                                                                                   |
| `backfilled_purchases`      | Signups with `legacy_event_participant_id` (a started backfill)                                                                                                                                                                 |
| `audience_ledger`           | Ledger rows                                                                                                                                                                                                                     |
| `legacy_admissions`         | A superset of §4.1: every `pending_payment` relationship, and every `signed_up` one without a `confirmed` signup of that participant on that date (of its ticket type, if any) or a `confirmed`, undeleted unit they hold there |
| `participant_activities`    | Participant-scope options with no `ticket_id`, or `pending_payment`                                                                                                                                                             |
| `migration_work`            | Any shadow work row                                                                                                                                                                                                             |
| `migration_findings`        | Any finding, in any mode or status                                                                                                                                                                                              |

Ordinary events, occurrences, ticket types, free signups and participant
profiles (`interested`, `collaborator`) never count. An absent table counts
zero; when the coverage tables of `legacy_admissions` are absent, every
`signed_up` relationship counts. A failed `SHOW TABLES`, `SHOW COLUMNS` or
count (`wpdb::last_error`, a non-numeric result, a table without the
columns a count needs) makes the result `unverifiable`, which refuses like
found history. The check runs only when no evidence is recorded and
`decide()` blocks; evidence written once makes later requests read
nothing. Absence of payments alone is not enough: a free registration made
through Fair Audience alone is a legacy admission, so that site still uses
the intermediate release.

**Refusal.** An existing site without evidence whose records don't qualify
is an unsupported upgrade. `Plugin::init()` and the activation hook of both
plugins return before the installer, the upgrade routines
(`fair_audience_maybe_upgrade_db()`, its batch repairs included), every hook,
route, block and cron handler. Nothing is written, so reinstalling
`build-2.2.0` is the recovery. Administrators see a notice naming each
missing condition (codes `storage_unavailable`, `ownership_cutover_missing`,
`readers_missing`, `migration_unverified`, `migration_work_outstanding`,
`findings_open`, plus `source_history_found` or
`source_history_unverifiable`), the prerequisite versions and the steps.
Fair Audience asks Fair Events (`FairAudience\Services\EventsUpgradeGate`):

| Fair Events                                       | Fair Audience                                                                                                                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inactive or not loaded yet                        | Starts; its purchase routes refuse without Fair Events (§8.16). Not cached, so a later call in the same request follows Fair Events once it loads or is activated |
| Active, without `PaymentHistoryUpgrade` (≤ 2.2.0) | Refuses (`events_outdated`) until Fair Events is updated, as the update order says                                                                                |
| Active                                            | Follows Fair Events' decision                                                                                                                                     |

The experimental plugins aren't gated and keep their own routes.

**Upgrade readiness** (`GET fair-events/v1/payment-history/upgrade`, behind
`manage_options`, shown first on the Payment history page; separate from
`PaymentHistoryController` so #2252 can retire the migration routes):

- `safe_to_upgrade`: completion evidence is recorded. This is what the
  releases without the migration tooling require.
- `checks`: each condition and whether it holds now, with what to do next.
- `ready_for_cleanup` (`applicable`, `ready`, `completed`, `blockers`):
  whether the source-history cleanup (§8.21) can run. Never inferred from
  versions or from `safe_to_upgrade`: it also needs no failed migration work
  and no blocking finding now, and every staging check recorded as passed
  (`staging_verification_incomplete`). Once it ran, `completed` holds its
  record. Not applicable to a `fresh_install` or `verified_no_history` site.

**Staging verification** (`PUT fair-events/v1/payment-history/upgrade/staging-verification`,
option `fair_events_payment_history_staging_verification`): the date the
§8.15 final verification ran on staging (site-local, not in the future), the
Connector, Events and Audience versions staging ran (Events required), each
check (`representative_purchases`, `statistics_revenue`,
`shared_allocations`, `finance_participant_attempts`,
`audience_reactivation`), a note of up to 1,000 characters, the administrator
and the time. Invalid input is `400 invalid_staging_verification` with the
`fields`. It is operator evidence, separate from the runtime evidence: it
never makes a site safe to upgrade.

**For the cleanup (#2252–#2254).** Keep `PaymentHistoryUpgrade`, both
options, the upgrade routes and the two entry-point checks. Once the
migration's own records are gone (§8.21), the evidence is the only thing
that tells a migrated site from an unmigrated one, so a missing evidence
must keep meaning "refuse", and `decide()` may then only refuse: without
the options it reads, it finds no stage 4 or stage 5 activation.

**Final verification** (after #2252–#2254, before release) remains open on
#2255: the fresh, eligible and ineligible upgrade matrix against the
resulting code, the evidence surviving the cleanup, and the final operator
guidance. `PaymentHistoryUpgrade.api.spec.js` covers the existing site
without history (Connector inactive, ordinary profiles and a free signup:
both plugins start, `verified_no_history` is recorded, no activation is
manufactured, the installer runs; a free Audience-only registration refuses
until removed).

### 8.18 Migration tooling retired

**Implemented** (#2252; DB 3.54.0). The one-time backfill, its verification
and the stage 4 and 5 activations are removed; what remains is ongoing
payment history management.

- **Payment history page.** Same menu, URL and `manage_options` permission.
  It shows only the records to review (findings of mode `backfill`), with
  their filters, reconciliation dialog and audit trail. The migration,
  verification, payment-records and statistics panels, the dry-run/migration
  selector and the status polling are gone. Findings load without any
  recorded run, and a site with none says there is nothing to decide.
- **REST.** `POST …/dry-run`, `…/backfill`, `…/backfill/resume`, `…/verify`,
  `…/cutover`, `…/readers` and `GET …/comparisons` are unregistered, so they
  answer WordPress's `rest_no_route` (404) for everyone. `GET
fair-events/v1/payment-history` returns only `reconciliation_available`,
  `payment_information` and `finding_statuses` (counts of the `backfill`
  findings). Findings, finding detail, link, review, unlink, purchase search
  and audit keep their arguments, validation and 401/403 checks; dry-run
  findings stay readable with `mode=dry_run` and are never reconcilable
  (until §8.21, which drops that mode).
- **Services.** `PaymentHistoryBackfill`, `PaymentHistoryVerification`,
  `PaymentHistoryCutover`, `PaymentHistoryReaders`,
  `PaymentHistoryPlannedSources`, `PaymentHistoryPurchasePlanner` and
  `PaymentHistoryAdmissions` are removed. Reconciliation no longer refreshes
  a verification report after a decision; locking, rollback, stale checks,
  allocation rules, audit writes and the purchase-amount refresh are
  unchanged.
- **Upgrade.** 3.54.0 clears the `fair_events_payment_history_backfill_batch`
  cron event. The shadow work cron and its queue were left to #2253
  (§8.19).
- **Kept.** Payment links (including `backfill` ones), findings, the audit
  (including recorded activations), the comparisons table, the migration,
  cutover and readers options, and purchase provenance. The cleanup
  (§8.21) later removes the comparisons table, those three options and the
  dry-run findings. `PaymentHistoryCompatibility`'s readers of that recorded state
  remain until then; `PaymentHistoryUpgrade` (§8.17) reads the backfill run
  and the stage 5 activation through them (`get_backfill_run()`,
  `get_readers_activation()`).

### 8.19 Shadow writes retired

**Implemented** (#2253; DB 3.55.0). Nothing synchronizes old purchase
history any more, and nothing records an attempt a second time: every
checkout links its own attempt before the buyer pays
(`PurchaseLifecycle::record_attempt()`, §8.16). What the shadow writes still
did for current purchases moved to `Services\PurchaseRecovery`.

- **Removed.** `PaymentHistoryShadowWrites`: its listeners on
  `fair_payment_transaction_created`, `fair_payment_status_changed` and
  `fair_audience_cleanup_expired_signups`, its fifteen-minute sweep for
  relationships out of step, and the recording of coverage floors.
  `PaymentHistoryCompatibility::shadow_writes_supported()`,
  `shadow_write_coverage()` and `backfill_blockers()` are gone, and
  `ShadowPurchases::sync()` lost its floor argument.
- **Organizer changes.** Fair Audience calls
  `EventsLifecycle::relationship_changed()` after an organizer adds a
  participant (alone or in bulk), changes a registration's label, ticket
  type, activities or attendance, moves it to another occurrence, or removes
  it. Fair Events queues the relationship
  (`PurchaseLifecycle::relationship_changed()` →
  `PurchaseRecovery::queue_relationship()`) and brings its purchase in step
  at the end of the request, after the writer's own database transaction: a
  removal rolled back drops its row with it. As before, a participant whose
  registration has a purchase can't be removed in Fair Audience until the
  purchase is deleted; an organizer-added one now has it at once rather
  than after the next sweep. A free signup's
  `EventsLifecycle::record_signup()` still syncs at once and queues the same
  work when that fails. An older Fair Audience doesn't make these calls, so
  update both plugins together.
- **Recovery cron.** `fair_events_purchase_recovery` runs every fifteen
  minutes once the work queue exists, and is removed on deactivation. It
  retries every due row of `fair_events_payment_shadow_work` (the table keeps
  its name): the lifecycle's own work (payment, confirmation, projection),
  relationships, and transaction rows the shadow writer left, which
  `record_attempt()` finishes. Each step is idempotent: a sync finds the
  purchase by provenance, links are written per (purchase, transaction,
  role), and a confirmation or projection is announced only by the row that
  is still queued, so repeating work never adds a purchase, a link or an
  email.
- **Upgrade.** 3.55.0 clears `fair_events_payment_history_shadow_work`, the
  event that ran both the sweep and the retries; the next request schedules
  the recovery cron. Queued rows stay and are finished by it. The
  `shadow_writes` entry of the migration's state option stays until #2254
  removes the option; nothing reads it.
- **Kept.** `ShadowPurchases` (Fair Audience's purchase route and organizer
  changes still need a purchase to link), its amount refresh used by
  reconciliation, `PaymentAttribution`, the queue and its rows, and
  `PaymentHistoryUpgrade`'s check of failed or unresolved transaction and
  relationship work.

### 8.20 Audience ledger retired

**Implemented** (#2254, first of two pull requests; no schema change).
Nothing writes or reads `fair_audience_event_participant_transactions` any
more. Payment links (§5.1) are the only record of which purchase an
attempt pays for; the table and its rows stay on existing sites, untouched,
until the cleanup (§8.21) removes them.

- **Writers removed.** Fair Audience's purchase route, multi-occurrence
  checkout, retries, activity add-on and series upgrade no longer record a
  ledger charge before `EventsLifecycle::record_attempt()`; nor do
  `SignupHookBridge` (a get-tickets checkout and its confirmation),
  `TransactionParticipantLink` (it still fills an empty Connector
  `participant_id`, and its repair) or `PaymentHooks::project_payment_applied()`.
  `EventParticipantTransactionRepository` is removed.
- **Attribution** (`PaymentAttribution`, §6.1). An Audience checkout or
  retry is attributed from the relationships its metadata names
  (`event_participant_ids`, else `event_participant_id`), no longer
  confirmed by ledger rows; metadata without either is `no_evidence`.
  Relationships of different participants named by one transaction stay
  `participant_relationship_conflict`. A transaction with no recognised
  source is `out_of_scope`: the `ledger_only` evidence is gone, since only
  historical transactions could have it and the backfill already decided
  them. `PaymentAttributionSources::ledger_rows()` is removed.
- **Pending checkouts** (`ShadowPurchases::qualifies()`). A pending
  relationship without a purchase gets one only while the Audience checkout
  naming it is recorded: `record_attempt()` passes `sync( $id, true )` for a
  `fair-audience-signup` attempt. It no longer looks up the relationship's
  latest ledger charge. Recovery retries the attempt itself (transaction
  work), so an interrupted checkout still gets its purchase; a pending
  relationship synced for any other reason (an organizer change) never
  does, as it may be a get-tickets purchase in flight.
- **Failed payments.** Fair Audience's failed-payment email resolves the
  registrations from the transaction's metadata, as attribution does,
  instead of the ledger.
- **Installation.** A fresh Fair Audience no longer creates the table, and
  the 1.38.0 upgrade step only records its version.

**Update order.** Fair Events, then Fair Audience, in the same release. An
older Fair Events still needs the ledger to attribute an Audience checkout,
but a newer Fair Audience refuses to start beside Fair Events 2.2.0 or older
(`events_outdated`, §8.17).

### 8.21 Source-history cleanup

**Implemented** (#2254, second of two pull requests; no schema change).
`Services\PaymentHistoryCleanup` removes the storage only the migration
used, once an administrator asks for it. Nothing runs it on upgrade.
Operator steps: [DEPLOYMENT_HISTORY.md](./DEPLOYMENT_HISTORY.md#upgrade-notes-removing-old-payment-records-2254).

**Removed**:

| Storage                                                        | Why it can go                                                           |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `{prefix}fair_audience_event_participant_transactions`         | Nothing reads or writes the ledger since §8.20                          |
| `{prefix}fair_events_payment_history_comparisons`              | The verification report of the retired backfill (§8.18)                 |
| `fair_events_payment_history_migration` (with `shadow_writes`) | The backfill's state; read only by `decide()` on sites without evidence |
| `fair_events_payment_history_cutover`                          | The stage 4 activation; the evidence and the audit keep what it said    |
| `fair_events_payment_history_readers`                          | The stage 5 activation; same                                            |
| Findings with mode `dry_run`                                   | Never reconcilable; the findings list no longer accepts `mode=dry_run`  |

**Kept.** Payment links (including `backfill` ones), backfill findings and
their decisions, the audit (including the old activations), the recovery
queue (§8.19), purchase provenance (`legacy_event_participant_id`), Fair
Audience's relationships, participant-scope options and fee payments, the
completion evidence (§8.17) and the staging verification.

**Fresh installations** no longer create the comparisons table (nor the
ledger, §8.20). The cleanup isn't applicable to them
(`cleanup_not_applicable`, 409): they never had either.
Nor is it to a site recorded as `verified_no_history` (§8.17): an empty
ledger or comparisons table it may still hold is left in place.

**Readiness** (`ready_for_cleanup` in `GET …/upgrade`, §8.17) is ready when
the completion evidence is recorded and none of `upgrade_unsafe`,
`migration_work_outstanding`, `findings_open` and
`staging_verification_incomplete` holds.

**Action** (`POST fair-events/v1/payment-history/upgrade/cleanup` with
`backup_confirmed`, behind `manage_options`: 401/403 otherwise):

- Without `backup_confirmed` it is refused (400 `backup_required`); while
  readiness lists a blocker, 409 `cleanup_blocked` with the `blockers`.
- It takes a named lock (`cleanup_busy`, 409, after five seconds), forgets
  the cached options and decides again from the database, as the stage 4
  activation did (§8.13). A blocker found then is the same 409.
- **Evidence snapshot.** Each backfill finding with source type
  `ledger_row` gets its ledger row copied into `detail.ledger_row` (`id`,
  `event_participant_id`, `transaction_id`, `kind`, `created_at`), or
  `null` when the row was already gone. A finding that has the key keeps it.
  The finding dialog shows it; the list already described the finding from
  its detail.
- **Order.** MySQL commits implicitly before `DROP TABLE`, so the snapshot,
  the dry-run findings' deletion and the options' deletion commit together
  first; the tables are dropped next (`DROP TABLE IF EXISTS`); then the
  audit record (`action = cleanup`, `reason = source_history_cleanup`, the
  storage found before in `before_state`) and the cleanup record commit
  together. The ledger is never dropped before the findings hold its rows.
  A failure at any step is 500 `cleanup_failed` and leaves the rest for a
  repeat, which finishes it.
- **Record** (option `fair_events_payment_history_cleanup`, never removed):
  `completed_at`, `user_id`, `backup_confirmed_at`, what was `removed`
  (tables, options, the dry-run findings and ledger rows counted),
  `snapshotted_findings`, `plugin_versions` and `audit_id`. Once it exists,
  the action answers 200 with `performed: false` and changes nothing, and
  readiness reports it in `completed`.

**Upgrade gate afterwards.** The site keeps starting on its evidence alone.
A site without evidence is still refused: `decide()` finds no activation
and only refuses (§8.17).

**Page.** The Upgrade readiness card's **Removing old records** shows the
blockers, or a **Remove old records…** button once ready. Its confirmation
names the tables, options and dry-run findings removed, what stays, that
nothing is charged, refunded or emailed and that it can't be undone, and
needs the backup confirmed. Afterwards the card says when and by whom.

## 9. Worked examples

Amounts are in EUR, the site currency, unless stated otherwise. "Revenue"
means Statistics revenue for the event date named.

| #   | History                                                                                                                                                      | Expected admissions                                                                  | Expected links (role, allocation, status)                        | Expected revenue                                                           | Reported                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------- |
| 1   | Free get-tickets purchase, quantity 2, on date A.                                                                                                            | 2 on A                                                                               | None                                                             | A: 0, `available`                                                          | —                               |
| 2   | Paid get-tickets purchase S1, quantity 2 at €15 = T1 €30 paid.                                                                                               | 2 on A                                                                               | S1–T1 charge €30, paid                                           | A: €30                                                                     | —                               |
| 3   | Legacy: relationship R `signed_up` on A, no signup; Audience ledger R–T2 €20 paid (`fair-audience-signup`, `event_participant_id` R).                        | 1 on A (backfilled purchase B(R))                                                    | B(R)–T2 charge €20, paid, `backfill`                             | A: €20                                                                     | —                               |
| 4   | Legacy: R `signed_up` on A added by an organizer, no ledger row.                                                                                             | 1 on A                                                                               | None                                                             | A: 0, `available`                                                          | —                               |
| 5   | R `interested` on A; R2 `collaborator` on A.                                                                                                                 | 0                                                                                    | None                                                             | A: 0                                                                       | —                               |
| 6   | Repeat purchases (`RepeatPurchases.api.spec.js`): participant P buys S1 (T1 €10 paid), then S2 of another type (T2 €25 paid), same date A. One relationship. | S1 + S2 units on A                                                                   | S1–T1 €10; S2–T2 €25                                             | A: €35 (unchanged from today)                                              | —                               |
| 7   | Shared multi-instance purchase on dates A, B, C at €12 each: S_A, S_B, S_C, each `amount` €12, one T3 €36 paid.                                              | 1 each on A, B, C                                                                    | S_A–T3 €12; S_B–T3 €12; S_C–T3 €12                               | A: €12, B: €12, C: €12 (today €36 on each)                                 | —                               |
| 8   | Failed then retried: S1 with T4 €30 failed, retry T5 €30 (`retry_of_transaction_id` T4) paid. `signup.transaction_id` = T5.                                  | Units of S1                                                                          | S1–T4 €30 failed; S1–T5 €30 paid                                 | €30                                                                        | —                               |
| 9   | Like 8, but T4 is later reported paid as well.                                                                                                               | Units of S1                                                                          | S1–T4 €30 paid; S1–T5 €30 paid                                   | €60                                                                        | `multiple_paid_attempts` S1     |
| 10  | Activity add-on: S1 (single unit U1) on A; add-on T6 €8 paid with `ticket_id` U1.                                                                            | Units of S1; activity on U1                                                          | S1–T6 additional_charge €8                                       | A: S1's charge + €8                                                        | —                               |
| 11  | Add-on T7 €8 paid with `ticket_id` null; participant holds two active purchases on A.                                                                        | Unchanged                                                                            | None                                                             | A: allocated total, `incomplete`                                           | `ambiguous_activity_charge` T7  |
| 12  | Series upgrade: legacy R on series master M (single-instance type, T8 €20 paid); upgrade T9 €60 paid to whole-series type.                                   | B(R) on M as a whole-series ticket from T9's paid time; counted on later occurrences | B(R)–T8 charge €20; B(R)–T9 upgrade €60                          | M: €80. Each later occurrence: €0 in its total, €80 as series-pass revenue | —                               |
| 13  | Participant-scope activity on R, and P holds two active units on A.                                                                                          | Unchanged                                                                            | —                                                                | —                                                                          | `ambiguous_activity`            |
| 14  | Connector transaction T10 `fair-events-get-tickets`, `signup_id` 999, but signup 999 no longer exists.                                                       | —                                                                                    | None                                                             | Date in T10's metadata: `incomplete`                                       | `no_evidence` T10               |
| 15  | Connector deactivated; date A has S1 (paid T1).                                                                                                              | 2 on A                                                                               | Kept                                                             | A: `unavailable` (not 0)                                                   | —                               |
| 16  | Ledger row R–T11 where T11 was deleted in Connector.                                                                                                         | B(R) if R is a legacy admission                                                      | None                                                             | Unaffected                                                                 | `missing_transaction` T11       |
| 17  | Backfill interrupted after batch 3 of 10, then resumed.                                                                                                      | Same as an uninterrupted run                                                         | Same, with no duplicate links or purchases                       | Same                                                                       | Same counts                     |
| 18  | Backfill completed, then run again.                                                                                                                          | Unchanged                                                                            | Unchanged                                                        | Unchanged                                                                  | Unchanged                       |
| 19  | During the backfill, participant Q buys S9 (T12 paid) after the cutoff.                                                                                      | Units of S9                                                                          | Written by the live writer (shadow or live), not by the backfill | Counted                                                                    | —                               |
| 20  | Audience multi-instance: R_A, R_B `signed_up`, T13 €24 paid with `event_participant_ids` [R_A, R_B] and two €12 line items.                                  | B(R_A) on A, B(R_B) on B                                                             | B(R_A)–T13 €12; B(R_B)–T13 €12                                   | A: €12, B: €12                                                             | —                               |
| 21  | Like 20, but the line items are one €24 line.                                                                                                                | B(R_A), B(R_B)                                                                       | None                                                             | A, B: `incomplete`                                                         | `allocation_mismatch` T13       |
| 22  | Ledger row R–T14 with `kind = 'refund'`.                                                                                                                     | Unchanged                                                                            | Kept as `legacy_refund_record`, not counted                      | Unchanged by T14                                                           | `unsupported_refund_record` T14 |

Existing specs that already pin parts of this behaviour, to extend rather than
replace in stages 2–5:

- `fair-audience/src/API/__tests__/RepeatPurchases.api.spec.js`: example 6.
- `fair-audience/src/API/__tests__/EventSignupLedgerResolution.api.spec.js`:
  the retry-payment permission boundary that retry resolution in example 8
  relies on.
- `fair-audience/src/API/__tests__/EventSignupHookBridge.api.spec.js`: the
  free and paid bridge flows behind examples 1–3.
- `fair-events/src/API/__tests__/EventStatistics.api.spec.js`: payment
  history and currency exclusion, historical admissions, whole-series counts
  (examples 3, 4, 7 and 12 change its expectations on purpose).

Example 22 describes how an existing ledger row is preserved. It is not a
refund scenario, and no fixture may create a refund lifecycle.

## 10. Verification for later stages

Run locally only the focused specs named here, as
[TESTING.md](./TESTING.md) requires. CI runs the full suites.

- **Stage 2 (#2138):** PHP unit tests for the link invariants (uniqueness,
  allocation never above the total). An API spec showing the legacy filters
  skip backfilled relationships. A spec showing Statistics still answers with
  an older Audience. Implemented as
  `fair-events/__tests__/Services/PaymentLinkAllocationTest.php`,
  `PaymentLinksTest.php` (writer, reader, capabilities, older and newer
  Audience), `fair-audience/__tests__/Database/AdmissionsProvenanceTest.php`
  (older and newer Events) and
  `fair-events/src/API/__tests__/PaymentHistoryFoundation.api.spec.js`
  (schema on install and upgrade, provenance in capacity and Statistics
  including a series pass, uniqueness, conflicts, concurrent writers).
- **Stage 3 (#2139), shadow writes:** `fair-events/__tests__/Services/PaymentAttributionTest.php`
  (the rules of §8.8 for examples 2, 3, 7, 8, 10–12, 14, 20, 21 and G7),
  `PaymentLinksTest.php` (coverage and compatibility),
  `fair-audience/__tests__/Database/AdmissionsProvenanceTest.php` (the
  activity filter) and
  `fair-events/src/API/__tests__/PaymentHistoryShadowWrites.api.spec.js`
  (live links for a get-tickets attempt and its retry; an Audience
  purchase's shadow purchase through pending, paid and capacity; an
  organizer-added participant through the sweep; queued work).
- **Stage 3 (#2139), backfill:** `fair-events/__tests__/Services/PaymentHistoryPlannedSourcesTest.php`
  (the dry run reaches the backfill's conclusions for examples 3, 11, 20
  and 21), `PaymentHistoryVerificationTest.php` (the allowed and unexpected
  differences) and
  `fair-events/src/API/__tests__/PaymentHistoryBackfill.api.spec.js`
  (examples 3, 4, 5, 7, 9, 11, 13, 14, 16 and 20–22 through a dry run and
  the backfill, a repeated interrupted batch, a checkout completed during
  the run, a re-run, and the verification report).
- **Stage 3 (#2139), reconciliation:** `PaymentHistoryVerificationTest.php`
  (the `reconciled` cause),
  `fair-events/src/API/__tests__/PaymentHistoryReconciliation.api.spec.js`
  (401/403 on every route, validation, stale and concurrent decisions,
  linking and splitting examples 11 and 21, reviewing examples 9 and 14, the
  audit, removal, and a re-run keeping every decision), the component tests
  in `src/Admin/payment-history/__tests__/` and
  `e2e/user-flows/payment-history-reconciliation.spec.js`.
- **Stage 3 (#2139):** API specs with fixtures for examples 3, 4, 5, 7, 9, 11,
  13, 14, 16 and 20–22. Rerun and resume specs (examples 17, 18). The
  verification report, including the reasons in §6.2. Reconciliation
  permissions: 401 when anonymous, 403 for a non-administrator, and an audit
  record for each action.
- **Stage 4 (#2140):** specs for free, paid, failed, retried (8, 9),
  cancelled, add-on (10) and upgrade (12) flows, each writing links first.
  Webhook replay produces no duplicates. A late paid notification for an
  older attempt confirms the purchase. Get-tickets (first pull request):
  `PaymentLinksTest.php` (the gate) and
  `fair-events/src/API/__tests__/PaymentLifecycleCutover.api.spec.js`
  (links before payment, a late paid superseded attempt with example 9's
  finding, replayed, concurrent and delayed notifications, cancelling from
  links, and an interrupted confirmation finished by the cron). Fair
  Audience routes (second pull request): `PurchaseLifecycleRulesTest.php`
  (the upgrade credit and the shadow sync after the cutover) and
  `fair-audience/src/API/__tests__/AudienceLifecycleCutover.api.spec.js`
  (a paid signup linked before payment and confirmed once, add-ons (10)
  confirmed once, an interrupted projection finished by the cron, a delayed
  add-on failure after a retry, and an upgrade (12) priced from the
  purchase's paid allocation). Activation (third pull request):
  `PaymentHistoryCutoverTest.php` (the blockers including an older
  Audience, the issues after it, the record, refusals), `PaymentLinksTest.php`
  (the gate follows only the activation option),
  `fair-events/src/API/__tests__/PaymentHistoryCutover.api.spec.js` (401/403,
  the backup, blockers, the recheck under the lock, concurrent requests
  activating once with one audit record, a later verification failure and a
  Fair Audience deactivation and reactivation keeping it),
  `src/Admin/payment-history/__tests__/CutoverPanel.test.jsx` and
  `fair-events/e2e/payment-history-cutover.spec.js`.
- **Stage 5 (#2141):** `EventStatistics.api.spec.js` for each supported
  combination in §8.6 (example 15), the three revenue states, the series rule
  (§7.2), the standalone Statistics page and chart download. A focused E2E for
  the Statistics page with Audience deactivated, then reactivated, showing
  the same results. The `fair-audience/v1` alias route stays registered.
  Statistics readers (first pull request):
  `fair-events/__tests__/Services/PaymentHistoryReadersTest.php` (the
  blockers, the record, the gate, and revenue from allocations for examples
  1, 7, 9, 11, 12, 14, 21 and 22),
  `fair-events/src/API/__tests__/EventStatisticsReaders.api.spec.js` (the
  Audience readers before the switch, 401/403 and refusals, revenue from
  paid allocations with a retry, a shared payment and a refund-labelled
  record, `incomplete` from an unlinked payment, a pass counted once on its
  master, Audience deactivated and reactivated with the same results, and
  `unavailable` without Connector, on both namespaces), the component tests
  in `src/Admin/event-statistics/__tests__/` and
  `src/Admin/payment-history/__tests__/ReadersPanel.test.jsx`, and
  `e2e/user-flows/event-statistics-tab.spec.js`. Purchase readers (second
  pull request): `PaymentHistoryReadersTest.php` (a purchase's paid amount),
  `fair-events/src/API/__tests__/PurchasePaymentReaders.api.spec.js` (every
  reader unchanged before the switch; afterwards the get-tickets history of
  a failed attempt, a paid retry, a refund-labelled record and a shared
  payment, 401 anonymously, the Connector purchases of a shared payment,
  the purchaser's purchases without the holder's tickets, a superseded
  attempt's purchase for the callback, notification enrichment from links,
  Fair Audience deactivated and reactivated with the same results, and
  `unavailable` without Connector), `src/Admin/manage-event/__tests__/PurchasePayments.test.jsx`,
  Connector's `src/Admin/transaction/__tests__/PurchasesCard.test.jsx` and
  Audience's `src/Admin/participant-detail/__tests__/ParticipantDetail.test.jsx`.

## 11. Out of scope

- **Refunds.** Refund initiation, purchase-level refund allocation (including
  partial and multi-purchase refunds), and refund notifications aren't
  implemented event-payment workflows, so this migration doesn't create them.
  The Audience ledger describes refunds as future functionality.
  `record()` accepting `kind = 'refund'`, and Statistics subtracting such
  rows, don't amount to a refund lifecycle: nothing in the codebase writes
  one. Connector's provider refund details (`amount_refunded`) and
  settlement-report refunds are existing, separate reporting features, and
  this migration leaves them alone. Any existing refund-labelled ledger row is
  preserved as a `legacy_refund_record` link with its provenance unchanged,
  is not counted as revenue or attributed further, and is reported as
  `unsupported_refund_record`.

  Since #2469, an organizer can refund one ticket's base price through its
  original Mollie payment (`Services\TicketRefunds`, the
  `fair_events_ticket_refunds` table). It is not part of this migration. It
  writes no payment link and no ledger row, and allocations and Statistics
  revenue are unchanged. The get-tickets list shows each refund in the
  purchase's `payment_history.refunds`, with `refunded_amount`, beside the
  unchanged charge. The permanent contract for payments, refunds and admission
  is [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md).
- Participant fee payments (`fee_payment_id`) and unrelated Fair Audience
  features.
- Deleting source history (ledger, relationships, participant-scope options).
  That needs a separate follow-up after verification.
- Changing how Connector stores transactions or line items.

## 12. Gaps found during the inventory

These are current behaviours the contract deliberately doesn't carry
forward. They're recorded so later stages fix them on purpose, and so
specs that pin them are updated knowingly.

- **G1. Shared transactions counted in full on each date.** A shared
  multi-instance purchase records the whole transaction against each
  occurrence's relationship, so each occurrence's Statistics shows the full
  amount (`SignupHookBridge::link_participant()`,
  `EventSignupController::create_multi_instance_signup()`). Fixed by §5.4.
- **G2. Series passes counted in full on each occurrence.**
  `EventStatisticsController::get_qualifying_sales_rows()` adds a pass's
  whole ledger to every covered occurrence. Fixed by §7.2.
- **G3. Two rules for legacy admissions.** Capacity
  (`count_admissions_without_signup()`) also counts unexpired
  `pending_payment` relationships and skips assigned holders. Statistics
  (`get_relationships_without_signup()`) does neither. Both skip a
  relationship when the participant has **any** signup on the date, even a
  failed or expired one, so such a relationship is never counted (example: an
  organizer adds a participant whose earlier checkout failed). §4.1 replaces
  both with one rule based on active purchases.
- **G4. Upgrade price from the relationship.** `get_net_paid()` sums every
  paid charge on the relationship, including other purchases on the same
  date, so a second purchase can lower the upgrade price. Fixed by §5.6.
- **G5. Retry history overwritten.** `update_transaction()` replaces
  `signup.transaction_id`, so Events keeps only the latest attempt. Earlier
  attempts survive only in Connector metadata and the Audience ledger. Fixed
  by §5.5.
- **G6. Ledger written before payment.** Ledger rows exist for unpaid and
  failed attempts. Revenue readers filter on `status = 'paid'`. The
  participant detail shows each relationship's latest attempt and its status,
  which may be a failed retry even though an earlier attempt was paid. Links
  keep every attempt and say which ones count (§5.1).
- **G7. Audience multi-instance retry names one relationship.**
  `EventSignupController::retry_payment()` writes a single
  `event_participant_id` for a retry of a multi-instance purchase, so the
  other occurrences aren't named. A paid retry like that is reported as
  `allocation_mismatch`, not guessed (§5.4).
- **G8. Dangling references after transaction deletion.** Deleting a
  transaction fires no hook, so ledger rows and `signup.transaction_id` keep
  the deleted ID. Reported as `missing_transaction` (§6.2).
- **G9. Statistics requires Audience.** The route and the page are
  registered only when `EventStatisticsController::is_available()` finds the
  Audience repositories. Fixed by stage 5 (§8.14).

G5 and G6 are fixed for every reader by §8.15: purchase history lists every
attempt from links, and the participant detail no longer shows only a
registration's latest attempt.

## Read first for stages 2–5

- [PHP_PATTERNS.md](./PHP_PATTERNS.md): `wpdb::prepare()` with `%i`, PHP
  7.4 minimum for fair-events.
- [REST_API_BACKEND.md](./REST_API_BACKEND.md): permission checks, the
  cross-plugin signup hooks, the canonical signup store.
- [REST_API_USAGE.md](./REST_API_USAGE.md): reconciliation and Statistics
  clients.
- [REACT_ADMIN_PATTERN.md](./REACT_ADMIN_PATTERN.md): the reconciliation
  page.
- [UI_GUIDELINES.md](./UI_GUIDELINES.md): revenue states, confirmations,
  i18n.
- [TESTING.md](./TESTING.md): focused API and E2E runs.
- [DEPLOYMENT.md](./DEPLOYMENT.md): upgrade notes and backups for stages 3–5.
- [RELEASES.md](./RELEASES.md): changesets across plugins.
