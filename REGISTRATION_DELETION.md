# Registration deletion

What deleting a registration in Fair Events does to the records of every Fair
plugin (#2927). This page is the contract: code, dialogs and tests follow it.
Which plugin owns each record is in
[BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md).

A registration is deleted by an administrator with **Delete** on Manage
Event's List tab, or `DELETE fair-events/v1/get-tickets/{id}`. Both name one
registration by its ID, never by person or email.

## Outcomes

| Record                                    | Outcome                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| The selected registration                 | Deleted: it stops counting, admitting and holding places                |
| Other registrations, same person included | Preserved                                                               |
| Participant profile                       | Preserved                                                               |
| Mailing consent                           | Unchanged                                                               |
| Participation created by a registration   | Removed when no qualifying registration of the person remains on the date |
| Independently established participation    | Preserved, with the role it had before the registration                 |
| Participation of unknown origin           | Preserved exactly as it is                                              |
| Ticket purchase history                   | Preserved                                                               |
| Payment provider transaction              | Unchanged                                                               |
| Accounting entries                        | Preserved                                                               |
| Refund                                    | Never initiated implicitly                                              |

A registration with a refund in progress can't be deleted: the request
answers 409 `refund_in_progress`, and nothing changes until the refund's
outcome is known.

## With and without financial history

`Services\RegistrationRemoval` decides in one database transaction, holding
the registration and its tickets locked. A registration has financial history
when it has an amount, a transaction, a payment link of any status, or a
refund.

- **Without it,** the registration, its tickets and its capacity overrides are
  deleted. The response's `outcome` is `deleted`.
- **With it,** only the attendance is removed (`outcome`
  `attendance_removed`). The signup row stays as the purchase, with status
  `cancelled` and `attendance_removed_at` set. Its tickets become `cancelled`
  with the same time; ones cancelled or refunded earlier keep their status.
  Amounts, payment links, refunds and ticket references don't change.

A kept purchase is history for good. Deleting it again succeeds and changes
nothing. A payment that completes later is recorded on it and restores no
attendance. A kept purchase also protects its event date from being deleted,
as any purchase does.

### Finding kept purchases

- **List tab:** "Deleted registrations with purchase history", below the List.
  Each ticket links to its detail page.
- **Finance tab:** "Purchase attempt history" includes them.
- **REST:** `GET fair-events/v1/get-tickets?event_date={id}&attendance=removed`,
  or `attendance=all` for both. The default, `active`, leaves them out.

### Refunding afterwards

Deleting never returns money. To refund, open the ticket from the section
above and use **Refund ticket**, or `POST fair-events/v1/tickets/{id}/refund`.
The usual rules in `Services\TicketRefunds` apply, and each ticket is refunded
on its own.

## Participation in Fair Audience

Each `fair_audience_event_participants` row records its `origin`:

| `origin`       | Set by                                                                          |
| -------------- | ------------------------------------------------------------------------------- |
| `registration` | A get-tickets purchase, Fair Audience's signup route, or a ticket given to someone |
| `independent`  | An organizer adding someone or changing their role, an import, an expressed interest |
| `unknown`      | Every row recorded before origins were tracked                                   |

When a registration raises an independent row, for example an interested
person who registers, `independent_label` keeps the former role. It is
restored when the last registration is deleted or an unpaid one expires.

**Unknown stays unknown.** Nothing is inferred for old rows, so deleting a
registration never removes one. An organizer can remove the person on the
Audience tab, or change their role, which makes the row `independent`.

**A qualifying registration** is any confirmed registration of the person on
that date, or a confirmed ticket there that they hold or bought. If only a
registration awaiting payment remains, the decision waits for its outcome.

## Between the plugins

Fair Events owns registrations and never writes Fair Audience's tables. With
the deletion it stores each event date and participant the registration
counted for in `fair_events_registration_removals`, and after the commit fires
`fair_events_registration_removed` (`$signup_id, $outcome`).

Fair Audience's `RegistrationRemovalSync` settles each stored row and then
removes it. It runs on the hook, on activation, and every five minutes with
the expired-signup cleanup. Settling a row twice changes nothing.

- **Fair Audience inactive:** the deletion works, and its rows wait until Fair
  Audience is active again.
- **Fair Payments Connector or Fair Finance inactive:** the deletion works the
  same. Financial history is recognised from Fair Events' own records, and no
  provider is contacted.

## Not covered

- Cancelling, deleting or refunding **one ticket** keeps the registration:
  see [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md) and, for
  Fair Audience's actions,
  [BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md#deleting-a-cancelled-ticket).
- Deleting a **transaction**: see
  [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md#removing-a-transaction).
- Deleting a **participant** keeps the registration: see
  [Removing a person from other records](./BUSINESS_DATA_OWNERSHIP.md#removing-a-person-from-other-records).
- `EventSignup::delete()` is the physical deletion only. Don't call it for an
  administrator's deletion; call `RegistrationRemoval::remove()`.

Tests: `fair-events/src/API/__tests__/GetTicketsSignupDeletion.api.spec.js`.
