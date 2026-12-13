## Purpose

A container for content that should only be public while an event's ticket
sales are open, such as booking instructions or a purchase button. Editors
prepare the content ahead of time; visitors see it during a sale period and
not before, between, or after sale periods.

It complements the Event Signup block's closed-sales pattern, which covers
the opposite state.

## Event

- **Current event** (default, `eventDateId` 0): the event the post belongs
  to. On a recurring event's page, a date-style `?event_date=YYYY-MM-DD`
  value selects a date within that series, as in Event Signup.
- **A chosen event**: set in the block sidebar, for use on any page. An
  explicit choice wins over the current event.

All dates of a series share the series' sale schedule.

## Visibility

- The nested content shows while the event has an active sale period, using
  the same schedule as Event Signup: site-local start and end days, default
  first start and last end, and gaps between periods.
- Capacity, ticket prices, sold-out ticket types, and payment setup have no
  effect.
- When hidden, or when no event can be resolved, the block outputs nothing:
  no nested content and no empty wrapper. Nested blocks are not rendered at
  all, so their render callbacks do not run.
- The schedule is evaluated when WordPress renders the page. A full-page
  cache can keep serving the earlier state until it expires or is purged.

## Composition

- Top-level block, no parent restriction.
- **Inner blocks:** any ordinary content block, including Buttons. The block
  saves its inner blocks; the nested content stays editable in the editor
  regardless of the sale state.
