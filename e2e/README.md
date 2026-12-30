# E2E harness internals

This directory holds the repo-root Playwright suite that runs against the
isolated `@wordpress/env` instance (`:8889`). The general harness — how to run
specs, ports, CI — is documented in [`TESTING.md`](../TESTING.md#isolated-e2e-harness-wordpress-env).
This file documents the **test-only support layer** that lets specs drive flows
which normally depend on external services (payments, email), without touching
any production plugin code.

## Layout

```
e2e/
├── smoke.spec.js                         # harness sanity check
├── support/                              # Playwright fixtures + WP-CLI plumbing (Node side)
│   ├── contested-ticket.js               # one-place ticket another buyer takes first
│   ├── event-fixtures.js                 # tracked REST-built events, teardown and restore helpers
│   ├── fixtures.js                       # `seedEvent` fixture with per-test cleanup
│   ├── fixture-records.js                # `records` fixture: deletes tracked records, restores options
│   ├── mailing-requests.js               # runs mailing-requests-fixture.php (E2E and API specs)
│   ├── payment-history-findings.js       # runs payment-history-findings.php (E2E and API specs)
│   ├── weekly-feeds.js                   # seeded weekly event feeds, cleanup with mail and settings checks
│   └── wp-cli.js                         # wpCli / runScript (+ async variants) / resetCapturedMail / loginAsAdmin
├── user-flows/                           # functional specs
│   └── ticket-purchase-confirmation.spec.js
├── screenshots/                          # visual-review captures (no behavioural assertions)
│   ├── event-signup-combinations.spec.js
│   ├── manage-event.spec.js              # every Manage Event tab (npm run screenshots:manage-event)
│   ├── manage-event-tabs.js              # its tab manifest
│   └── output/                           # gitignored PNGs
└── mu-plugins/                           # mounted into wp-env only (see .wp-env.json)
    ├── fair-e2e-support.php              # auto-loaded mu-plugin (mail capture + Mollie test creds + loads the double)
    ├── fair-e2e-settlements.php          # resets saved settlements and steers the double's settlement responses
    ├── fair-e2e-ticket-refunds.php       # Mollie refund scopes and the double's refund outcomes (#2469)
    ├── fair-e2e-mollie-credentials.php   # stored (encrypted) Mollie tokens, encryption on/off, token-refresh double
    ├── fair-e2e-protected-credentials.php # stored (encrypted) Instagram and Telegram tokens, Instagram API double
    ├── fair-e2e-external-http-guard.php  # refuses non-local HTTP while fair_e2e_block_external_http is set
    ├── fair-e2e-notification-startup.php # opt-in stand-ins that flag notification startup running too early (#2059)
    ├── fair-e2e-consent-log.php          # makes mailing consent log writes fail for one participant or source (#2942)
    ├── fair-e2e-admin-table-example.php  # test-only review page for the shared admin table (#2205)
    ├── admin-table-example/build/        # its bundle, built by fair-events-shared (gitignored)
    ├── lib/
    │   ├── event-factory.php             # composable event-seeding builders
    │   ├── meetup-page-http-double.php   # captured Meetup event pages for URL lookups
    │   └── mollie-http-double.php        # fake Mollie HTTP transport
    └── scripts/                          # WP-CLI eval-file helpers (NOT auto-loaded — subdir)
        ├── seed-event.php
        ├── cleanup-event.php
        ├── cleanup-event-fixtures.php
        └── signup-state.php
```

`.wp-env.json` maps `wp-content/mu-plugins` → `./e2e/mu-plugins`, so this code
loads **only** inside the Playwright wp-env instance. It is never shipped to
production and never mounted by the dev `docker compose` stack. Anything dropped
directly in `mu-plugins/` is auto-loaded by WordPress; helper scripts live in the
`scripts/` subdirectory precisely so they are **not** auto-loaded and only run
when invoked via `wp eval-file`.

## Capturing email

We assert on outgoing mail without sending it. `fair-e2e-support.php` hooks
`pre_wp_mail` and returns `true` (short-circuiting `wp_mail()`), recording each
message — recipient, subject, body — into the `fair_e2e_captured_mail` option.
Specs read it back via WP-CLI (`signup-state.php` filters it down to the buyer's
mail). No real mail leaves the host, and no MailHog/Mailpit container is needed.

Specs that stay on HTTP read the same log through `fair-e2e-fee-reminders.php`:
`GET fair-e2e/v1/fee-reminders/mail` lists the captured recipients and subjects
(optionally for one `to` address) and `DELETE` clears it. The same file makes
`wp_mail()` report a failure for one address
(`fair-e2e/v1/fee-reminders/mail-failure`, an empty `email` clears it) and
stores a raw participant address the participant routes would sanitize away
(`fair-e2e/v1/fee-reminders/participant-email`).

## Intercepting Mollie (the key decision)

Driving a *real* purchase in the isolated env is the hard part, and we
explicitly **do not modify the fair-payments-connector Mollie integration to make it
testable**. The constraints that rule out the obvious approaches:

- The Mollie PHP SDK talks to the network through a raw-cURL adapter that pins
  TLS to a bundled CA (`CURLOPT_SSL_VERIFYPEER` + bundled `cacert.pem`), so a
  DNS/hosts-level MITM of `api.mollie.com` cannot work.
- The SDK is constructed inline (`new MollieApiClient()`), with no hook to
  redirect its endpoint.
- Mollie's hosted checkout page and its payment webhook are unreachable from
  `localhost:8889`.
- Playwright `page.route` only sees browser traffic — it cannot intercept the
  server-side `create_payment` cURL call.

The clean interception point is the SDK's HTTP transport itself.
`lib/mollie-http-double.php` pre-declares
`Mollie\Api\HttpAdapter\CurlMollieHttpAdapter` (the exact class the SDK's adapter
picker instantiates) **before** the vendored `final` class autoloads, so PHP
never loads the real one. The double returns canned responses; the rest of the
SDK — URL building, response decoding, resource hydration — and **all** of the
fair-payments-connector / fair-audience purchase code run unchanged.

Canned behaviour, enough to complete a purchase:

| Request | Response |
| --- | --- |
| `POST /v2/payments` | payment `status: open`, `checkout` link = the request's `redirectUrl`; counted in `fair_e2e_mollie_create_count`, and failing like an outage while `fair_e2e_mollie_fail_creates` is above zero (armed through `fair-e2e/v1/checkout-keys/faults`) |
| `GET /v2/payments/{id}` | the same payment, `status: paid` |
| `POST`/`GET /v2/payments/{id}/refunds[/{refund}]` | refunds kept in `fair_e2e_mollie_refunds`, steered through `fair-e2e/v1/ticket-refunds` (`fair-e2e-ticket-refunds.php`: refund scopes, a refused or lost creation, the status every refund reports) |
| `GET /v2/methods` | empty list (no method allowlist applied) |
| `GET /v2/balances…` | empty list (fee capture finds nothing) |

`fair-e2e-support.php` also forces `fair_payment_mode = test` and supplies a
syntactically valid dummy API key via `pre_option_*` filters, so the real
`MolliePaymentHandler` validates and runs against the double.

The credential encryption specs (#1318) need the real stored tokens instead.
`fair-e2e-mollie-credentials.php` exposes `fair-e2e/v1/mollie-credentials`:
`POST { stored: true }` stops forcing the access token and its expiry, so the
connector reads, refreshes and rewrites the stored, encrypted options;
`supported: false` switches encryption support off through
`fair_events_shared_encryption_supported`; `plaintext`, `tokens`, `expires`
and `foreign_key` seed the stored values. While stored mode is on, the plugin
also answers `https://fair-event-plugins.com/oauth/refresh` with a rotated
token pair and records each refresh token it received. `GET` returns the raw
stored values, their read status and the recorded refresh requests.

The Instagram and Telegram credential specs (#1319) use
`fair-e2e-protected-credentials.php` and its `fair-e2e/v1/protected-credentials`
route. `POST` seeds each token (`instagram` / `telegram`) as `plaintext` (with
the one-time conversion still to run), as a `token` written through the option
API, encrypted under another site's keys (`foreign_key`), or `delete`s it;
`supported: false` switches encryption support off (through the filter
registered by `fair-e2e-mollie-credentials.php`), `instagram_feature` toggles
the experimental Instagram bundle, `events_instagram_feature` Fair Events
Experimental's, `instagram_unified: true` stores Unified Login metadata with
the token (`false` makes it a connection from before #2427), and
`refresh_instagram: true` fires the retired daily refresh hooks. The plugin
answers Instagram test tokens on `graph.facebook.com` (before the WhatsApp
double), `graph.instagram.com` and the retired refresh service, and records
the token every Instagram and Telegram request carried (the tokens are
synthetic).

`fair-e2e-instagram-unified-login.php` makes the tests site its own Fair
Platform OAuth service for Instagram (#2427): it defines the `META_*`
configuration, points Fair Events Experimental at this site, dispatches the
handoff redemption in-process, and answers Meta's code exchange,
`debug_token` and `/me/assigned_instagram_accounts` by authorization code
(`e2e-code-ok`, `-multiple`, `-none`, `-noperm`, `-expiring`; anything else
fails the exchange). `GET` returns the raw
stored values, their read status, the conversion flags and those requests.

### How a test purchase flows end to end

1. The spec fills and submits the public Event Signup form (real REST call to
   `fair-events/v1/get-tickets`), which creates a `pending_payment` signup +
   transaction; fair-audience links the participant and sets `email_profile`
   from the "Keep me informed" checkbox.
2. `initiate_payment` → the double returns an `open` payment whose checkout link
   is the signup **callback URL** (`?fair_payment_callback=true&transaction_id=…`).
3. The frontend redirects the browser there. `event-signup/render.php` resolves
   the payment state through `SignupPaymentState`, which calls the real
   `fair_payment_sync_transaction_status` and fetches the payment → the double
   returns `paid`.
4. That fires the real `fair_payment_paid` → `fair_events_signup_confirmed` →
   `SignupHookBridge::handle_signup_confirmed` chain. The confirmation email
   is captured; the participant's row flips to `signed_up`.

No separate "simulate the webhook" step is needed — the production sync-on-
redirect path does it.

## WP-CLI helper scripts

Run against the tests instance, e.g.:

```bash
npx wp-env run tests-cli wp eval-file wp-content/mu-plugins/scripts/seed-event.php paid
npx wp-env run tests-cli wp eval-file wp-content/mu-plugins/scripts/signup-state.php buyer@example.test 12
npx wp-env run tests-cli wp eval-file wp-content/mu-plugins/scripts/cleanup-event.php 41 12
```

Each prints a single `MARKER:{json}` line (`E2E_SEED`, `E2E_STATE`,
`E2E_CLEANUP`) that the spec parses.

- **`seed-event.php <flavour> [json-overrides]`** — creates a published
  `fair_event` (with the event-signup block in its content), an event date, an
  active sale period, and a ticket type in the requested **flavour**. Presets
  compose `lib/event-factory.php`:
  - `free` — a ticket type with a `TicketPrice` of `0.00`.
  - `paid` — adds a `TicketPrice` (default `25.00`; override `{"price":40}`).
  - `paid-with-options` — `paid` plus `TicketOption` rows (override
    `{"options":["dinner","tshirt"]}`).
  - `capacity-1` — a paid ticket type with capacity 1 (sold-out/waitlist).
  - `multiple-instances` — a 3-occurrence weekly series with a
    `multiple_instances` ticket type priced per instance (default `10.00`;
    override `{"price":N}`), `minimum_instances` default `2` (override
    `{"minimumInstances":N}`).
  - `three-ticket-scopes` — a 3-occurrence weekly series **pinned to a fixed
    absolute date** (not `+7 days`, so screenshots stay stable across runs)
    carrying one ticket type per recurrence scope: `single_instance`,
    `whole_series`, `multiple_instances`. Always renders the unified
    `fair-events/event-signup` block regardless of the `block` override. Used
    by `screenshots/event-signup-combinations.spec.js`.

  Emits the event permalink + ids: `flavour`, `eventId`, `eventDateId`,
  `salePeriodId`, `ticketTypeId`, `extraTypeIds`, `optionIds`, `occurrenceIds`,
  `minimumInstances`, `price`.
- **`cleanup-event.php <eventId> <eventDateId>`** — deletes a seeded event and
  everything off it (signed-up participants + their option rows, the
  event-participant rows, ticket types/prices/options/sale periods/dates, and
  the post), by id. Emits `E2E_CLEANUP` row counts. Pass `0` as the
  `eventDateId` when the teardown doesn't know it: the script then uses the
  post's first linked event date, or deletes only the post.
- **`cleanup-event-fixtures.php <base64-json>`** — deletes what a spec built
  through the admin REST API: `postIds` (any post type, with their linked
  event dates), `eventDateIds` (with generated occurrences), `terms` by
  taxonomy, and the participants matching `participantEmails` (`%`
  wildcards allowed). It removes the rows that hang off them too (tickets,
  signups, attendance, transactions, ticket configuration, the buyers'
  checkout counters), which the REST delete routes keep. Emits
  `E2E_FIXTURE_CLEANUP` with deleted counts and the records still
  `remaining`. Driven by `support/event-fixtures.js`.
- **`signup-state.php <email> <event_date_id>`** — reports the participant's
  `email_profile`/`status`, their `confirmation_tokens` count (mailing double
  opt-in), the event-participant `label`, and the mail captured for that buyer.
- **`get-tickets-state.php <event_date_id>`** — reports the fair-events
  `fair_events_signups` rows (the standalone get-tickets purchase path) with
  each row's status and stored `mailing_opt_in` and, when paid, its transaction status + Mollie payment id.
- **`seed-payment-page.php [amount] [description]`** / **`cleanup-payment-page.php <pageId>`**
  — create/delete a published page carrying a simple-payment block (with the
  editor-style UUID `blockId` attribute the payment endpoint matches on);
  cleanup also removes the transactions the page created (matched by
  `post_id`).
- **`transaction-state.php <transaction_id>`** — reports one
  `fair_payment_transactions` row (status, testmode, amount, Mollie id).
- **`seed-fair-form-notification-page.php <notificationEmail> [formId] [noBlock]`**
  / **`cleanup-fair-form-notification-page.php <pageId>`** — create/delete a
  published page carrying a `fair-form/fair-form` block with the given
  `notificationEmail`/`formId` attributes (no inner question blocks; answers
  are posted directly to REST). Pass `1` as `noBlock` to omit the block
  entirely. Cleanup also removes any questionnaire submissions/answers
  created against the page.
- **`seed-fair-form-questions-page.php [formId] [formTitle]`** — creates a
  published page carrying a `fair-form/fair-form` block with **real inner
  question blocks** (short text, email, and a select-one built from option
  blocks), so a spec can fill and submit the form through the browser instead
  of posting to REST. Emits the page id + permalink and the seeded question
  texts/choices. Tear down with `cleanup-fair-form-notification-page.php`,
  which is generic (page id → submissions/answers) and serves both fair-form
  seeds; the participant the email answer auto-creates needs
  `cleanup-participant.php` on top.
- **`seed-fair-form-input-questions-page.php [legacy]`** — creates a
  published page carrying a Fair Form block with one required Date, Date &
  Time, Email and Short Text question each. Pass `legacy` to save them under
  the pre-#1161 `fair-audience/fair-form*` names. Tear down with
  `cleanup-fair-form-notification-page.php`.
- **`fair-form-submission-state.php <postId>`** — reports the most recent
  questionnaire submission stored for a page (`submissionId`,
  `participantId`, `title`, `formId`/`formTitle`, answer count). The public
  submit endpoint returns only `{success, message}`, so specs resolve the
  submission id server-side rather than reading it off the response.
- **`manage-event-demo.php <begin|seed|optional-features|finish>`** — the
  synthetic Manage Event screenshot demo (one populated event covering all
  twelve tabs). `begin` records the site's settings before switching features,
  `finish` removes the demo and restores them, and `seed` refuses to run unless
  mail capture, the Mollie double and the external HTTP guard are active. See
  [docs/manage-event-screenshots.md](../docs/manage-event-screenshots.md).
- **`fair-form-notification-state.php [email]`** — reports mail captured for
  the given recipient (or everything captured, unfiltered, when called with
  no address — used by the "nothing should be sent" scenarios).

The event seeded by `seed-event.php` carries the unified
`fair-events/event-signup` block by default; pass `{"block":"get-tickets"}` in
the JSON overrides to seed it with the fair-events get-tickets block instead
(used by the spec that runs with fair-audience deactivated), or
`{"block":"saved-audience-signup"}` for content saved with the removed
fair-audience block, which a render-only alias shows as the unified form.
`{"block":"unified-hidden-mailing"}` seeds the unified block with its mailing
signup checkbox hidden (`showKeepInformed: false`), and
`{"block":"unified-two-signups"}` two unified blocks saved without that
attribute.

## Playwright fixture: `seedEvent`

Specs import the fixture instead of inlining WP-CLI helpers:

```js
import { test, expect } from '../support/fixtures.js';

test('…', async ({ page, seedEvent }) => {
	const event = seedEvent('paid-with-options', { options: ['dinner'] });
	await page.goto(event.pageUrl);
	// …
});
```

`seedEvent(flavour, overrides)` runs `seed-event.php` and returns the parsed
`E2E_SEED` payload. It records every event it creates and, in **per-test
teardown**, runs `cleanup-event.php` for each and resets captured mail. So each
call yields a fresh, isolated event — specs run in any order, any number of
times, without colliding or accumulating rows. `support/wp-cli.js` also exports
`loginAsAdmin(page)` for specs that need to drive wp-admin.

## Playwright fixture: `records`

Specs that create pages, events, terms, users or venues through the REST API,
or change site options, track them so teardown removes exactly those records:

```js
import { test, expect } from './support/fixture-records.js';

test('…', async ({ page, records }) => {
	records.keepOptions(['fair_events_organizer']);
	const listPage = records.post(await apiFetch(page, { … }));
	// …
});
```

`records.post`, `eventDate`, `term(record, taxonomy)`, `user` and `venue` take
a REST response or an ID and return it. After the test, even a failed one,
`scripts/fixture-records.php` deletes the tracked event dates (with their
ticket configuration and generated occurrences), the dates whose primary post
is a tracked post, then the posts, terms, users and venues, by ID only.
`keepOptions(names)` reads options before the test changes them and returns
their state; teardown restores each value, or deletes an option that did not
exist. The cleanup runs through WP-CLI, so it doesn't depend on the browser
state. For records shared by a `describe` block, create a tracker with
`recordTracker()` and call its `cleanup()` from `afterAll`.

## Specs that build their own events

The Manage Event specs create events, tickets and signups through the admin
REST API instead of `seedEvent`, and some switch plugins or options for a
whole `describe`. `support/event-fixtures.js` keeps them from leaving state
for later specs in the same shard:

```js
import { createLinkedEvent, eventFixtures, runTeardown } from './support/event-fixtures.js';

const fixtures = eventFixtures();
test.beforeAll(async () => {
	fixtures.participantEmail(`%-${stamp}@example.test`);
	const { eventDate } = await createLinkedEvent(page, fixtures, { title, date: {...} });
});
test.afterAll(() =>
	runTeardown([
		['remove fixtures', () => fixtures.remove()],
		['close admin context', () => adminContext?.close()],
	])
);
```

- `eventFixtures()` records each post, event date, term and participant
  address as setup creates it, so a setup that fails half-way is still
  cleaned up. `remove()` runs `cleanup-event-fixtures.php` and fails when
  any record remains; running it twice is harmless.
- `createEventDate()`, `createLinkedEvent()` and `createSignupPage()`
  create and record a standalone date, an event with its date, and a page
  with the signup block. `createEventPost()` records a new `fair_event`
  post together with the undated placeholder date WordPress adds for it,
  which linking another date to the post would otherwise orphan. `saveTickets()` prices the given ticket types in
  one always-open sale period (`saveFreeTickets()` at 0).
- `pluginStatusSnapshot()` / `restorePluginStatuses(snapshot, slugs)` put
  plugins a spec switched over REST back through WP-CLI, then check every
  plugin's status against the snapshot.
- `optionSnapshot(names)` / `restoreOptions(snapshot)` do the same for
  options; an `undefined` value deletes the option and checks it is gone.
- `runTeardown(steps)` runs every step even after one fails, then fails with
  all errors together, so contexts are closed and the remaining cleanup still
  runs.

The Fair Audience specs reuse `eventFixtures()` for the participants and
pages they create. Those that seed weekly event feeds use
`support/weekly-feeds.js`: `weeklyFeeds().seed(suffix)` records the
notification configuration index and bulk email summary, then runs
`weekly-feeds-fixture.php seed`. `cleanup(emails)` removes the feeds and
configurations and the given participants, and drops only the captured mail
sent to those addresses. It fails if any of that mail is left or the index
reads back changed, then restores the recomputed summary to its earlier
value. Fixture steps run through `runScriptAsync`, which does not block the
event loop, so an open API request context keeps its connections.

The Event Signup specs in `user-flows/` use the same helpers with the
public signup flows: buyers' addresses end in the spec's timestamp
(`%-<stamp>@example.test`, registered with `participantEmail()`), so their
participants, signups and tickets go with the fixtures, and specs that
switch plugins for one test use the `pluginState` fixture. The payment
history spec seeds its records with `payment-history-findings.php`, whose
`cleanup` action reports the seeded records still left in `remaining`.

## Fresh-install sites

Deactivating a plugin on the shared tests site keeps its tables, options and
history, so it can't show how a feature behaves where that plugin was never
installed. For that, `.wp-env.json` mounts a test-only
`wp-content/db.php` drop-in (`e2e/drop-ins/db.php`). WordPress loads it before
it sets the table prefix, and it switches the prefix for one of a fixed list
of site names:

| Site                   | Prefix                | Selected by                                                            |
| ---------------------- | --------------------- | ---------------------------------------------------------------------- |
| `events-only`          | `e2efresh_events_`    | `X-Fair-E2E-Site: <site>` header, or `FAIR_E2E_SITE=<site>` for WP-CLI |
| `events-connector`     | `e2efresh_connector_` | same                                                                   |
| `upgrade-path`         | `e2efresh_upgrade_`   | same                                                                   |
| `mollie-solo`          | `e2efresh_molsolo_`   | same                                                                   |
| `mollie-both`          | `e2efresh_molboth_`   | same                                                                   |
| `mollie-ui-solo`       | `e2efresh_moluisolo_` | same                                                                   |
| `mollie-ui-both`       | `e2efresh_moluiboth_` | same                                                                   |
| `notification-startup` | `e2efresh_nstart_`    | same                                                                   |
| `member-preferences`   | `e2efresh_mprefs_`    | same                                                                   |

The `mollie-*` sites belong to the Fair Events Mollie connection specs
(#2741). They set `fair_e2e_mollie_real_grant`, so `fair-e2e-support.php`
stops forcing a fake Mollie connection there and the stored grant is used;
`mu-plugins/fair-e2e-fair-events-mollie.php` doubles the OAuth service and
Mollie for them. `notification-startup` belongs to
`notification-startup.spec.js` (#2846): its explicit `/wp-cron.php` request
runs only that site's due events, so mail other specs queued on the shared
site can't reach its no-delivery checks.

No two specs share a site name, because specs run in parallel. Pick prefixes
that no other prefix starts with, even with `_` read as a `LIKE` wildcard,
and keep them short: MySQL refuses table names over 64 characters, and
`fair_events_notification_execution_deliveries` alone takes 45 of them.

Each is a separate WordPress in the tests database, with its own users,
options, active plugins and plugin tables. Without the header or variable
nothing changes. `e2e/support/fresh-site.js` drives it:

```js
import { installFreshSite, dropFreshSite } from '../support/fresh-site.js';

const site = await installFreshSite('events-only', ['fair-events']);
await site.state(); // prefix, active plugins, Audience/Connector tables and options
const event = await site.seedEvent('paid'); // seed-event.php on the fresh site
await site.seed({ eventDateId: event.eventDateId, ticketTypeId: event.ticketTypeId, purchases: [...] });
// Browser specs: test.use({ extraHTTPHeaders: site.headers }); API specs: request.newContext({ extraHTTPHeaders: site.headers }).
await dropFreshSite('events-only');
```

`installFreshSite()` drops the site's tables, runs `wp core install` with the
usual admin credentials, activates only the listed plugins in order, and sets
pretty permalinks. `scripts/fresh-install.php` holds the `drop`, `state` and
`seed` actions; `drop` refuses any prefix not in the drop-in's list. Log the
browser in through `page.context().request` (see
`user-flows/event-statistics-fresh-install.spec.js`) so the session carries the
header. WP-Cron loopback requests carry no header and run the default site's
cron. Specs: `fair-events/src/API/__tests__/EventStatisticsFreshInstall.api.spec.js`
and `user-flows/event-statistics-fresh-install.spec.js` (#2112).
