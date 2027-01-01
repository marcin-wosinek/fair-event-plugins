## Project Overview

This is a WordPress plugin collection called "Fair Event Plugins" for event
organization with fair pricing models. It is a monorepo of npm workspaces; the
list in the root `package.json` is authoritative.

## Agent Workflows

Workflows live in `.agents/skills/<name>/SKILL.md`; `.claude/commands/` files
are thin adapters with no policy. Run `npm run validate:agent-workflows` after
changing either.

### Ticket workflow

For multi-sprint work, use `write-epic` → `refine-epic` first. Only the resulting
child tickets enter the workflow below. See [EPICS.md](./EPICS.md).

`write-ticket` → `plan-ticket` → `make-pr`, each consuming the previous one's
output. Each skill's SKILL.md holds its part of the contract. Never rename the
stable headings (`## Implementation plan`, `## Decisions`, `## Read first`) or
drop the `responsive-ui` label: the unattended chain depends on them.

Use `reopen-ticket` for testing findings on an existing implementation: post
a new corrective plan after approval and return the issue to Ready.

### Cross-plugin ownership check

When work changes shared business data or integration behavior (who writes a
record, when its state changes, or what other plugins observe), follow
[TESTING.md § Cross-plugin ownership check](./TESTING.md#cross-plugin-ownership-check)
with [BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md). The trigger is
the behavior, not the number of workspaces touched: a change inside one plugin
can qualify. Other changes, such as a plugin-local label, need no ownership
section and no extra reading.

## Reference Docs

Detailed guides live next to this file. Load the relevant one **before** working
in that area — this file only carries the always-true rules.

**When writing an implementation plan** (a ticket plan, a `plan-ticket` run, or
a plan handed to another session to implement), end it with a **"Read first"
list naming the exact reference docs** from the table below that apply to the
work. The implementer reads those docs before touching code instead of
guessing which ones matter.

| Topic                                              | Doc                                                            |
| -------------------------------------------------- | -------------------------------------------------------------- |
| Commits & PR descriptions                          | [COMMIT_GUIDE.md](./COMMIT_GUIDE.md)                           |
| Writing tickets (GitHub issues)                    | [TICKETS.md](./TICKETS.md)                                     |
| Secure PHP patterns (DB, escaping, autoloading)    | [PHP_PATTERNS.md](./PHP_PATTERNS.md)                           |
| Adding a plugin to the monorepo                    | [ADDING_NEW_PLUGIN.md](./ADDING_NEW_PLUGIN.md)                 |
| REST API — frontend                                | [REST_API_USAGE.md](./REST_API_USAGE.md)                       |
| REST API — backend / security ⚠️                   | [REST_API_BACKEND.md](./REST_API_BACKEND.md)                   |
| React admin pages                                  | [REACT_ADMIN_PATTERN.md](./REACT_ADMIN_PATTERN.md)             |
| Admin UI / UX rules (labels, saves, dates, popups) | [UI_GUIDELINES.md](./UI_GUIDELINES.md)                         |
| Event-name display (entities, escaping, inventory) | [EVENT_NAME_DISPLAY.md](./EVENT_NAME_DISPLAY.md)               |
| Formatting scope and entry points                  | [FORMATTING.md](./FORMATTING.md)                               |
| Testing                                            | [TESTING.md](./TESTING.md)                                     |
| i18n build setup (hash mapping)                    | [I18N_SETUP.md](./I18N_SETUP.md)                               |
| Translation tooling (`npm run translation:*`)      | [TRANSLATIONS.md](./TRANSLATIONS.md)                           |
| Webpack config                                     | [WEBPACK_CONFIG.md](./WEBPACK_CONFIG.md)                       |
| Block creation                                     | [BLOCK_CREATION.md](./BLOCK_CREATION.md)                       |
| Fair Form question blocks (field types)            | [FAIR_FORM_QUESTION_BLOCKS.md](./FAIR_FORM_QUESTION_BLOCKS.md) |
| Ticket rework pilot (weekly report, records)       | [REWORK_PILOT.md](./REWORK_PILOT.md)                           |
| Deployment / releases                              | [DEPLOYMENT.md](./DEPLOYMENT.md), [RELEASES.md](./RELEASES.md) |
| Upgrading existing sites (paths, checks, restore)  | [UPGRADE_VERIFICATION.md](./UPGRADE_VERIFICATION.md)           |
| Data shared between plugins (owners, exceptions)   | [BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md)     |
| Deleting a registration (cross-plugin contract)    | [REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md)         |
| Ticket payments, refunds and admission (contract)  | [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md)   |
| Linking registrations to participant profiles      | [REGISTRATION_PROFILE_LINKING.md](./REGISTRATION_PROFILE_LINKING.md) |
| Ticket payment history migration (#2111)           | [PAYMENT_HISTORY_MIGRATION.md](./PAYMENT_HISTORY_MIGRATION.md) |
| Adding/updating dependencies, audits, exceptions   | [DEPENDENCY_SECURITY.md](./DEPENDENCY_SECURITY.md)             |

## Formatting & Build

- **Formatting is automatic.** Platform PostToolUse hooks call the shared
  `scripts/agent-hook.mjs` runner, which formats each file you edit through
  the shared `scripts/format.mjs` runner, the same one behind
  `npm run format`. Scope and exclusions: [FORMATTING.md](./FORMATTING.md).
  Do **not** run `npm run format` manually after edits.

## Definition of Done

Before declaring a task finished (and before any commit), all of these hold:

1. `npm run build` ran in every plugin whose JS/CSS changed — generated assets
   are current.
2. `npm run format` ran in the affected plugin(s); no formatting noise is
   staged.
3. `vendor/bin/phpcs` is clean for changed PHP files.
4. The relevant tests ran and pass: `npm run test:js` for JS/component changes,
   the affected API specs for REST controllers, the affected E2E specs when a
   user flow changed (see [TESTING.md](./TESTING.md)). Locally, run only
   individual tests or at most one whole spec file. **Never run the full API or
   E2E suites locally** (~70 min); CI runs them on the PR.
5. New/changed UI strings follow the i18n rules
   ([UI_GUIDELINES.md](./UI_GUIDELINES.md)). Batch catalog regeneration and
   translations in a dedicated translation PR across all supported locales,
   following [TRANSLATIONS.md](./TRANSLATIONS.md#translation-pr-scope).
6. For PRs on `responsive-ui` tickets: before/after screenshots at all three
   viewports ([COMMIT_GUIDE.md](./COMMIT_GUIDE.md)).
7. If `fair-events-shared/php/src/**` changed: version bumped in its
   `composer.json` and `npm run composer:update:shared` ran (see
   [PHP_PATTERNS.md § Shared Package](./PHP_PATTERNS.md#shared-package-fair-events-shared)) —
   otherwise consumers' vendor copies silently keep the old code.

## Critical Rules

These are cross-cutting and must never be violated. Each links to the doc with
full examples.

### Case sensitivity

macOS dev is case-insensitive; the Linux build is **case-sensitive**. Match
namespace casing to directory casing exactly, and watch file/folder name case.

### PHP / WordPress — see [PHP_PATTERNS.md](./PHP_PATTERNS.md)

- Shipped code runs on each plugin's declared PHP minimum (7.4, 8.0, 8.2 or 8.3;
  see [PHP_PATTERNS.md § Supported PHP Versions](./PHP_PATTERNS.md#supported-php-versions)),
  even though PHPUnit runs on 8.4+. PSR-4 autoloading, namespace
  `FairPaymentsConnector` (and per-plugin equivalents).
- DB queries: `wpdb::prepare()` with `%i` for table/column names, `%s`/`%d`/`%f`
  for values.
- Always prevent direct file access, sanitize input, escape output.
- Hidden admin pages: pass `''` (not `null`) as the parent slug to
  `add_submenu_page()`. `null` triggers PHP 8.1+ deprecation warnings because
  WordPress runs the slug through `wp_normalize_path()` (`strpos`/`str_replace`).
- **Don't use PHP templates.**

### REST API — see [REST_API_BACKEND.md](./REST_API_BACKEND.md) ⚠️ & [REST_API_USAGE.md](./REST_API_USAGE.md)

Backend:

- Controllers extend `WP_REST_Controller` and live in `src/API/` (uppercase
  "API"). Register routes on `rest_api_init`.
- **Never verify nonces manually** — WordPress does it automatically for
  `apiFetch`. Implement `*_permissions_check` instead.
- **Never use `__return_true` for authenticated endpoints.** Use
  `is_user_logged_in` or a `current_user_can(...)` check. `__return_true` is
  only for genuinely public endpoints (webhooks, anonymous forms), with a
  comment saying why.
- Validate/sanitize all input; return proper status codes (401/403/404/500).

Frontend:

- Always use `apiFetch()` from `@wordpress/api-fetch` with **hardcoded paths**
  starting with `/` (e.g. `/fair-payments-connector/v1/payments`). Never raw `fetch()`,
  never `rest_url()` URL construction.
- Register blocks from `build/`, not `src/`. Add `viewScript` files to the
  webpack entries.

### React admin pages — see [REACT_ADMIN_PATTERN.md](./REACT_ADMIN_PATTERN.md)

- PHP registers the menu and renders `<div id="root">`; React uses
  `@wordpress/components`; all data flows through `apiFetch`.
- Layout: `src/Admin/{page-name}/` (entry `index.js` + component), controller in
  `src/API/`, built to `build/admin/{page-name}/`.
- Canonical examples: **fair-audience** (most admin pages), fair-payments-connector, fair-events.

### Popups — see [UI_GUIDELINES.md § Popups and confirmations](./UI_GUIDELINES.md#popups-and-confirmations)

- No browser-native `confirm()`, `alert()` or `prompt()` in any plugin; the
  only native exception is `beforeunload` navigation protection.
  `npm run validate:native-popups` enforces this, with no allowlist, for
  every plugin except fair-timetable and fair-calendar-button (list in
  [TESTING.md § Native popup check](./TESTING.md#native-popup-check)).
- The policy (naming the target, related data, bulk, pending/error,
  accessibility, public pages) lives only in that section — follow it
  rather than restating it.

### Frontend state — see [BLOCK_CREATION.md](./BLOCK_CREATION.md) & [REACT_ADMIN_PATTERN.md](./REACT_ADMIN_PATTERN.md)

For interactive frontend forms and blocks, keep important state in one
per-instance JavaScript model (or React state), including asynchronous phases,
selection eligibility, and derived values. Update that model from input events
and API responses, then render related controls from the same derived state.
Do not use a button's `disabled` property, visibility classes, or mutable
`data-*` attributes as the source of truth for another control. Server-rendered
`data-*` values may bootstrap the model or expose a documented integration
value, but later changes must flow from the model to the DOM.

### Frontend `viewScript`

`viewScript` files must use the defensive DOM-ready pattern: check
`document.readyState` and run immediately if not `'loading'`, otherwise wait for
`DOMContentLoaded`. Relying on `DOMContentLoaded` alone fails under caching /
deferred loading because the event may already have fired. Example:
`fair-events/src/blocks/calendar-button/frontend.js`.

Keep public `viewScript` dependency graphs small: import specific
`fair-events-shared` modules, never its root entry (see
[BLOCK_CREATION.md](./BLOCK_CREATION.md)).

### i18n — see [I18N_SETUP.md](./I18N_SETUP.md)

- **Default:** rely on WordPress.org language packs. Do **not** call
  `load_plugin_textdomain()`. Call
  `wp_set_script_translations( $handle, '{slug}' )` without a path argument so
  core resolves JSON from `wp-content/languages/plugins/`.
- **Opt-in (`bundled-translations` feature flag):** see
  [I18N_SETUP.md](./I18N_SETUP.md).

### Testing — see [TESTING.md](./TESTING.md)

- To verify live-WordPress behavior (rendered block output, hook side-effects,
  DB/repo calls) without a permanent test, use the **WP-CLI `eval-file` manual
  check** recipe in [TESTING.md](./TESTING.md#manual-integration-checks-wp-cli-eval-file).
  Copy a `.tmp-` script into a mounted plugin dir, run it via the `wpcli`
  service, then delete it. **Use absolute paths — never `cd … && cp/rm`**, which
  forces an approval prompt every run.
