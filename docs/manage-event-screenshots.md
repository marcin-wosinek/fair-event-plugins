# Manage Event screenshots

`npm run screenshots:manage-event` captures every Manage Event tab of one
populated demo event. It runs on the isolated local test site and needs no
manual navigation. The images are for UX and UI-consistency review.

This first iteration produces English, desktop (1280 × 900, full page)
images of a single scenario: 13 images of 12 tabs, because Overview is
captured twice. Spanish, tablet/mobile, marketing framing and more scenarios
(link-only events, generated series occurrences) are planned follow-ups
(#2043).

| Overview image           | Shows                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `01-event-details-basic` | The core Overview, with the optional features below switched off for this one image. The tab bar therefore has no Marketing tab.     |
| `02-event-details`       | The full Overview: the **Organizer** and **Team** sections and the **Event photos** card (event images), each filled with demo data. |

## Generate

```bash
npx playwright install chromium        # once
npm run screenshots:manage-event       # builds, starts and stops the test site
```

For faster iteration on an already running, already built test site:

```bash
npm run test:wp-env:start
npm run screenshots:manage-event -- --reuse
```

The command uses the same lifecycle as `test:e2e:local` (see
[TESTING.md](../TESTING.md#isolated-wordpress-test-lifecycle)). It does not
use the Docker Compose site on port 8080, so it needs no
`npm run demo:reset`; that reset prepares the Compose site for the
WordPress.org screenshots
([TESTING.md](../TESTING.md#resetting-the-demo-site)). An owned run
refuses to start while the tests instance is already running, and never
overlaps another Playwright run on the same site. Extra arguments are passed
to Playwright, e.g. `-- --reuse --grep "Finance"`. A filtered run cannot be
complete, so it is reported as failed and does not replace `latest`.

The target is the tests port resolved from `.wp-env.json` and
`.wp-env.override.json`, or `WP_BASE_URL` if set. Anything other than
`localhost`, `127.0.0.1` or `[::1]` is refused with exit status 2.

## Output

Everything is written under the gitignored
`e2e/screenshots/output/manage-event/`:

| Path                    | Contents                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `latest/NN-<image>.png` | The last complete set, e.g. `04-schedule.png`. Filenames are stable across runs.                     |
| `latest/index.json`     | Tab, variant, scenario, locale, viewport, revision, WordPress and plugin versions, feature settings. |
| `latest/index.html`     | Contact sheet of all 13 images with the same context. Open it in a browser.                          |
| `runs/<timestamp>/`     | The current run, including `results/<image>.json` capture records. Kept for debugging.               |

Each run starts by deleting the previous `runs/`. `latest` is replaced only
when all 13 images were captured and Playwright exited with status 0, so a
failed run can never mix stale and new images. The images stay local:
publishing them is a separate, deliberate step (and only ever of this
synthetic data, see [TESTING.md](../TESTING.md#ad-hoc-page-screenshots)).

## Demo data and safety

`e2e/mu-plugins/scripts/manage-event-demo.php seed` creates the
**Summer Swing Weekend**: one standalone (non-recurring) event with a public
page and a venue, two sale periods (an ended early bird and a regular one),
two ticket types, two add-ons, two workshops and two program items on the
schedule, eleven paid participants with tickets and workshop choices, one
failed payment, a group with a discount and signup visibility, two scheduled
mailings, a finance budget and three cost entries. For the Experimental
features it adds an organizer (**Demo: Swing Society**), two team members with
a role on the event, two event photos, an image brief and three marketing
deliverables: two in production (one text, one image) and one approved for
publication. All names are invented, email addresses use the reserved
`manage-event-demo.example.test` domain, and payments are written as rows: no
payment is ever initiated. The photos are drawn by the fixture itself and
uploaded to `uploads/fair-e2e-manage-event-demo/`; nothing is downloaded.

Dates are offsets from the day of the run: the event starts in 12 days and
sales cover the weeks before it. Statistics charts only the four weeks before
the event up to today, so fixed dates would leave its charts empty. Runs on
the same day produce the same screens; the dates in the images move with the
run day.

Before seeding, the fixture stops unless all of these hold:

- outgoing mail is captured by `e2e/mu-plugins/fair-e2e-support.php`;
- Mollie is served by the HTTP double in `e2e/mu-plugins/lib/`;
- the external HTTP guard (`e2e/mu-plugins/fair-e2e-external-http-guard.php`)
  refuses WordPress requests to non-local hosts;
- the payment mode is `test` and the site URL is local.

The browser is likewise limited to the test site, and avatars are switched
off so nothing is fetched from Gravatar.

The run switches the site and the `admin` user to English, avatars off, the
external HTTP guard on, and these features on:

| Features of                | Switched on                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| Fair Events                | Ticketing                                                                                |
| Fair Events Experimental   | Ticketing extensions, Mailings, Marketing assets, Organizers, Team members, Event images |
| Fair Audience Experimental | Groups, Manage Event extensions                                                          |

Marketing assets adds the **Marketing** tab. Organizers, Team members and
Event images add Overview's **Organizer**, **Team** and **Event photos**
sections. These four are off while the basic Overview is captured.

Admin notices outside Manage Event (the test site's unconfigured
Mollie OAuth credentials, for example) are hidden in the images.

## Cleanup

Before its first change, the run stores the original settings, including which
were absent, in the option `fair_e2e_manage_event_demo_recovery` of the test
site itself.

- **The run ends, fails, or is interrupted with Ctrl-C (SIGINT) or SIGTERM:**
  the demo and its uploaded files are removed and the original settings are
  restored before the command exits, and before an owned test site is stopped.
- **The run is killed (SIGKILL) or the machine crashes:** the settings record
  stays on the test site. The next screenshot run against that site first
  removes the leftover demo and restores the original settings, and only then
  starts. Until then the site keeps the run's settings.
- **Something cannot be removed or restored:** the command fails and keeps the
  record. The next run retries, and creates no new demo until that succeeded.

The demo is recognized by the `_fair_e2e_manage_event_demo` post meta, the
reserved email domain, its upload folder and its exact names, so other records
and files on the site are kept. Its event date is deleted through Fair Events,
so each plugin removes its own related data. Tables and version options that a
feature installs when first switched on stay.

## Tabs and their prerequisites

The demo is viewed as an administrator, with every plugin in `.wp-env.json`
active.

| #   | Tab        | Registered by              | Offered when                                                                                                                                         |
| --- | ---------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Overview   | fair-events                | Always.                                                                                                                                              |
| 2   | Prices     | fair-events                | Fair Events **Ticketing** feature on. Disabled for a generated series occurrence or a link-only event.                                               |
| 3   | Schedule   | fair-events-experimental   | Fair Events Experimental active, Ticketing on, and the event's **Workshop schedule** enabled (Prices → More options).                                |
| 4   | List       | fair-events                | Ticketing on. Disabled for a link-only event.                                                                                                        |
| 5   | Marketing  | fair-events-experimental   | Fair Events and Fair Events Experimental active, Experimental **Marketing assets** on, and the viewer can `manage_options`.                          |
| 6   | Messages   | fair-events                | Ticketing on. A generated series occurrence or a link-only event shows only why there is nothing to edit.                                            |
| 7   | Groups     | fair-audience-experimental | Both Experimental plugins and Fair Audience active; Ticketing, Experimental **Ticketing extensions**, **Groups** and **Manage Event extensions** on. |
| 8   | Audience   | fair-audience              | Fair Audience active.                                                                                                                                |
| 9   | Mailings   | fair-audience-experimental | Fair Audience and Fair Audience Experimental active; Experimental **Mailings** and **Manage Event extensions** on.                                   |
| 10  | Statistics | fair-events                | Fair Audience active, and the viewer can `manage_options`.                                                                                           |
| 11  | Finance    | fair-events                | Fair Finance active.                                                                                                                                 |
| 12  | Admin      | fair-events                | Always.                                                                                                                                              |

## What counts as a capture

The spec first checks that Manage Event offers exactly the manifest's tabs
and none of them is disabled. A missing, disabled or unlisted tab fails the
run and is named in the output.

It also checks that they come in the manifest's order. Each tab is opened
directly with `event_date_id` and its canonical `tab` parameter. It is captured
only when:

- the tab is the selected one;
- the demo data listed under `ready` in the manifest is visible (e.g. the
  first participant on List, both chart areas on Statistics);
- for the full Overview, the Organizer, Team and Event images sections each
  show their demo data; for the basic one, none of the three is on the page;
- no spinner or error notice remains and no REST request failed or
  returned a 4xx/5xx status;
- web fonts and every image have loaded;
- the page has not changed for half a second, so charts have finished
  animating.

Any failure exits non-zero and prints the affected tab with its reason,
e.g. `tab "finance": Timed out waiting for data`. A setup failure (inactive
plugin, missing protection) is reported against the scenario.

## Troubleshooting

- **`Refusing to seed the Manage Event demo; missing protections: …`**: the
  support mu-plugins are not mounted. Run against the wp-env tests instance,
  never the development stack.
- **`Required plugins are not active`**: the tests instance lost its plugin
  set, e.g. after an interrupted spec that toggles plugins. Run
  `npx wp-env run tests-cli wp plugin activate --all`, or reset it
  ([TESTING.md](../TESTING.md#resetting-leftover-test-data)).
- **A tab fails on its `ready` data**: open
  `test-results/<test>/test-failed-1.png` and the Playwright output. A wording
  change in the UI needs the manifest's `ready` locator updated.
- **`The Manage Event demo was not fully removed: …`**: an earlier run could
  not be recovered, so this one stopped before changing anything. Fix the
  cause named in the message and rerun, or reset the tests database. To only
  clean up, run
  `npx wp-env run tests-cli wp eval-file wp-content/mu-plugins/scripts/manage-event-demo.php finish`.

## Adding or changing tab coverage

`e2e/screenshots/manage-event-tabs.js` is the manifest. When a tab is added,
renamed or removed:

1. Update its entry: `name` (the `tab` URL parameter), `title`, `plugin`,
   `prerequisites` and `ready` locators. Keep the entries in tab order; the
   position sets the filename. A tab that needs more than one image gets its
   variants in `IMAGE_VARIANTS`.
2. Extend `manage-event-demo.php` so the tab has realistic data, and its
   cleanup so nothing stays behind. Enable any new feature bundle in
   `FAIR_E2E_DEMO_FEATURES` (`e2e/mu-plugins/lib/manage-event-demo-state.php`),
   and document the prerequisite in the table above.
3. Run `npm run test:tooling`. Its manifest test finds every file in the
   workspaces' `src/` that uses the `fairEvents.manageEvent.tabs` filter and
   fails until the manifest matches the tabs registered there. A tab's name may
   be a string or a constant from the same file or a relative import; a name it
   cannot resolve fails the test and names the file.
4. Run the command twice and review every image.
