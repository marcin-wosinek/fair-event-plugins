# Changelog

## 1.8.0

### Minor Changes

- b9abcbc: These plugins now require WordPress 7.0 or later, the same minimum as the rest
  of the Fair Event Plugins. Upgrade WordPress before installing this release:
  older WordPress versions won't install it, and those sites stay on the release
  they already have without receiving further fixes.

### Patch Changes

- Updated dependencies [6ad7b50]
    - fair-events-shared@0.9.5

## 1.7.0

### Minor Changes

- cadf34e: Fair Events has a new **Mollie connection** feature flag. When it is on, Settings → Payments shows the site's Mollie connection. Without Fair Payments Connector, administrators can connect or reconnect Mollie there and choose test or live mode. A new connection starts in test mode, and reconnecting keeps the chosen mode. With the Connector active, the tab shows the Connector's connection and links to its settings, and Fair Events makes no Mollie or refresh calls. Both plugins now share one Mollie connection: a token refresh and a new connection can no longer overwrite each other when they happen at the same time. The Fair Event Plugins OAuth service can now return a single-use handoff code to sites that ask for one, instead of tokens in the return URL. The site redeems the code server to server. Sites that don't ask keep the current return.

### Patch Changes

- Updated dependencies [5308706]
- Updated dependencies [0f7ccc1]
- Updated dependencies [bc3ae3a]
    - fair-events-shared@0.9.4

## 1.6.2

### Patch Changes

- ccf96e2: Feature settings screens now build their list of features through one shared implementation. Labels, descriptions, defaults, and locked features forced by `wp-config.php` or always on are unchanged.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.
- Updated dependencies [ccf96e2]
    - fair-events-shared@0.9.3

## 1.6.1

### Patch Changes

- c27242d: Fix Last Refresh staying empty after a site reconnects to Mollie: when Mollie hands the reconnected site the same refresh token as before, the new connection now takes it over, so its refreshes are recorded. Connection Logs also stop showing "Profile created" on connections where no Mollie profile was created.
- 9f60248: Record successful Mollie token refreshes in Connection Logs: a site's Last Refresh now updates when its token is refreshed, on the connection that issued the credential only, and follows rotated tokens. Tracking starts with each site's next connection or reconnection; earlier log rows keep an empty Last Refresh. Connection Logs never store or show the token.
- Updated dependencies [a5e3137]
- Updated dependencies [2baa2cc]
    - fair-events-shared@0.9.2

## 1.6.0

### Minor Changes

- 94b6605: Instagram: when Meta shares more than one Instagram account, Fair Events → Instagram now lists them by @username so an administrator can choose the one this site publishes to, instead of asking to connect again. A single account still connects right away, also when Meta lists it on several pages, and Fair Platform reads every page of shared accounts.
- 0e4c35d: Instagram connects through Meta's Unified Login. Fair Events → Instagram signs in with Facebook, and the administrator shares exactly one Instagram professional account. Only a single-use code returns to the site, and the site's server exchanges it for the access token, so the token never appears in a URL or the browser. The token does not expire and is no longer renewed. Publishing, the connection test and Fair Audience → Instagram Posts use graph.facebook.com. Every existing Instagram connection must be reconnected: until then it stays stored but is not used, and posts and their records are kept. Manual token entry and the account ID field are gone, and Fair Audience → Settings → Instagram now shows the connection's status and points to Fair Events → Instagram to connect. Fair Platform needs the `META_APP_ID`, `META_APP_SECRET` and `META_INSTAGRAM_CONFIG_ID` constants, refuses older clients with an update message, and answers the retired token renewal with 410. Cancelling at Meta is now reported as cancelled.
- dda6b8e: Report failures in the Mollie OAuth proxy's authorize, callback, profile selection and refresh flows to Sentry when `FAIR_PLATFORM_SENTRY_DSN` is set in `wp-config.php`. Reports carry only fixed categories, OAuth error codes, HTTP statuses and code locations: no tokens, codes, secrets, state values, request data or error messages. They are rate-limited and never change what the proxy answers.
- a9dbdc8: Add a public health check for the Mollie OAuth proxy at `/wp-json/fair-platform/v1/health`. It answers `200` with `{"service":"fair-platform-oauth-proxy","status":"ok"}` when Fair Platform has started and its Mollie credentials and library are present. It answers `503` with `"status":"unhealthy"` otherwise, and has no route while the plugin is paused or inactive. It never contacts Mollie and never reveals configuration, and its answer is never cached. Deploys to fair-event-plugins.com now fail when the proxy isn't answering.

### Patch Changes

- 7054e60: Fit the Mollie and Instagram connection log pages on phone-width screens: the filter toolbar and summary cards wrap instead of squeezing or running off the edge, and the Successful and Failed cards show 0 instead of nothing when there are no connections.
- Updated dependencies [0a38f40]
    - fair-events-shared@0.9.1

## 1.5.2

### Patch Changes

- f483b31: Confirmation dialogs in Audience Experimental, Events Experimental, Payments Connector Experimental, Finance, and Platform now come from one shared implementation. Their wording, pending state, inline errors, retry, keyboard focus, and wrapping titles work exactly as before.
- 1308cee: Feature flags now resolve through the shared Fair Event Plugins library, with no change to existing settings, defaults, wp-config constants or filters. Fair Finance and Fair Events Experimental now bundle the shared library, so Fair Finance shows the shared settings screen even when it is the only active Fair plugin.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

- Updated dependencies [ec28559]
- Updated dependencies [f483b31]
- Updated dependencies [8d78e04]
- Updated dependencies [3a06a5b]
    - fair-events-shared@0.9.0

## 1.5.1

### Patch Changes

- b67ae0b: Cleaning up old connection and Instagram connection logs now asks in a dialog instead of the browser's own prompt. It states the age threshold and that only the log history is deleted. The result appears as a notice on the page, and a failure stays in the dialog so you can try again.

## 1.5.0

### Minor Changes

- 8192e1d: Upgrade the Mollie PHP SDK to v4. Both plugins now require PHP 8.2 or newer; update the server's PHP version before installing this release. Payments, webhooks, refunds shown on transactions, the Mollie connection and existing transactions and settlements work as before. Settlement imports now stop with a clear error, instead of finishing early or looping, when Mollie returns a next-page link that cannot be followed, a page cursor that was already loaded, or a report that cannot be read; continuing such an import never skips or repeats movements. A movement page that cannot be saved is retried on the next step instead of being skipped. Provider outages and unreadable Mollie responses during checkout, payment sync and payment import are reported as controlled errors.

## 1.4.0

### Minor Changes

- bc63391: Request Mollie settlement access when Fair Finance is active. Connecting to Mollie asks for the same permissions as before, plus permission to read settlements on sites running Fair Finance. The site records the permissions Mollie actually granted and treats settlement access as available only when that permission was granted.

    A site connected before this change keeps accepting payments. Its connection settings now offer **Reconnect**, which goes through the Mollie authorization again without disconnecting first, and Fair Finance's Reconciliation page explains when settlement access still needs to be authorized and links there. Cancelling or failing an authorization leaves the existing connection as it was and says so, instead of ending on an error page.

### Patch Changes

- 9413f36: Load the plugins' own scripts with WordPress's `defer` strategy. The Add to Calendar button script, the payment return notification script, and the admin and editor scripts of these plugins no longer pause page parsing while they download; they stay in the footer and behave as before. WordPress still loads a script the usual way where deferring would break ordering — Manage Event while a plugin adds tabs to it (Fair Audience does), and Fair Events → Settings while an extension adds a settings tab.

## 1.3.0

### Minor Changes

- 3e696d0: Move the "Bundled translations" toggle out of each plugin's own settings screen into a single shared **Settings → Fair Event Plugins** screen that lists one row per active plugin. Previously saved values keep working unchanged. fair-audience and fair-payments-connector lose their Features tab (bundled-translations was its only entry); fair-timetable loses its whole Settings page; fair-platform loses its Features submenu. fair-events keeps its Features tab for the Ticketing bundle. The experimental companion plugins (fair-events-experimental, fair-audience-experimental, fair-payments-connector-experimental) now always load their bundled translation files instead of waiting on a WordPress.org language pack that will never exist for them.

## 1.2.1

### Patch Changes

- 6973be8: Convert hand-rolled admin notices to wp_admin_notice().

## 1.2.0

### Minor Changes

- aec8208: Add OAuth state parameter to prevent CSRF credential replacement in the Mollie connection flow.

## 1.1.3

### Patch Changes

- 02cf7b6: Default to WordPress.org language packs; gate `load_plugin_textdomain()` and the
  `wp_set_script_translations()` path behind a new per-plugin `bundled-translations`
  feature flag (resolved through the same constant / master / filter / option /
  default chain as the existing Fair Events features). The flag is exposed in
  each plugin's Settings → Features tab (or Features submenu) and defaults to off.

## 1.1.2

### Patch Changes

- 0ebaea4: Group admin menus with string positions to avoid overwriting core menus

    Each plugin's top-level admin menu now registers with a unique string decimal
    position (`20.1`–`20.4`) so the four menus cluster together in order without
    colliding with each other or with core WordPress menu items.

## 1.1.1

### Patch Changes

- a517212: Fix database table creation on a clean install: declare the primary and secondary keys in dbDelta-compliant form (`PRIMARY KEY  (id)` / `KEY`) instead of inline on the column, which had caused "Multiple primary key defined" errors and a failed activation.
- 7f6ab85: Update the local Docker environment and "Tested up to" headers to WordPress 7.

## 1.1.0

### Minor Changes

- 386d1f9: Store basic info about connected accounts.

### Patch Changes

- a25d6c7: Move Mollie payment integration to OAuth & Mollie Connect.

All notable changes to Fair Platform will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - TBD

### Added

- Initial release
- OAuth authorization endpoint (`/oauth/authorize`)
- OAuth callback endpoint (`/oauth/callback`)
- OAuth refresh endpoint (`/oauth/refresh`)
- Admin status page showing configuration
- CSRF protection with state tokens
- HTTPS-only security checks
- Mollie PHP library integration

### Security

- Client secret stored only on platform server
- State tokens expire after 10 minutes
- All OAuth communication over HTTPS
- Input sanitization and validation
- No token storage on platform (stateless)

## [Unreleased]

### TODO

- Implement `handle_callback()` - exchange OAuth code for tokens
- Implement `handle_refresh()` - refresh expired access tokens
- Add rate limiting to prevent abuse
- Add logging for OAuth flow debugging
- Add webhook support for payment status updates
