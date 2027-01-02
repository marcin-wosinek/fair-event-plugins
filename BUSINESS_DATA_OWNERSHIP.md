# Business data ownership

Which Fair plugin owns each business concept, and what the other plugins may
do with it. Read this before adding a write, a copy or a deletion that touches
another plugin's data (#2926).

Two kinds of statement appear below, and they are kept apart:

- **Rule:** the intended ownership. New code follows it.
- **Today:** what the code on `main` does. Where it breaks a rule, the text
  names an exception (E1–E14) listed in [Known exceptions](#known-exceptions).
  An exception is recorded, not approved: don't copy it into new code.

## Contents

1. [Owners](#owners)
2. [Rules for every concept](#rules-for-every-concept)
3. [Shared identifiers](#shared-identifiers)
4. [Derived data and snapshots](#derived-data-and-snapshots)
5. [Concepts](#concepts)
6. [Known exceptions](#known-exceptions)
7. [Relation to the payment history migration](#relation-to-the-payment-history-migration)

## Owners

Each concept has exactly one owner.

| Business concept               | Owner                   | Main records                                                                                       |
| ------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------- |
| Event and occurrence           | Fair Events             | `fair_event_dates`                                                                                 |
| Registration and ticket        | Fair Events             | `fair_events_signups`, `fair_events_tickets`, `fair_events_ticket_activities`                      |
| Participant profile            | Fair Audience           | `fair_audience_participants`                                                                       |
| Mailing consent                | Fair Audience           | `email_profile` and `status` on the profile, `fair_audience_mailing_requests`, `fair_audience_email_consent_log` |
| Payment provider interaction   | Fair Payments Connector | `fair_payment_transactions`, `fair_payment_line_items`, `fair_payment_log`, saved settlements      |
| Ticket purchase history        | Fair Events             | `fair_events_signup_payment_links`, `fair_events_ticket_refunds`                                   |
| Accounting and reconciliation  | Fair Finance            | `fair_payment_financial_entries`, `fair_payment_budgets`, `fair_finance_settled_sales`, bank accounts, reconciliation decisions  |
| Form definitions and answers   | Fair Form               | Question blocks, `fair_audience_questionnaire_submissions`, `fair_audience_questionnaire_answers`  |

**A table prefix does not name the owner.** Fair Finance's entries and budgets
start with `fair_payment_`, and Fair Form's answers start with
`fair_audience_`, because the tables predate the plugins that own them now.
The table above decides.

The owner's experimental companion counts as part of the owner. For example,
Fair Audience Experimental may create participant profiles.

## Rules for every concept

1. **Only the owner changes a record's state.** A consumer asks the owner
   through a method, REST route or hook the owner publishes. It never runs SQL
   writes against the owner's tables.
2. **Calling the owner's model is not enough.** A consumer that calls
   `EventTicket::cancel()` itself decides when a ticket is cancelled. Prefer an
   owner service that holds the whole transition, such as
   `PurchaseLifecycle::record_attempt()`.
3. **Consumers store the owner's ID**, and copy a value only as a
   [snapshot](#derived-data-and-snapshots) with a stated purpose.
4. **Deletion stays with the owner.** The owner announces it with a hook, and
   each consumer detaches or removes its own records.
5. **Optional means optional.** A consumer guards every call
   (`class_exists()`, `method_exists()`, or `PaymentGateway` for payments). When
   the owner is absent, it does one of:
    - skips the extra feature and keeps its own record;
    - refuses with a 503 when continuing would lose or misstate data;
    - reports the information as unavailable. Unavailable is never shown as
      zero, "no" or "deleted".
6. **Deactivating a plugin doesn't delete its data.** A check that protects
   records reads them even while their plugin is inactive, as
   `EventDateDeletion` does.

## Shared identifiers

IDs are plain integers without foreign keys, so any of them can point at a row
that no longer exists.

| ID                                  | Names                                                                              | Don't confuse it with                                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `event_date_id`                     | One `fair_event_dates` row: a single event, a series master or one occurrence      | `event_id`, the linked WordPress post                                                                        |
| `event_id`                          | The linked post, shared by a series and absent for an unlinked event               | An occurrence. Resolve it with `EventDates::get_resolved_event_id()`; generated occurrences don't store it   |
| `signup_id`                         | One registration, which is also one **purchase**, on one event date                | A person, or a payment                                                                                       |
| `ticket_id`                         | One admission of a purchase                                                        | `ticket_type_id`, what is on sale                                                                            |
| `transaction_id`                    | One payment **attempt**                                                            | A purchase. A retry is a new attempt; one attempt may pay for several purchases                              |
| Payment link `id`                   | One purchase tied to one attempt in one role                                       | `signup.transaction_id`, which only points at the latest attempt                                             |
| `participant_id`                    | One Fair Audience profile                                                          | The WordPress `user_id`, or an email address                                                                 |
| `event_participant_id`              | A **relationship**: one participant's role on one event date                       | A registration. Several purchases on a date share one relationship                                           |
| `purchaser_` / `holder_participant_id` | Who bought a ticket, and who holds it now                                       | Each other, once a ticket was transferred                                                                    |
| Financial entry `id`                | One accounting line in Fair Finance                                                | A transaction. One bank entry may cover many                                                                 |
| Settled sale `id`                   | One event cash sale settled by a budget transfer                                   | A financial entry, although the event's cash list shows both (`kind` tells them apart)                        |

- Store the most specific ID. Registrations, answers and entries belong to an
  `event_date_id`, not to the post.
- Never infer an ID link from a matching email, name, amount or an
  administrator-editable column. The transaction's `participant_id` and
  `event_date_id` can be edited, so purchases come from payment links only.
- An ID that finds nothing means "source unavailable". It isn't permission to
  delete the record that holds it.

## Derived data and snapshots

Decide which of these a value is before storing or displaying it.

| Kind         | Rule                                                                                 | Examples                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Live**     | Read from the owner on every request; keep only the ID                               | Transaction status and total in `PurchasePaymentHistory`; the budget an event links to; ticket purchaser and holder names in the get-tickets list                                      |
| **Derived**  | Can be rebuilt from the source, and is rebuilt when the source changes. Never edited | The Audience relationship a confirmed registration produces; Statistics revenue; the reconciliation's `needs_review` state, from comparing a hash of current facts with the reviewed one |
| **Snapshot** | Records what was true at one moment. A later change to the source doesn't alter it   | A registration's name, surname and email; a payment link's allocated amount and currency; an answer's question text, type and value; the reviewed facts of a confirmed reconciliation     |

**Refreshing derived data.** The owner announces a change once it is
committed, and the consumer repeats its projection safely. When a paid
Audience purchase is applied, Fair Events commits its purchase, then fires
`fair_events_purchase_payment_applied`. Fair Audience projects that onto the
relationship, and Fair Events' recovery cron retries an interrupted step.

**Preserving snapshots.** Editing a profile after a purchase changes what is
live and nothing else:

| Shown after the profile is edited                           | Value            |
| ----------------------------------------------------------- | ---------------- |
| Registration name and email in the get-tickets list         | As registered    |
| Purchase name in the Connector's transaction view           | As registered    |
| Ticket purchaser and holder in the get-tickets list         | Current profile  |
| Newsletter consent in the get-tickets list                  | Current profile  |
| Respondent name and email of a form response                | Current profile  |
| The answers in that response, including a typed name        | As submitted     |

Two values for one person can therefore appear side by side (E12). A new
screen says which one it shows.

An owner may correct its own snapshot on purpose. An organizer can change the
name on a registration, and that never changes the profile.

**When the source is unavailable:**

- Fair Audience inactive or the profile deleted: a ticket shows its purchaser's
  name and email from the registration. A ticket given to someone else names nobody
  (`available: false`), rather than its purchaser.
- Payment tables missing: purchase history returns its links with
  `payment_information: unavailable`.
- Transaction deleted: the link stays, with `transaction_missing: true` and its
  allocated amount.
- Fair Finance inactive: the event finance summary is `incomplete` and names
  `finance_inactive`. Costs are null, not 0.

## Concepts

### Event and occurrence

**Owner: Fair Events.**

- **Created and updated** through `fair-events/src/API/EventDatesController.php`
  and `Models\EventDates`. Generated occurrences follow their series master
  unless they carry an override.
- **Retired** by `Services\EventDateDeletion`. It refuses with a 409 while
  registrations, signed-up or pending relationships, tickets, payments or a covering
  series pass exist, including records of inactive plugins. After the commit it
  fires `fair_events_event_date_deleted` for each date.
- **Consumers may** store `event_date_id`, read timing and titles through
  `EventDates`, and remove their own records on the deletion hook. They don't
  write timing, status or occurrences.
- **Without Fair Events,** other plugins keep the stored `event_date_id` but
  can't resolve or validate it. Fair Form lists an empty event name, Fair Finance
  shows no event details, and the Connector rejects a new event date on a
  transaction, since nothing answers `fair_payment_validate_event_date_id`.

### Registration and ticket

**Owner: Fair Events.**

- **Created** by `POST fair-events/v1/get-tickets`: a registration
  (`EventSignup`), one ticket per admission (`EventTicket`) and its activities
  (`EventTicketActivity`). An unpaid one holds its places for 15 minutes.
- **Confirmed or failed** by `Services\PurchaseLifecycle`, from payment links.
  `Services\TicketCapacity` alone decides whether places are left.
- **Retired** by hold expiry (the row stays, `expired`), a failed payment,
  deletion of the registration
  ([REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md)), or explicit
  revocation. For a confirmed ticket or one of its sessions, revocation is what
  ends admission and releases places: `Services\TicketRevocation`, also for
  **Cancel ticket** on Fair Audience's Audience tab (#2953), which adds its
  relationships to that transaction. **A refund, partial or full, retires
  nothing.**
  See [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md).
- **Consumers may** store `signup_id` or `ticket_id` and follow the
  `fair_events_signup_*` and `fair_events_ticket_*` hooks.
- **Its link to a profile** (`participant_id`) belongs to the registration, as
  do the name, surname and email typed for it. Fair Audience sets the link
  while the registration is created, through `EventSignup::update_participant()`.
  An empty link is never filled later:
  [REGISTRATION_PROFILE_LINKING.md](./REGISTRATION_PROFILE_LINKING.md).
- **Fair Audience's relationship is not a registration.** It says someone is
  interested, signed up, awaiting payment or a collaborator. For a get-tickets
  purchase it is derived: `SignupHookBridge` creates and updates it.
- **Today** the direction is reversed for Fair Audience's own signup route, and
  for organizer edits of someone already signed up. There the relationship is
  written first and Fair Events brings the purchase in step with it (E1). Fair
  Audience also edits a ticket's type or check-in on their own by calling
  Fair Events' models (E2). Cancelling one is Fair Events' own transition,
  described in
  [TICKET_PAYMENT_LIFECYCLE.md § Revocation](./TICKET_PAYMENT_LIFECYCLE.md#revocation).
  So are creating one for a participant an organizer signs up, moving one,
  changing its activities, deleting one and giving one to someone else,
  described next.
- **Without Fair Audience,** registrations, tickets and capacity work in full.
  There is no profile, relationship or transfer to another participant.
  **Without Fair Events,** Fair Audience can't record a purchase: see
  [Ticket purchase history](#ticket-purchase-history).

#### Moving a ticket to another date

`Services\TicketMove::move()` in Fair Events moves one ticket to another active
date of its recurring event (#2952). An organizer asks for it on Fair Audience's
Audience tab.

- **Fair Events** decides whether the ticket may move and whether there is
  room. It writes the ticket's date, the capacity flags, the override history
  and the move receipt. Places are counted from tickets, so the source places
  are released and the destination ones taken together.
- **Fair Audience** authorizes the organizer and maintains the relationships
  derived from tickets. It passes `TicketOperations::follow_move()` as a
  callback, which admits the holder on the destination and reconciles the
  purchaser on the source.
- **One transaction.** The callback runs after Fair Events' writes and before
  the commit. When it returns false or a `WP_Error`, or throws, everything on
  both dates is undone. A callback must not start or end a transaction, or do
  anything that can't be rolled back, such as sending an email. The caller
  names the tables it writes to. A move is refused before the first write
  unless all tables use InnoDB on the same connection.
- **Retry.** With a request ID, a saved move leaves a receipt in
  `fair_events_ticket_moves`, bound to the organizer, ticket, both dates and the
  reason. Repeating the request returns that move and writes nothing, also
  after the ticket moved again. A move that was undone leaves no receipt.
  Receipts hold no personal data and are kept.
- **Compatibility.** A caller checks
  `TicketMove::supports( <contract version> )` before moving, or offering to.
  It is false until the database upgrade that adds receipts has run. A change to
  the arguments, the callback or the replay raises `CONTRACT_VERSION`. Fair
  Audience refuses with 503 `fair_events_unavailable` and changes nothing.
- **Without Fair Audience,** the service works without a callback.

#### Changing a ticket's activities

`Services\TicketActivityChange::change()` in Fair Events gives one ticket an
organizer's complete selection of activities (#2957). It comes from the ticket
editor on the Audience and List tabs, through Fair Audience's ticket route.

- **Fair Events** decides whether the ticket may take the selection and whether
  there is room. It releases what was left out, reserves what is new, and
  leaves the rest as it is: status, hold and name. It writes the capacity flags,
  the override history and the receipt. A ticket type and check-in submitted
  with the activities are saved in the same step. An empty selection releases
  every activity if the type allows it, and the ticket still admits its holder.
- **Fair Audience** authorizes the organizer and passes
  `TicketOperations::follow_activity_change()` as a callback. It checks that
  the ticket's holder has a relationship on its date, and never changes that
  relationship. Without one it refuses with 409 `ticket_holder_not_listed`:
  repairing links isn't part of the edit. When the ticket was made from the
  relationship, activities recorded there are marked as carried over to the
  ticket, so a removed one isn't listed or synced back.
- **One transaction** works as for moving a ticket. The callback receives the
  ticket and the activity IDs it had before and has now. It isn't called when
  nothing changed. A refusal by it with a 4xx status is passed on; any other
  failure is `relationship_update_failed`.
- **Retry.** With a request ID, a saved edit leaves a receipt in
  `fair_events_ticket_activity_changes`, bound to the organizer, date, ticket,
  submitted values and reason. Repeating the request writes nothing, also after
  the ticket was edited again or moved. Without an ID, asking for what the
  ticket already has changes nothing.
- **Compatibility** works as for moving a ticket, with
  `TicketActivityChange::supports( <contract version> )`.
- **Without Fair Audience,** the service works without a callback.

`fair-audience/src/API/__tests__/TicketActivities.api.spec.js` covers success,
refusals, a failure at each step, retry and an upgraded site;
`ActivityCapacity.api.spec.js` covers concurrent requests for the last place.

#### Creating a ticket for a participant

`Services\TicketCreation::create()` in Fair Events creates the ticket of a
participant an organizer signs up (#2955): added as **Signed up** on their own
or in a batch, or listed already and given that role. Adding someone as
interested or as a collaborator admits nobody, so it only writes the
relationship.

- **Fair Events** decides whether there is room and whether the ticket type and
  activities can be chosen. It writes a free, confirmed registration with one
  ticket, its activities, the capacity flags, the override history and the
  receipt. Going past a limit takes a reason. No payment is started or
  completed.
- **Fair Audience** authorizes the organizer, validates the participant and
  passes `Services\ParticipantAdmission`'s callback, which writes the
  relationship and its activities.
- **One registration per relationship.** The registration names the
  relationship in `legacy_event_participant_id`, as one derived by
  `ShadowPurchases` does. A later sync or recovery therefore finds it and never
  derives a second one. A participant admitted by another purchase or ticket
  keeps it: only the relationship changes. A registration that ended with the
  role is confirmed again when the role comes back, and needs its places again.
  A ticket cancelled, refunded or moved on its own never comes back.
- **One transaction** and **compatibility** work as for moving a ticket, with
  `TicketCreation::supports( <contract version> )`. A refusal by the callback
  with a 4xx status is passed on; any other failure is
  `relationship_update_failed`.
- **Retry.** With a request ID, a saved creation leaves a receipt in
  `fair_events_ticket_creations`, bound to the organizer, date, participant,
  reason and submitted details. Repeating the request returns that ticket and
  writes nothing, although the participant is listed and the date may be full
  by then. In a batch each participant is saved on their own under an ID
  derived from the batch's, so repeating it adds only those it missed.
- **Without Fair Audience,** nothing calls the service.

`fair-audience/src/API/__tests__/TicketOperations.api.spec.js` covers success,
refusals, a failure at each step, retry and concurrency for both transitions.

#### Deleting a cancelled ticket

`Services\TicketDeletion::delete()` in Fair Events deletes one cancelled ticket
(#2954). An organizer asks for it on Fair Audience's Audience tab. Deleting a
whole registration is separate: see
[REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md).

- **Fair Events** decides whether the ticket may be deleted: only a cancelled
  one, since cancelling is what ends admission and frees places. It sets
  `deleted_at` and releases the ticket's activity reservations. Both rows stay,
  the reservations as `cancelled`: refunds of the purchase's other tickets are
  worked out from them. The purchase, payments, refunds, over-capacity flags and
  sibling tickets don't change, and nothing is refunded.
- **Fair Audience** authorizes the organizer and passes
  `TicketOperations::follow_deletion()` as a callback. It reconciles the
  purchaser, and the holder when that is someone else, with the active tickets
  they have left on the date. Without one, a role that came from a registration
  becomes `interested`, or the independent role it had raised. An independent
  role and a row of unknown origin stay exactly as they are, and so does the
  participation of a registration that was deleted before.
- **Fair Form** detaches the ticket's responses on
  `fair_events_tickets_deleting`, inside the same transaction. It names the
  table it writes to through the `fair_events_ticket_deletion_tables` filter. Any
  other listener that writes does the same.
- **One transaction.** The date, the ticket and its reservations are locked in
  that order and checked again. When a listener's query fails, or the callback
  returns false or a `WP_Error`, or throws, everything is undone and the
  organizer is told to try again. The callback has the same limits as a move's,
  and a deletion is refused before the first write unless all tables use InnoDB
  on the same connection.
- **Retry.** `deleted_at` is the receipt. Repeating the request for a ticket
  already deleted on that date succeeds and writes nothing. An unknown ticket,
  or one on another date, is a 404.
- **Compatibility.** A caller checks
  `TicketDeletion::supports( <contract version> )` first. Fair Audience refuses
  with 503 `fair_events_unavailable` and changes nothing.
- **Without Fair Audience,** the service works without a callback.

The same spec covers success, each kind of role, refusals, a failure at each
step, retry and concurrency.

#### Giving a ticket to someone else

`Services\TicketAssignment::assign()` in Fair Events gives one ticket to
another holder (#2956): an existing participant, or one created in the same
step. An organizer asks for it on Fair Audience's Audience tab.

- **Fair Events** decides whether the ticket may change holder and whether the
  organizer saw its current one. It writes the holder, the transfer and the
  receipt. The purchaser, payment, activities and the purchase's other tickets
  stay. The place is handed over with the ticket, so no capacity is needed,
  and a full date refuses nothing.
- **Fair Audience** authorizes the organizer and keeps the profiles. It passes
  two callbacks. The first returns the new holder, creating the profile when
  needed. The second, `TicketOperations::follow_assignment()`, lists the new
  holder on the ticket's date and reconciles the former one on every date the
  ticket admits to, which for a series pass is more than one.
- **The former holder** stays signed up on a date while a ticket or pass they
  still hold admits them. Otherwise a signed-up role that came from a
  registration becomes interested, or the independent role it had raised. An
  independent role, one of unknown origin and one awaiting payment stay. The
  same check runs for the purchaser when a purchase is confirmed, so paying for
  a ticket already given away doesn't sign them up.
- **The purchase no longer follows its purchaser's relationship** (E1) while
  someone else holds its ticket: `ShadowPurchases` doesn't cancel it, and
  `TicketCreation` doesn't reuse it.
- **One transaction** and **compatibility** work as for moving a ticket, with
  `TicketAssignment::supports( <contract version> )`. A refusal by the first
  callback with a 4xx status is passed on. When the second fails, the result is
  `relationship_update_failed`. Either way nothing is saved, including a new
  profile.
- **Retry.** The request ID is required. A saved change leaves a receipt in
  `fair_events_ticket_assignments`, bound to the organizer, ticket, date,
  expected holder and new holder. It is looked up before the checks its own
  success would fail, such as an email that exists by now. Repeating the
  request returns that change and writes nothing, also after the ticket was
  given on. A receipt names no participant, only the transfer. The details of a
  new participant are part of a hash keyed with the request ID, which itself is
  stored only as a hash.
- **Without Fair Audience,** its route is absent and nothing calls the service.

`fair-audience/src/API/__tests__/TicketAssign.api.spec.js` covers success,
refusals, a failure at each step, retry and concurrency.

### Participant profile

**Owner: Fair Audience.**

- **Created and updated** through `Models\Participant` and
  `Database\ParticipantRepository`, by organizers, imports, public forms and
  the bridge from a registration. Forms and registrations share
  `Services\ParticipantProfiles`: they create a profile only for an unknown
  email, and never overwrite the name or consent of a known one. A profile
  needs a name or an email address; one without a name is shown to organizers
  by its email, and no name is guessed. A registration for an event without a
  linked post gets no profile or relationship. Who is matched, and when, is in
  [REGISTRATION_PROFILE_LINKING.md](./REGISTRATION_PROFILE_LINKING.md).
- **Retired** in two ways that differ:
    - `ParticipantAnonymizationService` (the person's own request) blanks the
      profile, marks it with `anonymized_at` and keeps its row. A marked
      profile can't be edited or get new records. The consent history and
      entries still to be written go in the same transaction as the profile's
      identity. It also deletes the
      person's links and answers in the tables of the retired Polls feature
      (`Database\LegacyPollRecords`), with or without Fair Audience
      Experimental. An upgrade keeps those tables; nothing else reads or
      writes them, and a new installation has none.
    - Deletion by an organizer removes the profile, its feeds and pending
      confirmations. It is refused while a withdrawal of that person is still to
      be logged. The consent history stays. The organizer can choose to erase
      the linked form responses too.
    - Both go through `Services\ParticipantCleanup::remove()`, which has every
      owner clean up its own records:
      [Removing a person from other records](#removing-a-person-from-other-records).
- **Consumers may** store `participant_id` and take a name or email snapshot
  for their own record, as a registration does.
- **Fair Form** passes the typed email to `Services\FormSubmissions` and stores
  the participant ID it returns. When Fair Audience is inactive, too old to
  have that service, or failing, the submission is stored with no participant,
  and nothing links it later.
- **Without Fair Audience,** registrations keep their own name and email, and
  Fair Form stores answers with no participant. Reactivating it links none of
  them: a matching email doesn't prove who registered.

#### Removing a person from other records

When a profile is deleted or anonymized, each owner changes its own records
(#2943). Amounts, currencies, statuses and dates never change.

| Record                                 | Owner                   | Profile deleted                                      | Profile anonymized                                  |
| -------------------------------------- | ----------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| Registrations, tickets, transfers      | Fair Events             | Link cleared; the name and email typed for it stay   | Link cleared; name, surname and email cleared       |
| Form responses                         | Fair Form               | Link cleared, or erased when the organizer chose it  | Erased with their answers                           |
| Transactions                           | Fair Payments Connector | Link cleared, also in the metadata                   | Also the buyer's identity in the metadata           |
| Finance entries                        | Fair Finance            | Link cleared                                         | Link cleared                                        |

On a ticket and a transfer each role has its own link. Only the removed
person's is cleared. While Fair Events takes payments without the Connector, it
stands in as the owner of transactions.

**Why a link is empty.** Every nullable link has a state column beside it
(`participant_link_state`, `purchaser_link_state` and so on), with a value from
`FairEventsShared\Participants\LinkState`:

- `linked`: it names a participant.
- `never_linked`: the record was created without one, and says so.
- `cleared`: it was emptied on purpose. Who it named is not kept.
- `unknown`: the record is older than the states.

**Only `never_linked` may be filled automatically.** A matching email never
settles the others. The ID and its state change in one statement. A record
derived from another one, such as a transaction or an entry, takes over a
`cleared` state.

**The handler contract.** An owner calls `CleanupOwner::register()` with its
slug and a handler: `( int $participant_id, string $action, int $limit ): array`.

- `$action` is `delete`, `delete_responses` or `anonymize` (`LinkCleanup`).
- It changes at most `$limit` rows of its own plugin and is safe to repeat.
- It answers with `LinkCleanup::acknowledge()`: `complete` only when nothing it
  stores names the participant, `partial` when more is left. Any other answer,
  an exception or no handler leaves the work pending.

**The queue.** `fair_audience_participant_cleanup` holds one row per
participant and plugin: the ID, action, dates and status, no contact details.

- Rows are prepared before the profile changes and count only once it did. A
  request that stopped half-way is settled by what the profile looks like.
- Fair Form erases responses first while it is active. If that fails, the
  profile stays as it was and the action can be repeated.
- Unfinished work is tried again every five minutes, by an organizer under
  **Data cleanup** on the participants list, and when the plugin returns. It
  never expires and can't be dismissed.
- For a plugin that isn't running, `LinkedRecords` only looks: no table or no
  matching row completes the work. Tables that can't be read keep it pending.
- A pending deletion can be raised to an anonymization. Records detached
  before that can no longer be found.

**Older links.** After an upgrade, or when Fair Audience or the owner returns,
`LinkRepair` clears links to profiles that no longer exist, in batches that
resume. It does nothing unless the participants can be read and there is at
least one, and leaves work that is still queued alone. Profiles that only look
anonymized by an earlier version are proposed to an organizer, who confirms
each one.

`fair-audience/src/API/__tests__/ParticipantCleanup.api.spec.js` covers this.

### Mailing consent

**Owner: Fair Audience.** Consent belongs to a profile. Buying a ticket,
answering a form or having an email address on file is not consent.

- **States.** `email_profile` is `minimal`, `marketing` or `declined`.
  Marketing email goes only to `marketing` with `status` `confirmed`; `status`
  is `pending` only for a profile imported from another site, whose address is
  not confirmed here. Weekly event feeds are a separate choice.
- **Requested** by a ticked checkbox at checkout or a public signup form. A
  request is a row in `fair_audience_mailing_requests`, never a change of the
  profile, so the person keeps receiving exactly what they received before.
  `Services\MailingRequests` starts, renews and ends it. An ended request keeps
  its outcome (`confirmed`, `granted`, `cancelled` or `expired`) without the
  waiting choices, until a new request replaces it. A request lasts a
  week from the last time the person asked, each emailed link lasts 48 hours,
  and an organizer can resend the link without moving the deadline. A request
  from an audience import doesn't expire. Public forms answer the same for known
  and unknown addresses.
- **Granted** by confirming the link of the current request
  (`Services\EmailConfirmation`), by a signed-in user's own subscription, or by
  an organizer, who edits the profile or records verbal consent, which only
  upgrades `minimal`. A direct grant ends a pending request.
- **Withdrawn** on the subscription page (`ManageSubscriptionPage`), which
  accepts `minimal` or `marketing`. **Resubscribing** there takes effect at
  once, because the page's link already proves the address. Resubscribing from
  a public form needs a new confirmation. Withdrawing also cancels a pending
  request, and its link stops working.
- **Evidence** is `fair_audience_email_consent_log`, which is insert-only.
  **Rule:** every change of `email_profile` adds a row with the previous and
  new value, the source, the UTC time and the acting user, if any. Requests,
  their outcomes and unchanged saves add none. `Services\MailingRequests` is the
  only writer: `change_permission()` for an existing profile and
  `create_profile()` for a new one, which imports of Fair Audience Experimental
  call too. `Participant::save()` never changes the permission of an existing
  profile. The option `fair_audience_consent_log_complete_since` holds the time
  since which the log is complete; earlier changes are not reconstructed.
- **When the log can't be written,** a grant, taking back a decline, or a new
  profile with consent is refused and can be repeated. A withdrawal or decline
  takes effect, and its entry waits in the profile's `unlogged_withdrawals`
  column with its original time, source and actor. The five-minute tick
  (`PendingSubscriptionTimeoutHooks`) writes it later and never changes the
  current permission. Until then administrators see a notice, which is read
  from that column.
- **Anonymizing** deletes the log entries, those still to be written and the
  request, and adds no entry. People anonymized before #2942 keep the entries
  they were told would be kept.
- **Consumers may** pass on an explicit request, such as a ticked checkbox,
  and display the current state. They don't set `email_profile` or `status`,
  and don't use their own copy to choose recipients. A registration's
  `mailing_opt_in` only records what was ticked at that checkout.
- **Fair Form** passes a ticked checkbox and the chosen categories to
  `Services\FormSubmissions` once the answers are stored. For a current
  subscriber the categories are ignored, and they are emailed the link to their
  subscription page: a typed address doesn't prove who is asking. Earlier Fair
  Form versions mark the profile `pending` and create a token instead;
  `Participant::save()` and `create_token()` turn that into a request.
- **Without Fair Audience,** a request can't become consent. Fair Form keeps
  the answers and skips the profile, request and confirmation email.

### Payment provider interaction

**Owner: Fair Payments Connector.** It owns requests to Mollie, attempts
(transactions and line items), provider status, fees, imported settlements and
the payment log.

- **Created and updated** through `TransactionAPI`, the webhook and status
  sync. Status changes are announced with `fair_payment_paid`,
  `fair_payment_failed` and `fair_payment_status_changed`. Refund requests go
  through `RefundAPI`.
- **One Mollie payment per attempt.** `PaymentAttempt`, shared by both plugins,
  keeps the request's key in `provider_attempt_key` and finds a payment whose
  creation was never answered
  ([contract](./TICKET_PAYMENT_LIFECYCLE.md#one-payment-for-an-attempt)). Only
  the plugin handling payments writes the key.
- **Facts are read-only to consumers:** amount, currency, status, fees and
  settlement movements. A consumer may copy them as evidence of a decision,
  never as a second current value.
- **The payment log is diagnostic.** `PaymentLogRepository` keeps a fixed list
  of context fields, and rows are pruned after 90 days by default. Never use it
  as payment or purchase history.
- **Retired** by `TransactionDeletionService`, which removes local rows only.
  It never refunds or cancels at Mollie, and announces nothing (E5). Purchases,
  tickets, payment links and refunds stay with Fair Events.
- **Without the Connector,** Fair Events handles its own ticket payments:
  `Payments\PaymentGateway` chooses `StandaloneCheckout` and
  `StandaloneRefunds`, using the same tables, statuses and hooks (#2739,
  #2750). This is a designed stand-in, not shared ownership: exactly one plugin
  writes at a time, and the Connector takes over whenever it is loaded. Always
  call `PaymentGateway` from Fair Events. Fair Audience's paid routes don't have
  the stand-in and answer 503 `payment_unavailable` (E14).

### Ticket purchase history

**Owner: Fair Events.** It answers which purchases an attempt paid for, and how
much of it belongs to each.

- **Created** by `PurchaseLifecycle::record_attempt()` before the buyer is sent
  to pay. A payment link stores the role, allocated amount, currency and how it
  was attributed. Every attempt keeps its link, including failed ones.
- **Updated** only by adding links. An organizer resolves an unclear payment in
  Payment history (`Services\PaymentHistoryReconciliation`), which writes an
  audit record and may remove only links made that way.
- **Refunds.** `Services\TicketRefunds` decides what may be refunded, and
  records it beside the unchanged charge. Mollie's refund state still belongs
  to the provider interaction. A refund returns money and changes no ticket;
  every payment and refund transition is in
  [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md).
- **Read** through `PurchasePaymentHistory`. It takes ownership from links
  only, never from metadata, an email or `signup.transaction_id`.
- **An attempt without links names no purchase.** Retry and cancel both answer
  409 (`invalid_retry_state`, `invalid_cancel_state`) and change nothing.
- **Without Fair Events, or with one lacking the lifecycle,** Fair Audience
  refuses with 503 `payment_not_recorded`, reason
  `events_lifecycle_unavailable`. Nothing is charged. Purchase history is
  reported as unavailable.
- **Without Fair Audience or the Connector,** history is recorded and read as
  usual.
- **Deleting a registration keeps its purchase** when it has financial
  history: see [REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md).

### Accounting and reconciliation

**Owner: Fair Finance.** It owns financial entries, budgets, bank accounts, and
the decision that a bank entry settles certain payments.

- **Created and updated** through `Models\FinancialEntry`, `Models\Budget` and
  the REST controllers. `Services\ReconciliationAllocation` plans and writes a
  reconciled entry's allocations for every screen.
- **Decisions keep evidence.** `Services\SettlementReconciliation` stores the
  facts reviewed at confirmation. When the current facts differ, the decision
  shows `needs_review`. Neither the evidence nor the provider's facts change.
- **An archived budget's balance is fixed.** `Services\BudgetArchive` is the
  only writer of `is_active`. Archiving can move the balance to an active budget
  in the same transaction; that transfer keeps `archive_budget_id`, and
  reactivating doesn't reverse it. `Services\BudgetProtection` rolls back any
  entry write that would change what an archived budget holds, on either side of
  a transfer, and answers 409 `rest_budget_archived` naming the budget. Notes
  and tags stay editable. The entry write methods return that `WP_Error`, so
  callers must check for it.
- **A cash sale settled by a transfer is not an entry.** When an organizer keeps
  event cash, `Services\SettledSales` stores the sale and its transfer in one
  transaction, and is the only writer of both. The sale counts once as event
  income; only the transfer changes budgets and appears in Entries. A transfer
  created with the sale is changed and deleted with it. A transfer that existed
  before is only linked, never written, and is released when the sale is
  deleted. Every other write that would change a linked transfer's amount, date,
  budgets or event answers 409 `rest_transfer_settles_sale`, and its budgets
  can't be deleted; notes, tags and participants stay editable. Deleting the
  event date removes its sales and leaves their transfers as ordinary ones.
  Fair Events records and shows settled sales through the REST API, and takes
  the event's cash movement from Fair Finance instead of deriving it.
- **Consumers may** link a budget by ID, as an event does, and read totals.
  They don't create entries or choose allocations. A link to an archived budget
  stays saved and resolves to no budget, with no fallback to another rule, until
  the budget is reactivated. Consumers refuse an archived budget as a new or
  changed choice, and leave a saved one alone in unrelated edits.
- **Without Fair Finance,** payments and purchases are unaffected. Budget
  routes in Fair Events answer 503. **Without the Connector,** entries and
  budgets work, and reconciliation answers 503.

"Reconciliation" and "allocation" each mean two things:

|                | Fair Finance                                     | Fair Events                                       |
| -------------- | ------------------------------------------------ | ------------------------------------------------- |
| Question       | Which payments does this bank entry settle?      | Which purchases did this payment pay for?         |
| Allocates      | A bank entry between budgets and event dates     | A transaction between purchases                   |
| Code           | `SettlementReconciliation`, `ReconciliationAllocation` | `PaymentHistoryReconciliation`, `PaymentLinks` |
| Effect on other | Never changes payment links                     | Never changes entries or bank matches             |

### Form definitions and answers

**Owner: Fair Form.** It owns the question types and their validation, and the
submissions and answers.

- **Definitions** are question blocks. The page or template that contains them
  holds each form's content, and Fair Events holds the shared signup questions
  in its own option. Neither owns the question types.
- **Answers are created** by `Services\QuestionnaireService::save_answers()`,
  which validates that a ticket is on the submission's event date. Each answer
  keeps the question text and type as asked, so editing a form doesn't rewrite
  old answers. The submission and its answers are written in one transaction:
  a failure stores nothing, keeps the answers being replaced, and returns 0.
    - Fair Form's `fair-form-submit` route and Fair Audience's
      `audience-signup` route check answers with `sanitize_answers()` before
      they write anything, so both reject the same answers with the same 400.
      A failed save is a 500 (`questionnaire_save_failed`), and no email about
      the answers is queued. A retry stores one complete response. Repeated
      submissions that succeed stay separate responses.
    - A new participant stays after a failed save. If they asked for marketing
      emails, Fair Audience sends the confirmation request with the first
      retry that saves the answers.
    - Event signups validate before the registration too, but a failed save of
      their answers doesn't fail the registration.
- **Updated** only when the same ticket or signup is submitted again, which
  replaces the whole set. When a ticket is deleted, Fair Form detaches its
  answers and keeps them.
- **Retired** by `QuestionnaireSubmissionRepository`, always the answers first
  and then the submission. If either step fails, the submission stays with its
  participant link, so the deletion can be retried.
    - `delete_by_id()` removes one response, for an organizer using Fair Form's
      REST route. A failure is a 500.
    - `delete_by_participant()` removes every response linked to a
      `participant_id`, when Fair Audience anonymizes the person. It never
      matches by email, name or answer content, so other people's and anonymous
      responses stay. It stops at the first failure and returns false; responses
      erased before that stay erased, and a repeat continues with the rest.
    - Uploaded files and detached responses are kept (E13).
- **Consumers may** collect answers in their own form, save them through
  `QuestionnaireService`, and read them through `TicketAnswers`.
- **Without Fair Audience,** a submission is stored with no participant, and
  the response list and detail still work, with empty respondent fields. Typed names and
  emails remain in the answers. **Without Fair Events,** there is no ticket to
  link and no event name. **Without Fair Form,** signups succeed and answers
  aren't stored.

## Known exceptions

Each is a place where a plugin other than the intended owner writes the data,
or where the record breaks a rule above. They are listed for joint review.
Fixing them is out of scope for this guide.

| #   | Current writer or behaviour                                                                                                                                                                                                                                       | Intended owner          | Consequence                                                                                                                             | Follow-up       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| E1  | Fair Audience's `event-signup` route, and organizer edits or removals of someone already signed up, write the relationship first; Fair Events follows it (`ShadowPurchases`). Signing someone up is not included: see [Creating a ticket for a participant](#creating-a-ticket-for-a-participant)                                                                                                                       | Fair Events             | Two directions of truth for one registration. A failed sync waits for the recovery cron                                                 | #2928, #2927    |
| E2  | Fair Audience edits a ticket's type or check-in on their own, and changes the activities and capacity marks of add-ons, through Fair Events' models. Creating a ticket for an organizer, changing its activities as an organizer, moving, cancelling and deleting one, and giving one to someone else, are not included (`TicketOperations`, `EventParticipantsController`, `EventSignupController`, `EventParticipantRepository`, `SignupHookBridge`, `PaymentHooks`)                           | Fair Events             | Ticket transitions are decided in two plugins, and unavailable without Fair Audience                                                    | #2941           |
| E5  | The Connector's `TransactionDeletionService` clears `transaction_id` on Fair Finance entries with SQL, and fires no hook. Its `Schema` also creates and migrates Fair Finance's tables, and holds the entry–transaction matches (`EntryTransaction`)              | Fair Finance            | Entry amounts stay but their matches go. Other plugins aren't told, so payment links and `signup.transaction_id` keep the deleted ID     | None yet        |
| E12 | Ticket people and form respondents show the current profile beside snapshots of the original                                                                                                                                                                      | Each displaying plugin  | After a profile edit, a historical record shows two names without saying which is which                                                 | #2928           |
| E13 | Erasing a person's responses keeps the files uploaded through them. Responses detached when a profile was deleted, and answers orphaned before #2937, are not found by a later erasure | Fair Form | Uploaded files stay in the Media Library, where only an organizer can remove them. Detached answers can still hold personal data until an organizer deletes them one by one | Uploads need a ticket. Detached responses are intended: the organizer is told before deleting |
| E14 | Fair Audience's paid routes call the Connector's `TransactionAPI` directly instead of Fair Events' `PaymentGateway`                                                                                                                                               | Fair Payments Connector | They refuse payment on a site where Fair Events takes payments itself                                                                   | #2949           |

When you fix an exception, remove its row and update the concept's **Today**
text in the same pull request. When you find a new one, add a row.

## Relation to the payment history migration

[PAYMENT_HISTORY_MIGRATION.md](./PAYMENT_HISTORY_MIGRATION.md) records how
purchases and payment history moved to Fair Events. This guide states the
permanent result:

- Fair Events owns purchases and their links to transactions, on every site and
  without an activation (§2, §8.16).
- The Connector owns transaction amount, currency, status, fees and line items.
  A link's allocated amount and currency are the only copy Fair Events keeps.
- Fair Audience owns profiles and relationships, and participant fee payments.
  It keeps no purchase accounting.

Superseded parts of that document, useful as history only:

- **§3 inventory and §8.1–§8.15 stages.** The gates between stages, the shadow
  writes and the fallback to metadata no longer exist.
- **The Audience ledger** (`fair_audience_event_participant_transactions`).
  Nothing reads or writes it (§8.20). An upgraded site may still hold the table
  until an administrator removes it (§8.21). It is not evidence of a payment's
  purchase.
- **§2's payment row, when the Connector is absent.** Fair Events now stands in
  for it, as described under
  [Payment provider interaction](#payment-provider-interaction).
- **§11 on refunds.** Fair Events has recorded ticket refunds since #2469. The
  contract is [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md).
