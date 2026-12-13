## Purpose

The signup and ticketing form for one event date. Visitors choose a ticket
type (and options or sessions where configured), enter their details, answer
any questions, and sign up — paying through Fair Payments Connector when the
ticket has a price. This is the block to use for all new signup forms; it
replaces `fair-events/get-tickets` and `fair-audience/event-signup`.

## Composition

- Top-level block, no parent restriction.
- **Inner blocks (optional):** form content shown inside the form, after the
  ticket and personal-details fields:
  - always: `core/heading`, `core/paragraph`, `core/list`;
  - when Fair Form is active: the question blocks
    `fair-form/fair-form-short-text`, `-long-text`, `-email`, `-phone`,
    `-url`, `-date`, `-datetime`, `-select-one`, `-radio`, `-multiselect`,
    `-consent`, and `-conditional`.

  `fair-form/fair-form-file-upload` and
  `fair-form/fair-form-mailing-signup` are deliberately **not** allowed
  here (there is no vetted anonymous-upload path, and mailing consent has its
  own checkbox). Questions are answered once per signup and stored with it.
- The block saves its inner blocks; with none it serializes as a
  self-closing comment.
- **Site-wide blocks:** an administrator can add blocks shown in every
  signup form on the site under Fair Events → Settings → Event Signup (the
  same text blocks and questions, with conditions limited to other shared
  questions). They render before the block's own inner blocks and are not
  saved in the post. Shared questions answer under `shared_<key>`, so a
  shared and an event question with the same key keep separate answers. A
  form whose own question key equals a shared one's effective key shows an
  error and cannot be submitted.
- **Language variants (Polylang):** each configured Polylang language may
  have its own shared blocks, picked by the language of the post the form
  is rendered on. A language without a variant, a post without a language,
  and a site without Polylang use the site-wide blocks; a saved empty
  variant shows none. The form carries a signed `data-form-context`
  (host post and event), sent as `form_context`, so the server requires
  and labels shared answers from the same variant the form showed. Requests
  without it keep the earlier behaviour.

## Attributes

- `eventDateId` — which event date to sign up for. `0` (default) resolves, in
  order: the `?event_date=` URL parameter scoped to the current post's series,
  then the current post's own event date. Set it only to place the form on a
  page that is not linked to the event.
- `submitButtonText` — submit button label (default "Get Tickets").
- `showTicketPrice` — show prices next to ticket types.
- `showOptionPrices` — show prices next to add-on options/activities.
- `showKeepInformed` — show the "Keep me informed about future events"
  checkbox. When hidden, the signup grants no mailing consent.
- `closedSalesPatternId` — the synced pattern shown in place of the form
  once online ticket sales have closed. `0` (default) uses the defaults from
  **Fair Events → Settings → Event Signup**, and without one the standard
  "Online ticket sales for this event have closed." notice. Set it in the
  block settings under **Form Settings → Closed sales pattern**.
- `isEditorPreview` — internal; the editor sets it on its server-side preview.
  Never set it in saved content.

## Prerequisites

- An event date: the current post must be a `fair_event` post or linked to an
  event date, or `eventDateId` must point to one. Without one the block
  renders "Event Signup: could not resolve an event date for this page."
- Ticket types and prices are configured on the event's **Prices** tab. A
  free ticket type produces a plain signup; priced ticket types need Fair
  Payments Connector connected to Mollie.
- Fair Audience (optional) adds participant recognition, prefill, group
  pricing, and signed-up state for returning visitors.
- Fair Form (optional) provides the question blocks.

## Rendering

Renders `.fair-events-get-tickets` containing the signup `form`, nested
questions in `.fair-events-event-signup-questions` (site-wide blocks first,
in `.fair-events-event-signup-shared-blocks`), and, after a payment
redirect, a payment-status card. The baseline markup is identical for every
visitor (safe for full-page caches); per-visitor details are loaded by the
frontend script from `GET /wp-json/fair-events/v1/get-tickets/viewer-context`.

## Closed sales pattern

Once online ticket sales for the event date have definitively ended (every
sale period is over), the block shows the selected pattern instead of the
standard closed-sales notice — for example a waitlist link or door-sale
details. Future sale periods, gaps between periods, and temporary payment
problems keep their own notices, and a visitor returning from a payment still
sees their transaction status first.

- Only published, synced patterns without a password can be chosen. The
  block stores a reference, so editing the pattern updates every page that
  uses it the next time the page is rendered.
- A block can choose its own pattern; select **Use defaults** to clear it.
- Blocks without their own pattern use the defaults from **Fair Events →
  Settings → Event Signup → Closed sales patterns**: the pattern for the
  page's Polylang language, then the site-wide default. A page without a
  language, or a site without Polylang, uses the site-wide default.
- The first available pattern in that order is shown: the block's own, the
  language default, the site-wide default, then the standard notice. A
  pattern that is deleted, unpublished, password-protected, switched to
  unsynced, or left empty is skipped. The block settings and the Settings
  screen keep showing a saved choice as unavailable so it can be replaced or
  cleared.
