# Ticket payments, refunds and admission

What happens to a registration, its tickets, its purchase history, the
person's participation and the accounts when a payment or a refund changes
state (#2929). This page is the **permanent contract**: code, dialogs and tests
follow it. How purchases got their current records is history, kept in
[PAYMENT_HISTORY_MIGRATION.md](./PAYMENT_HISTORY_MIGRATION.md); none of its
steps is needed to understand or change what is described here. Which plugin
owns each record is in
[BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md).

Three things are decided separately and never derived from one another:

- **The money received**, in payment links. It is added to, never rewritten.
- **The money returned**, in `fair_events_ticket_refunds`, beside the charge.
- **The entitlement**: whether a ticket admits its holder and which places it
  holds. A payment grants it, and after that only an explicit
  [revocation](#revocation) takes it away.

A refund therefore never cancels a ticket, and a refunded amount never decides
which ticket loses admission.

## Who decides

| Step | Owner | Consumers |
| ---- | ----- | --------- |
| Talk to Mollie; store the attempt and its provider status | Fair Payments Connector, or Fair Events' stand-in while it is inactive | Fair Events, through `Payments\PaymentGateway` |
| Register, hold places, confirm, fail, expire | Fair Events: `Services\PurchaseLifecycle`, `Services\TicketCapacity` | Fair Audience (relationship), notifications |
| Start, retry or give up a ticket's payment | Fair Events: `Services\CheckoutPayment`, `Services\PaymentRetry`, `Services\PaymentCancellation` | Fair Audience, through the signup hooks and the participant filter |
| Which purchase a payment paid for | Fair Events: `fair_events_signup_payment_links` | Every reader, through `PurchasePaymentHistory` |
| Whether a ticket or session may be refunded, and the refund's state | Fair Events: `Services\TicketRefunds`, `Models\TicketRefund` | List, ticket detail, purchase history |
| End an entitlement | Fair Events: `Services\TicketRevocation` | Fair Audience (relationship) |
| Interested, signed up, awaiting payment | Fair Audience, following Fair Events' hooks | – |
| Financial entries and their matches | Fair Finance | – |

**Cancel ticket** on Fair Audience's Audience tab asks Fair Events for the same
[revocation](#from-the-audience-tab) and adds its relationships to it (#2953).

## Payment transitions

| Transition | Registration and tickets | Purchase history | Participation | Accounts |
| ---------- | ------------------------ | ---------------- | ------------- | -------- |
| **Started** | `pending_payment`; places held for 15 minutes | The attempt is linked before the buyer is sent to pay | Awaiting payment, unless a role already stands | Nothing |
| **Confirmed** | `confirmed`, once | Unchanged; the link's transaction is now paid | Signed up | Nothing |
| **Failed or cancelled** | `failed`, if it is still the latest attempt; places released | The failed attempt stays listed | Awaiting payment until cleaned up; other roles stand | Nothing |
| **Hold expired** | `expired`; places released | The attempt stays listed | As above | Nothing |
| **Paid after expiry or failure** | `confirmed`. When its places were taken meanwhile, it is marked over capacity | Unchanged. Two paid attempts are both counted, and reported for review | Signed up | Nothing |
| **Same notification again** | Unchanged | Unchanged | Unchanged | Nothing |
| **Late failure of an older or paid attempt** | Unchanged | Unchanged | Unchanged | Nothing |
| **Paid after the registration was deleted** | Stays cancelled ([REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md)) | The payment is recorded and can be refunded | None restored | Nothing |

### One payment for an attempt

Mollie's answer to a payment request can be lost, and so can the site's record
of it. An attempt still gets one Mollie payment (#3071), with or without the
Connector (`FairEventsShared\Payments\PaymentAttempt`):

- Before Mollie is asked, the request's idempotency key is stored with the
  transaction (`provider_attempt_key`). It is cleared only when Mollie refuses
  the first request with it: a 4xx answer other than 408, 409 and 429. Empty
  means that Mollie was never asked. `unknown` marks transactions from before
  the key was stored.
- When a key is stored, or unknown, the payment is **looked up first**: newest
  first, up to 10 minutes before the transaction, at most 1,000 payments or 10
  seconds. Mollie ties a key to the access token, which is renewed regularly, so
  repeating the key alone isn't enough.
- **Taken over** is only a payment whose `attempt_ref` names this site, this
  transaction and its token, with the same mode, amount and currency. A payment
  from an older version has no reference; it must carry the transaction's ID and
  return the buyer to this site with the transaction's token.
- **When that can't be settled** (Mollie can't be read, a limit is reached,
  several payments match, or the terms differ), nothing is created. The buyer
  gets 503 `payments_unavailable` and can repeat the request. The reason is in
  the payment log as `mollie_payment_uncertain`.
- A payment found **paid, failed, cancelled or expired** goes through the normal
  status sync, so its transition above happens once.

**Repeating a checkout or retry.** The same checkout key, or the same retry,
continues the purchase's current attempt while its places are held. Retries of
one purchase run one at a time (`Services\PaymentRetry`). A retry:

- returns the checkout page of a payment that is still open;
- continues an attempt whose start was never answered, also when the buyer only
  knows the failed attempt before it;
- answers `confirmed` when it finds its payment paid;
- starts a new attempt when the current one failed, was cancelled or expired.

Retrying an attempt already known to be paid or in flight stays 409
`invalid_retry_state`.

**Known limit:** a notification about a payment the site doesn't know yet
doesn't recover it. The buyer's next request does.

No payment or refund transition writes a financial entry. Entries come from
imports and organizers, so a repeated notification has nothing to repeat there.

**Giving up a payment** ("Cancel and start over", `Services\PaymentCancellation`)
asks Mollie first, and releases the places only when the payment isn't paid. A
payment confirmed meanwhile stays confirmed. When Mollie can't be reached,
nothing changes and the buyer gets 502 `payment_status_unavailable`.

## Refund transitions

`POST fair-events/v1/tickets/{id}/refund` returns a ticket's price and
`POST fair-events/v1/ticket-sessions/{id}/refund` one session's. A
purchase can so be returned in several partial refunds.

| Refund | Money shown | Ticket, session and places | Restrictions |
| ------ | ----------- | -------------------------- | ------------ |
| **Pending** (`requested`, `uncertain`, `pending`) | As pending, apart from what was refunded | Kept | The ticket can't be checked in, refunded again or cancelled. For a session, that session |
| **Completed, part of the price** | Recorded once and added to the total | Kept | Lifted |
| **Completed, the whole price**, also through several refunds | The purchase shows as fully refunded beside its original charge | Kept until revoked | Lifted |
| **Failed, cancelled or not created** | Pending amount cleared; earlier completed refunds stay | Kept | Lifted; it can be requested again |
| **Repeated or out of order** | Counted once. A completed, failed or cancelled refund never returns to pending | Kept as they are, including an earlier revocation | Unchanged |

Participation doesn't change with a refund. Neither do financial entries.

`payment_history` on each purchase carries `refunded_amount`,
`pending_refund_amount` and `refund_state`: `none`, `partial`, `full`, or
`null` when the paid amount can't be read, for example because the transaction
was deleted. Unknown is never shown as "partial".

## Revocation

`POST fair-events/v1/tickets/{id}/revoke` and
`POST fair-events/v1/ticket-sessions/{id}/revoke`, both `manage_options`, run
`Services\TicketRevocation`. Organizers find them as **Cancel ticket** and
**Cancel session** on the ticket's page.

- The ticket, or the one session, becomes `cancelled` and its places are free.
  Sibling tickets and other sessions are untouched.
- It refunds nothing and changes no payment, refund or entry. A cancelled
  ticket can't be refunded here afterwards, so refund first when money is due.
- It is refused with 409 while a refund is undecided
  (`ticket_refund_pending`, `session_refund_pending`), and for a ticket or
  session that isn't confirmed (`ticket_inactive`, `session_not_booked`).
- Repeating it answers 200 with `changed: false`.
- **It is final for later events.** A replayed payment, a repeated refund
  notification, a relationship sync or a purchase by the holder doesn't bring a
  revoked ticket or session back. Only an organizer who edits the ticket's
  activities can book a revoked session again. That edit can also remove a
  session, except while a refund of it is undecided (409
  `session_refund_pending`).
- `fair_events_ticket_revoked` and `fair_events_ticket_session_revoked` announce
  it. Fair Audience then keeps the person signed up while another ticket still
  admits them, and lists them as interested otherwise.

### From the Audience tab

`POST fair-audience/v1/event-dates/{date}/tickets/{id}/cancel` revokes one
ticket through `TicketRevocation::revoke_ticket_on_date()` (#2953). Fair
Audience authorizes the organizer and shows the result. Fair Events applies the
rules above and writes the ticket.

- **One transaction.** Fair Events locks the event date, the ticket and its
  sessions, checks them again and cancels the ticket. Before the commit it calls
  `TicketOperations::follow_cancellation()`, which derives the relationships of
  the purchaser and the holder from the tickets left on that date. Other roles
  stay. When the callback returns false or a `WP_Error`, or throws, everything
  is undone: the ticket keeps its admission and places, and the organizer can
  try again (500 `relationship_update_failed`). A callback must not start or end
  a transaction, or do anything that can't be rolled back. The caller names the
  tables it writes to; unless all tables use InnoDB on the same connection, it
  is refused before the first write (503 `atomic_save_unavailable`).
- **Retry.** A ticket that is `cancelled` already, on the same date, answers 200
  with the ticket as it is. Nothing is written, released or announced again. So
  503 `capacity_commit_uncertain`, where the cancellation may have been saved,
  can be retried too.
- **Refusals** are the same: 409 `ticket_refund_pending` while a refund of the
  ticket or a session is undecided, 409 `ticket_inactive` for a ticket that isn't
  confirmed, including one awaiting payment. A deleted ticket, or one on another
  date, is 404 `ticket_not_found`.
- **Hook.** `fair_events_ticket_revoked` fires once, after the commit, and not
  on a retry. When the commit's outcome is unknown it isn't fired. The
  `fair-events/v1` route above keeps firing it on every repetition, so repeating
  the revocation there lets a consumer catch up. Fair Audience's listener follows
  that route; after its own cancellation it finds nothing left to change.
- **Compatibility.** Fair Audience checks
  `TicketRevocation::supports( <contract version> )` first. It is false until
  Fair Events' database records session refunds. A change to the arguments, the
  callback, the retry or the hook's timing raises `CONTRACT_VERSION`. Fair
  Audience then refuses with 503 `fair_events_unavailable` and changes nothing.

Tickets refunded before #2929 were released at once and keep their `refunded`
status. They admit nobody, as before; nothing is migrated.

## Removing a transaction

**Delete** on a transaction in Fair Payments Connector removes the
Connector's local row, line items and matches to financial entries. Mollie
isn't contacted.

- The purchase, its tickets, places, payment link and refunds stay. The payment
  is listed with the amount recorded for the purchase and marked
  `transaction_missing`.
- Financial entries keep their amount and lose the match (exception E5).
- What only the transaction held, such as status, fees and the total paid,
  can't be shown any more. The ticket can't be refunded through Fair Events.
- **Known limit:** a refund that is undecided at that moment stays so, because
  its outcome can't be read. Its ticket or session can then not be checked in
  or cancelled. Wait for open refunds before deleting a transaction.

## When a plugin is absent

| Inactive | Effect |
| -------- | ------ |
| Fair Payments Connector | Fair Events takes, confirms and refunds payments on the same records. Revocation needs no provider |
| Fair Audience | Everything above works; there is no relationship to update. Reactivating it doesn't restore an entitlement |
| Fair Finance | No effect on payments, refunds or tickets |

Deactivating any of them deletes nothing.

## What Mollie tells us, and when

Checked on 2026-12-27 in Mollie's documentation on
[refunds](https://docs.mollie.com/docs/refunds) and
[webhooks](https://docs.mollie.com/docs/webhooks).

**Documented by Mollie**

- A refund has its own status, separate from its payment's.
- A webhook carries only an ID. Its receiver must fetch the current state.
- Webhooks are sent when a refund becomes `processing`, `refunded` or `failed`.
  **None is sent** for `queued`, `pending` or `canceled`.
- `queued` means the balance is too low, and can last.
- Failed webhook deliveries are retried for about a day, so they can arrive
  late and more than once.
- A payment can be refunded in several parts.

**What follows for the code**

- `TicketRefunds::sync()` reads each open refund from Mollie every 15 minutes,
  and **Check refund status** does so on request. This is the only way a
  cancelled refund is noticed, so it can't be replaced by a webhook.
- Reading the current state makes delivery order irrelevant. Against two readers
  finishing in the wrong order, `TicketRefund` only changes a refund that is
  still undecided.
- After an unanswered request the refund is looked up by its operation, never
  sent again.

**Not established**

- Whether Mollie can change a refund it reported as `refunded`. The code treats
  that state as final.
- Refunds made in Mollie's own dashboard aren't recorded by Fair Events. The
  Connector shows them on the transaction only.

These were checked against documentation and the test double, not by sending
refunds to Mollie.

## Tests

| Rule | Test |
| ---- | ---- |
| Attempt recorded before payment | `PaymentLifecycleCutover`: a checkout records its attempt before the buyer pays |
| One payment after a lost answer, failed save, renewed token or failed lookup; foreign payments; repeated and simultaneous retries; switching the Connector | `GetTicketsLostPayment`, each with and without the Connector. `PaymentAttemptTest` for the match rules and limits |
| Which attempts can be retried or given up, and what a retry creates | `GetTicketsPaymentState`; `GetTicketsIdempotency` for a payment that is pending or can't be recorded |
| Failure and expiry release places | `TicketCapacity`: a pending payment holds its places until its hold lapses; failed and cancelled payments release their places. `TicketUnits`: unit status follows payment hold, expiry, retry, and confirmation |
| Payment after expiry | `TicketCapacity`: a late payment is honored and flagged; a late payment with room left |
| Payment for an older attempt, late failures | `PaymentLifecycleCutover`: a late payment for a superseded attempt; a delayed failure of an older attempt |
| Repeated and concurrent notifications | `PaymentLifecycleCutover`: concurrent paid notifications; a purchase is confirmed once, however often |
| Payment after deletion | `GetTicketsSignupDeletion`: a payment that completes after the deletion |
| Pending, completed and repeated refunds; siblings | `TicketRefunds`: a completed refund counts once |
| Full refund in several parts | `TicketRefunds`: several partial refunds that return the whole price |
| Failed and cancelled refunds | `TicketRefunds`: a failed / canceled refund clears its pending amount |
| Revocation, replays after it, capacity, participation, accounts | `TicketRefunds`: only a revocation ends admission |
| Cancelling from the Audience tab: relationships, rollback, retry, concurrency, refunds, compatibility | `TicketOperations` (Fair Audience): the tests on cancelling |
| Revoked session isn't sold again | `TicketActivities` (Fair Audience): an activity the organizer revoked |
| Transaction removed | `TicketRefunds`: deleting the provider transaction. `TransactionDeletionServiceTest` for the Connector's side |
| Plugins absent | `TicketRefunds`: refunded after it is deactivated. `PurchasePaymentReaders`: the two deactivation tests. `GetTicketsSignupDeletion`: deletion works without the payment and accounting plugins |
| Refund totals | `PurchaseRefundSummaryTest` |
| Organizer's screens | `e2e/user-flows/ticket-refund.spec.js`, `e2e/ticket-session-refund.spec.js` |

API specs are in `fair-events/src/API/__tests__/` unless noted.

## Not covered

- Which refunds are offered, such as for checked-in tickets or tickets without
  a recorded price: see `Services\TicketRefunds`, and #2948 for matching.
- Where payments are available: #2949.
- Deleting a whole registration:
  [REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md).
