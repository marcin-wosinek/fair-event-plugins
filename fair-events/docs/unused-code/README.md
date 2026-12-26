# Unused code scan: Fair Events proof of concept

Report for [#2900](https://github.com/marcin-wosinek/fair-event-plugins/issues/2900).
It tries Knip on the plugin's JavaScript and PHPStan on its PHP, and
recommends whether to use either across the monorepo. The scans only report:
nothing here removes code, runs in CI, or covers another workspace.

## Recommendation

| Tool    | Adopt across the monorepo?                                         | Why                                                                                                                                                 |
| ------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Knip    | Yes, as an on-demand report before a cleanup. Not as a CI gate.    | Once entries are declared it finds unused files, exports and dependencies in about 2 seconds. 30 of its 45 export findings are used only by tests. |
| PHPStan | No, not for finding unused code. Judge it separately as a type checker. | It found 1 unused private method in 257 files and can't see unused public methods, classes, functions, hooks or REST callbacks.                |

## Running the scans

Scanned commit: `4f4fd2234`. Runtimes: Node 26.12.0, PHP 8.6.0, Composer
2.9.8, macOS. Scanners: `knip@6.58.0`, `phpstan/phpstan` 2.4.1,
`php-stubs/wordpress-stubs` 7.2.0.

Run everything from the repository root. The scanners go into a temporary
directory, so no manifest, lockfile or dependency policy changes.

```bash
# Project dependencies: the scanners resolve imports and classes through them.
npm ci --ignore-scripts
composer install -d fair-events --no-dev --no-scripts

# Pinned scanners.
export UNUSED_CODE_TOOLS="$(mktemp -d)"
mkdir -p "$UNUSED_CODE_TOOLS/js" "$UNUSED_CODE_TOOLS/php"
npm install --prefix "$UNUSED_CODE_TOOLS/js" --save-exact --ignore-scripts knip@6.58.0
composer require -d "$UNUSED_CODE_TOOLS/php" --no-plugins --no-scripts \
	phpstan/phpstan:2.4.1 php-stubs/wordpress-stubs:7.2.0

# JavaScript, production code only.
"$UNUSED_CODE_TOOLS/js/node_modules/.bin/knip" -n -W fair-events \
	-c fair-events/docs/unused-code/knip.json --production

# JavaScript again, counting use by tests.
"$UNUSED_CODE_TOOLS/js/node_modules/.bin/knip" -n -W fair-events \
	-c fair-events/docs/unused-code/knip.json

# PHP.
"$UNUSED_CODE_TOOLS/php/vendor/bin/phpstan" analyse --no-progress --memory-limit=2G \
	-c fair-events/docs/unused-code/phpstan.neon
```

**Exit codes.** All three scans exit 1 on this commit, because they have
findings. With no findings they would exit 0. PHPStan also exits 1 when it
could not finish, so check its output for "Result is incomplete".

**Scope.** Knip reads the 174 production `.js` files in `src/`. PHPStan reads
the 257 production PHP files in `src/`, plus `fair-events.php` and
`uninstall.php`. Tests, fixtures, `build/`, `vendor/` and `node_modules/` are
not part of the production counts.

**Configuration.**

- [`knip.json`](./knip.json) lists the 27 entries from `webpack.config.cjs`
  and the two `viewScriptModule` files that webpack takes from `block.json`.
  Update it whenever those change.
- [`phpstan.neon`](./phpstan.neon) uses level 4, the first level that reports
  unused private members and unreachable code. Built-in rules only.
- [`phpstan-bootstrap.php`](./phpstan-bootstrap.php) defines the WordPress and
  plugin constants PHPStan can't find.

## Knip results

| Category                    | Default, from the root | Configured, production | Configured, with tests |
| --------------------------- | ---------------------: | ---------------------: | ---------------------: |
| Unused files                |                    180 |                      0 |                      0 |
| Unused exports              |                      0 |                     45 |                     15 |
| Unused dependencies         |                     19 |                      1 |                      1 |
| Unlisted dependencies (uses) |                     1 |                     21 |                     27 |
| Unlisted binaries           |                      1 |                      1 |                      4 |
| Unresolved imports          |                      0 |                      0 |                      1 |

The first two columns use `--production`; the default column is that command
without `-c`. Only the first three rows are about unused code.

- **Defaults are misleading from the root.** `webpack.config.cjs` builds its
  entry paths from `process.cwd()`, so from the root Knip looks for them in
  the wrong directory and calls all the code unused. Run from inside
  `fair-events/`, the defaults do find the entries and give the same 45
  exports, plus 6 test helpers reported as unused files.
- **The 45 exports** split into 30 that only tests import and 15 that nothing
  imports. Of those 15, 13 are still used inside their own file, so only the
  `export` keyword is unneeded.
- **Unlisted dependencies** are packages that are imported but missing from
  `package.json`: `@wordpress/server-side-render` (9 uses),
  `@wordpress/hooks` (7), `@wordpress/interactivity` (3) and
  `@wordpress/interactivity-router` (1). WordPress provides them at run time.
  The last one, `webpack-cli`, comes from the `start` script.
- **The unresolved import** is a Jest environment path in
  `calendar-handler.test.js`, given relative to the workspace.
- **JSX and workspace imports work.** 114 of the 174 `.js` files contain JSX,
  and none was reported as unused. Imports from `fair-events-shared` resolve.
- **Parse errors are silent.** With a broken file imported on purpose, Knip's
  output did not change. A separate pass with `@babel/parser` found no parse
  errors in the 174 files, so these counts are complete.

## PHPStan results

| Group                                                | Constants bootstrap only | Final configuration |
| ---------------------------------------------------- | -----------------------: | ------------------: |
| Unused code: `method.unused`                         |                        1 |                   1 |
| Unused code: `deadCode.unreachable`                  |                        1 |                   1 |
| Unused code: `return.unusedType`                     |                        1 |                   1 |
| Conditions that never vary (`*.alwaysTrue` and similar) |                    86 |                  56 |
| Missing classes, functions, constants and files      |                      168 |                  20 |
| Undefined methods and properties                     |                       16 |                  16 |
| Return and docblock type errors                      |                        6 |                   6 |
| **Total**                                            |                  **279** |             **101** |

The first column defines only `ABSPATH` and `WPINC`. The final configuration
adds the other constants, loads the shared library's bootstrap file and stops
trusting docblock types.

- **Without `WPINC` there is no result.** Plugin files start with
  `defined( 'WPINC' ) || die;`, which ends the PHPStan process when it loads
  a class. It reports only "Some parallel worker jobs have not finished".
- **The 20 missing symbols** are 17 class and 3 function references. They
  come from optional companion plugins, Polylang, wrong class names in
  docblocks, and `str_starts_with()`, which WordPress supplies on PHP 7.4.
- **Parse errors are reported** as `phpstan.parse`. This scan had none.

## WordPress indirect use

| In use today                                                                 | Unregistered copy                                        | Result                                                                    |
| ---------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| `calendar-button/editor.js` and `frontend.js`                                | Copy of `frontend.js` that is not an entry               | Reported before entries were declared. Afterwards only the copy is.       |
| `plugins_loaded` callback in `fair-events.php`                               | Global function never passed to `add_action()`           | Neither is reported: **gap**                                              |
| Route, permission and validation callbacks in `EventLookupController`        | Public methods in a controller that registers no route   | Neither is reported: **gap**                                              |
| Private method passed to `add_action()` as `array( $this, '…' )` (temporary) | Private method never registered                          | Works: only the unregistered one is reported.                             |

Knip can't follow a script from PHP. `CalendarButtonHooks.php` enqueues
`build/blocks/calendar-button/editor.js` and `frontend.js`, which webpack
builds from the entries with the same names in `src/`. An entry that webpack
still builds but PHP no longer enqueues is therefore never reported.

## What each tool misses

Temporary examples were added to the scanned source, scanned, then removed.
Both scans afterwards matched the original output exactly. The examples are
not in any count above.

| Example                                               | Reported?                          |
| ----------------------------------------------------- | ---------------------------------- |
| JS file nobody imports                                | Yes                                |
| JS export nobody imports                              | Yes                                |
| JS function used nowhere, not exported                | No                                 |
| Export in an entry file                               | No (`--include-entry-exports` adds these) |
| PHP private method, property or constant              | Yes                                |
| PHP private property that is only written             | Yes                                |
| PHP trait, unused closure `use`, unreachable statement | Yes                                |
| PHP public method nobody calls                        | No                                 |
| PHP class or function nobody uses                     | No                                 |

## Reviewed findings

*Confirmed* means the finding is right. *False positive* means the code is
used in a way the scan doesn't count. *Uncertain* needs more than reading.

### Knip: 5 confirmed, 4 false positives, 1 uncertain

Paths are relative to `fair-events/src/`.

| Finding                                                        | Verdict        | Evidence                                                                                              |
| -------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------- |
| `isSessionRefund` in `Admin/manage-event/ticket-refunds.js`    | Confirmed      | The definition is its only occurrence in the repository. The function can go.                         |
| Default export of `Admin/event-meta-box/store.js`              | Confirmed      | Every import uses `STORE_NAME`. The store itself is in use.                                           |
| `parseCategoryParam` in `Admin/calendar/calendarView.js`       | Confirmed      | Used only in its own file; the `export` is unneeded.                                                  |
| `LOOKAHEAD_MONTHS` in `Admin/calendar/scheduleLookahead.js`    | Confirmed      | Same.                                                                                                 |
| `REASON_LABELS` in `Admin/event-notifications/historyFormat.js` | Confirmed      | Same.                                                                                                 |
| `toFilenamePart` in `Admin/event-statistics/exportChartImage.js` | False positive | `fair-events-experimental` imports it in `compare-events/comparison.js`.                              |
| `readMarkup` in `Admin/shared-signup-blocks/markup.js`         | False positive | Imported by `markup.test.js`.                                                                         |
| `generateCheckoutKey` in `blocks/event-signup/checkout-key.js` | False positive | Imported by `checkout-key.test.js`.                                                                   |
| `getEventListPath` in `blocks/sales-open-content/event-options.js` | False positive | Imported by `event-options.test.js`.                                                                  |
| `@wordpress/ui` dependency                                     | Uncertain      | Only `fair-events-shared` imports it, and it declares it too. Removing it needs a build to confirm.   |

### PHPStan: 5 confirmed, 4 false positives, 1 uncertain

Three findings are about unused code. The other seven are conditions that
never vary, which can point to an unused branch.

| Finding                                                                     | Verdict        | Evidence                                                                                                       |
| --------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------- |
| `detach_post_from_event()`, `API/EventDatesController.php:2115`             | Confirmed      | The definition is its only occurrence. Its last callers went in `fd97ee2b6`.                                   |
| Always-true condition, `Services/TicketSessions.php:215`                    | Confirmed      | The end-time branch never runs, because of a bug (below). Fix it rather than delete it.                        |
| Unneeded `??` on `occurrence_type`, `API/GetTicketsController.php:1887`     | Confirmed      | The property defaults to `'single'` and loading a row never sets it to null.                                   |
| Unneeded null check, `Models/EventDates.php:280`                            | Confirmed      | `isset()` just before it already excludes null.                                                                |
| Unneeded `method_exists()`, `Notifications/SalesSummaryOrganizers.php:108`  | Confirmed      | It checks for a method this plugin defines.                                                                    |
| Unreachable statement, `Notifications/SaleAlertFormatter.php:234`           | False positive | `test_digest_breaks_figures_down_by_mode` runs it. PHPStan loses track of an array filled by reference.        |
| `isset()` on a missing offset, `Notifications/SaleAlertFormatter.php:175`   | False positive | Same cause.                                                                                                    |
| Impossible `method_exists()`, `Notifications/InstagramAdapter.php:121`      | False positive | The class is in the optional Fair Events Experimental plugin.                                                  |
| Always-false `last_error` check, `Services/CampaignBookingFacts.php:69`     | False positive | The query just before it can set `$wpdb->last_error`.                                                          |
| Unneeded null return type, `Services/PostTranslationLinks.php:174`          | Uncertain      | It returns null only if given null. Callers guard against that, but no type declaration rules it out.          |

**Bug found on the way.** `TicketSessions::schedule()` tests
`! 0 === strpos( $end, '0000' )`. PHP reads that as `( ! 0 ) === …`, which is
always false, so a session's end time is always null. `0 !== strpos( … )` was
probably intended. It is not fixed here, because this ticket changes no
plugin code.

## Effort to adopt

### Knip

- **Configuration:** one workspace block per plugin with its webpack entries
  and any `viewScriptModule` files, in a single root configuration. Every
  consumer of shared code must be in the same scan: scanned alone,
  `fair-events` already gave one cross-plugin false positive, and
  `fair-events-shared` would give many.
- **Review:** 46 findings here (45 exports and 1 dependency). Start with the
  15 exports that also appear in the run with tests. One text search per name
  settled each one reviewed. Nobody timed the review; 1–2 minutes per finding
  is a planning assumption, or about an hour for the full list.
- **Check in other workspaces:** whether webpack builds entries that PHP
  never enqueues, whether other plugins import from `src/`, and whether every
  file parses.

### PHPStan

- **Configuration:** a bootstrap file, stubs, an installed `vendor/` and the
  right `phpVersion` for each plugin. Some plugins guard files with `ABSPATH`
  instead of `WPINC`; the bootstrap here defines both.
- **Review:** 3 unused-code findings, mixed in with 98 others. Going through
  all 101 at an assumed 3–5 minutes each is 5–8 hours, mostly on types rather
  than unused code.
- **Check in other workspaces:** which optional plugins the code probes with
  `class_exists()` or `method_exists()`, since those checks give false
  positives.
- **Not evaluated:** third-party PHPStan extensions that look for unused
  public methods and classes. That is the main gap, so evaluate one before
  reconsidering PHPStan for this purpose.
