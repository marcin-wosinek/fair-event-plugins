# Testing

This monorepo keeps tests close to the code they verify and uses a shared,
isolated WordPress lifecycle for tests that need a live site.

## Choosing a test type

| Test type       | Runner                       | Location                          | Use for                                                       |
| --------------- | ---------------------------- | --------------------------------- | ------------------------------------------------------------- |
| JavaScript unit | Jest                         | `src/**/__tests__/*.test.js`      | Pure utilities, transformations, and business logic           |
| React component | Jest + React Testing Library | `src/**/__tests__/*.test.jsx`     | Rendering, interaction, and component state                   |
| PHP unit        | PHPUnit                      | `__tests__/**/*Test.php`          | Pure PHP and isolated integration boundaries                  |
| REST API        | Playwright request API       | `src/API/__tests__/*.api.spec.js` | Live WordPress routes, permissions, validation, and responses |
| End to end      | Playwright browser           | `e2e/**/*.spec.js`                | Complete browser workflows and feature integration            |
| Upgrade         | `npm run test:upgrade`       | `tests/upgrade/`                  | A populated site updated from an older Fair Events release    |

Screenshot generation, Plugin Check reporting, and temporary WP-CLI checks are
supporting workflows rather than additional test types.

### Naming and placement

- Match unit and component test names to their source files.
- Use uppercase `API/` for REST controllers and keep API specs beside them in
  `src/API/__tests__/`.
- Put new behavioral browser specs in the repository-root `e2e/` suite, the
  only browser suite standard CI runs. Use subdirectories when they make the
  suite easier to navigate. Workspace `e2e/` folders hold only dedicated
  screenshot generators and existing specs awaiting their move; see
  [Spec placement check](#spec-placement-check).
- Use `.api.spec.js` only for REST API specs and `.spec.js` for E2E specs. This
  keeps Playwright discovery unambiguous.
- Shared helpers may live in a nearby `__tests__/helpers/` directory.

## Verification planning and handoff

### External integration discovery

A short technical spike is the default recommendation for third-party
integration work, including changes to existing integrations such as
Instagram, WhatsApp, and Mollie. It also applies when a design depends on an
unfamiliar authentication flow, permission model, or external page format.
Before finalizing the implementation plan, check current official
documentation and validate the provider assumption with the smallest
representative operation, using the intended account, permissions, and
environment. Keep the spike proportionate: one read or one test-mode
operation is often enough.

Reuse recent evidence instead of repeating the spike when it covers the same
operation, account, permissions, environment, and relevant API version or
page format. Link that evidence in the plan. When any of those conditions
differs, the old evidence does not cover the new assumption.

Record the documentation links and date checked, the operation and relevant
environment, its result, and remaining constraints. Distinguish what the
provider documents, what the spike observed, and what remains unverified.
Keep credentials, tokens, and personal data out of shared evidence.

Examples:

- **Instagram:** read the specific media or fields the feature needs with the
  intended account and permissions, rather than relying on documented field
  lists alone.
- **WhatsApp:** in an authorized test environment, verify the specific
  operation the feature depends on, such as the template or message type and
  the status it reports. Do not message real recipients.
- **Mollie:** the
  [#2469 discovery result](https://github.com/marcin-wosinek/fair-event-plugins/issues/2469#issuecomment-7282354233)
  read back an existing test-mode refund through the Connector's OAuth client
  and observed its terminal `refunded` state with the expected amount and
  operation metadata. That observation cleared the planning blocker for
  organizer-initiated refunds without issuing a new refund.

Timebox the initial investigation to about 30–60 minutes, proportional to the
uncertainty. A timeout, unavailable account, or missing permission is a
recorded blocker, not evidence of feasibility. Plan discovery separately if
necessary; dependent implementation stays blocked and out of Ready until the
assumption is resolved. Continue independent work where possible. Discovery does not
authorize production writes, sending messages, or account changes; use a
read-only operation or an authorized test environment where appropriate.

### Representative site scenarios

For changes involving persisted data, migrations, sessions, or plugin
boundaries, name the relevant existing-site scenarios during planning. Select
only conditions affected by the change: older records, an absent optional
plugin, a disabled feature, manual edits, or a previous owner returning after
an ownership transfer. Include fresh-install behavior when installation or
upgrade behavior changes.

Describe the initial state, action, and observable expected result. Reproduce
realistic conditions with synthetic fixtures, without copying production
personal data. Add focused API/E2E regression coverage where lasting coverage
matters; use the temporary WP-CLI recipe below for a one-off integration
check. Follow the local test scope limits in `AGENTS.md`.

The implementation report maps these scenarios to evidence and names any
unverified cases. When a testing follow-up exposes a missed scenario, reproduce
it before changing code and add regression coverage where appropriate.

### Cross-plugin ownership check

Applies when work changes shared business data or integration behavior:

- a write, copy or deletion of a concept listed in
  [BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md);
- the states of such a concept, or when they change;
- a hook, REST route, service or stored ID another plugin relies on;
- behavior when an optional plugin is absent.

A change inside a single plugin can qualify. When none of these apply, skip
the check: the plan needs no ownership section and no extra documents. When
unsure, look the concept up in the ownership table; if it isn't there and no
other plugin uses the behavior, the check doesn't apply.

**Plan.** For each affected concept, name:

- the authoritative plugin, and the consumers;
- who maintains each derived record or historical snapshot;
- the existing integration point (service, route or hook) and the document
  that describes its contract;
- behavior when an optional plugin is absent, where relevant.

For each new or changed transition, state the trigger, the prior and resulting
states, who authorizes it, who performs it, and what consumers observe. For a
change to an established transition, describe the current contract and what
changes in it. Then name its integration test: the initial site state, the
action, the expected result in the owner and in each consumer, and the focused
command that runs it. List `BUSINESS_DATA_OWNERSHIP.md` and the exact
integration documents under `## Read first`.

**Conflicts.** Compare the proposal with the ownership rules, the
[known exceptions](./BUSINESS_DATA_OWNERSHIP.md#known-exceptions) and the
current code. A conflict is a proposal that writes another plugin's records,
decides another plugin's transition, or copies or extends a known exception.
Name the conflict, recommend a resolution and give the alternatives. Get a
decision before implementation starts, and record it under `## Decisions` in
the plan, or in a `## Decision` comment when a plan is already posted. An
existing exception the work leaves unchanged is not a conflict.

**Implement.** Update the affected contract documentation and integration
coverage in the same PR as the behavior. Document a changed transition in the
reference that already covers it. Where none does, add a focused section to
the closest relevant document. When the work fixes or finds an ownership
exception, update that list too.

**Review before the PR.** Compare the diff with the approved responsibilities.
Look for:

- unexpected writes to another plugin's records;
- lifecycle decisions duplicated outside the owner;
- contract documentation the change made stale;
- transitions without an integration test.

Fix what is in scope. A newly found ownership conflict needs a decision, as
above. List anything unresolved under **Remaining** in the testing handoff,
and recommend an ownership review when a finding stays open or a transition
changed.

### Browser spec placement and discovery

A plan that adds or moves a behavioral browser spec names its root path
(`e2e/<name>.spec.js`) and the focused local command,
`npm run test:e2e:local -- e2e/<name>.spec.js`, adding
`--grep "<test title>"` when only one case needs to run. The implementer runs
that exact command and reports its result.

Before opening or updating a PR with a new or moved spec, record the test
titles standard CI discovers, without starting WordPress:

```bash
CI=1 npm run test:e2e -- --list --reporter=list --project=chromium e2e/<name>.spec.js
```

The listing establishes discovery; the standard `E2E` status for the PR
revision, including the `E2E shard inventory` check, establishes execution.
Don't wait for it: list it as pending in the testing handoff (see
[Pending CI results](#pending-ci-results)).

### Testing handoff

Include a concise testing handoff in the final completion report. For
`make-pr`, post the handoff as a comment on the source issue with a link to
the PR. For other PR workflows, include it in the PR description. Link to detailed evidence rather than repeating long logs:

- **Where:** page URL or exact navigation to the affected behavior.
- **Build:** tested commit SHA and environment; deployed version only if
  verified. Before diagnosing a failed manual check, confirm that the site is
  running the intended build and required companion plugin versions.
- **Setup:** required plugins, feature flags, account permissions, and
  synthetic sample data.
- **Check:** a few concrete actions, each with its expected outcome.
- **Evidence:** automated and WordPress/browser checks already performed,
  including the planned representative scenarios.
- **Remaining:** unverified checks, the reason, and the owner responsible for
  acceptance. Name the requester for checks needing their account or judgment
  unless another owner has accepted the handoff.

Scale this to the change. For an internal refactor, explain when automated
coverage is sufficient and no additional manual check adds value. Do not ask
the maintainer to repeat checks already completed without a specific reason.
Do not claim deployment or acceptance based solely on passing local tests.

PR creation or merge does not complete pending acceptance checks. Record
pending checks in the testing handoff and follow `TICKETS.md` § Acceptance
after merge for project status and closure.

#### Pending CI results

Agent sessions don't wait for CI after pushing a PR: no polling, background
watchers or scheduled rechecks. Several tickets rotate through one workspace,
and a waiting session holds it up. The only exception is the SonarQube check,
which `make-pr` waits for because it usually takes a minute or two (see
[SonarQube review](#sonarqube-review)). When another result is needed, record
it under **Remaining** in the testing handoff (on the ticket for `make-pr`)
with the full SHA, the run or check link, what it must show, and its owner.
Results are read, and failures fixed, when the maintainer asks for it.

### SonarQube review

SonarQube Cloud analyzes every PR revision and `main`. Its GitHub check
(`SonarCloud Code Analysis`) is tied to an exact commit and reports the
quality gate; the read-only Cloud API supplies the findings. Review the
**latest PR revision** before merge. `make-pr` runs this review after opening
or updating the PR, and fixes what it finds before posting the testing handoff.
In other workflows, run it when the maintainer asks for the results:

```bash
node scripts/sonar-review.mjs pr <number>            # current PR head
node scripts/sonar-review.mjs pr <number> --sha <sha> # recheck one revision
node scripts/sonar-review.mjs main <merge-sha>        # after merge
```

The helper prints a JSON report. It also reports any Sonar-named Actions job
for that commit, because a scanner failure is separate from a failed gate.
Each run waits at most **15 minutes**, starting at its first check. Polling
does not extend the limit, and each request is capped to the time remaining.
A recheck run gets its own 15-minute limit. `SONAR_TOKEN` is read from the
environment only when set, and is never printed. Do not paste tokens into
commands, tickets, or PRs.

| State             | Meaning and action                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `passed`          | Gate passed for this exact SHA. Still review any listed issues or hotspots.                                                   |
| `gate-failed`     | Analysis published for this SHA with a failed gate condition or findings. Review them as below.                               |
| `pending-timeout` | **"analysis pending — wait limit reached."** Record the timeout as below.                                                     |
| `skipped`         | The check or Actions job was skipped. Report it; this does not verify anything.                                               |
| `failed`          | The scanner, job, or check failed before publishing usable results. Report the link; this does not verify anything.           |
| `unavailable`     | No Sonar check suite or job exists for the SHA, or an evidence source returned 4xx. Report it; this does not verify anything. |
| `superseded`      | The PR head moved during the wait. Review the new head; results for one SHA never verify another.                             |

**Review loop.** Fix actionable issues, hotspots, and failed gate conditions
introduced by the PR, including metrics such as duplication that have no
issue annotation. Keep fixes within the ticket's scope. Do not suppress,
mark as accepted, or restructure code only to obtain a passing result.
Existing findings outside the PR's changes do not trigger unrelated changes.
After a fix, rerun the affected local checks, push, and review the new SHA.
List every finding or gate condition left open with its link and the reason
(for example: false positive with an explanation, or out of scope with a
follow-up ticket).

**Report.** The testing handoff and final report list the full SHA
reviewed, the state, the check or dashboard link, and the remaining
findings. Read the PR head again before reporting; if it has moved, the
review is incomplete.

**Timeout.** A `pending-timeout` leaves Sonar verification **incomplete**.
Record it on the ticket and in the PR completion report: the full target SHA,
the analysis or check link if any, the last observed status (`lastStatus`),
the expiry time (`expiredAt`), and the recheck owner. The PR author owns the
recheck unless a named maintainer explicitly accepts it. The owner reruns
the helper with `--sha`, reviews the findings, and records the outcome. A
fix pushed afterwards needs its own review.

**Default-branch criterion.** PR analysis never satisfies a ticket criterion
that requires a `main` analysis. Record it as pending with its owner, and
follow `TICKETS.md` § Acceptance after merge. After merge, the owner runs the
`main` mode with the merge commit SHA (the squash commit for a squash merge).
It accepts only an analysis of a `main` revision that contains that commit.
Record the analysis link, analyzed SHA (`analyzedSha`), and an assessment
against the ticket's criteria. The same 15-minute limit and timeout record
apply.

## Unit and component tests

Use `.test.js` for JavaScript logic that does not need a DOM. Use `.test.jsx`
with React Testing Library for components, including block editor components,
admin pages, and interactive UI.

Run the unit suites from the repository root:

```bash
npm test
npm run test:js
npm run test:tooling
npm run test:js --workspace=fair-events
```

From a workspace, focus a file or use watch/coverage options as needed:

```bash
npm run test:js -- src/utils/__tests__/validation.test.js
npm run test:js -- --watch
npm run test:js -- --coverage
```

Jest configurations should discover `**/__tests__/**/*.test.js` and
`**/__tests__/**/*.test.jsx` and exclude `node_modules/`, `vendor/`, `build/`,
`svn/`, `e2e/`, and `.api.spec.js` files. Collect JavaScript coverage from
`src/`, excluding test, entry-point, dependency, and generated files. Aim for
70% or better coverage for new code where that measure is meaningful.

### Asserting absence after an asynchronous action

Wait for the action's own visible outcome (for example `await
findByText( 'Settings saved.' )`), then assert the related state, including
absence, straight away with `queryBy…`. When the outcome and its side effects
must agree, the component should update them in the same render: set them in
the action's handler, not in an effect that reacts to changed data. Wrapping
the absence check in `waitFor` would only hide a render where they disagree.

Wait for absence separately only where the change is meant to arrive later
(for example a list that reloads after the save), and say why in a comment.
Testing Library flushes effects inside `act`, so a passing assertion does not
prove there was no inconsistent render in between. To check that, wrap the
component in React's `<Profiler onRender>` and inspect the DOM on each commit,
as the save-completion tests in
`fair-events/src/Admin/event-notifications/__tests__/` do.

Repository-level Node utilities use the built-in Node test runner under
`scripts/__tests__/*.test.mjs`; `npm test` includes them through
`test:tooling`.

In CI the two suites run in separate jobs: `npm run test:js` in **JavaScript
tests** (`js-tests`), and `npm run test:tooling` as the last step of
**Repository validation** (`validation`), described below. Neither waits for
the build, so a test failure doesn't stop the build from uploading the
`plugins` artifact. Both release jobs still require them; see
[DEPLOYMENT.md](./DEPLOYMENT.md). Neither suite may depend on compiled
`build/` output or Composer dependencies, because their jobs don't
install or build them.

### Repository validation

The **Repository validation** CI job (`validation`) runs the source-level
documentation and policy checks, each as its own step, and then the tooling
tests. The checks are
`composer:validate`, `node scripts/block-docs.mjs check`, `lint:docs`,
`node scripts/validate-agent-workflows.mjs`, `validate:native-popups`,
`validate:text-domains`, `validate:php-compat`, `validate:shared-version`,
`validate:plugin-coverage` (release scripts cover every plugin workspace, and
each plugin declares the shared WordPress minimum; see
[RELEASES.md § Plugin discovery](./RELEASES.md#-plugin-discovery)) and
`validate:e2e-placement` ([Spec placement check](#spec-placement-check)).
Like the test jobs it doesn't wait for the build, and both release jobs
require it; see [DEPLOYMENT.md](./DEPLOYMENT.md). It installs only npm
dependencies, PHP (for `composer validate`) and Subversion (for the tooling
tests), so these checks may not depend on `build/` output or Composer
dependencies.

The tooling tests share the job because both need the same setup (#2889).
A failed check skips the checks after it, but **Run tooling tests** still
runs unless setup failed or the run was cancelled. Either failure fails the
job; the step list shows which one it was.

CI calls the agent workflow validator directly: its fixture tests are part of
`test:tooling`, which runs later in the same job. Locally,
`npm run validate:agent-workflows` still runs the validator and those fixtures
together.

Checks of the generated packages stay in the build job:
`scripts/verify-dist-archive.cjs` verifies the ZIPs before the `plugins`
artifact uploads, and each plugin build still fails on invalid block
documentation while generating `block-docs/`.

## PHP unit tests

Use PHPUnit for pure PHP logic that needs neither a WordPress bootstrap nor a
database. It is also useful for regression tests at boundaries that are hard or
unsafe to reach through an API spec, such as arguments passed to a third-party
SDK client.

The repository uses plain PHPUnit 13: no Brain Monkey, WP_Mock, or Mockery.
PHPUnit is installed once, in the isolated Composer project
`tools/php-tests/`, and never in a workspace's `require-dev`. Each suite
still loads only its own workspace's production autoloader, so plugin
dependency graphs stay separate.

```bash
npm run test:php:install                          # once, and after tools/php-tests/composer.lock changes
(cd fair-events && composer install)              # each workspace you test
npm run test:php                                  # every PHP suite
npm run test:php -- --workspace=fair-events       # one suite (repeatable)
npm run test:php -w fair-events -- --filter Signup # from npm's workspace flag, PHPUnit options after --
PHP_BINARY=/path/to/php8.4 npm run test:php       # a specific PHP binary
```

The runner (`scripts/php-test-runner.mjs`) runs the suite of the workspace
it is started from, or every suite when started from the repository root.

A workspace with PHP tests follows this convention:

- `phpunit.xml` references the `tools/php-tests` schema, points to
  `__tests__/bootstrap.php`, and discovers `__tests__/**/*Test.php`. It sets
  `failOnWarning`, `failOnNotice`, `failOnDeprecation` and
  `failOnPhpunitDeprecation`. Fix what they report instead of suppressing
  it.
- Tests use a `Fair…\Tests\…` namespace mirroring the namespace under `src/`.
- Use attributes, not docblock annotations, which PHPUnit 12+ ignores:
  `#[DataProvider( 'cases' )]` with a `public static` provider,
  `#[RunInSeparateProcess]` and `#[PreserveGlobalState( false )]`.
- The bootstrap loads Composer, defines `WPINC`, and provides only the small
  WordPress function stubs needed by the code under test.
- If the subject uses `$wpdb`, provide the smallest useful fake rather than
  adding a database library.
- The workspace's `test:php` script is `node ../scripts/php-test-runner.mjs`.

When a workspace has a PHP suite, its `test` script must run `test:php` after
`test:js`. The root `npm test` runs every workspace `test:js`, then
`test:php`, then `test:tooling`. Omit `test:php` entirely when no PHP suite
exists; a script pointing at a missing `phpunit.xml` is stale.
`npm run validate:php-compat` enforces both rules.

Examples live in `fair-events/__tests__/` and
`fair-payments-connector/__tests__/Payment/MolliePaymentHandlerTest.php`.

### PHP versions

Three version ranges apply, and they are deliberately different:

| What                                                                                           | PHP                                      | Checked by                                                      |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------- |
| Plugin runtime (shipped)                                                                       | 7.4, 8.0, 8.2 or 8.3 minimum per plugin  | `php-runtime` CI jobs                                           |
| PHPUnit suites and tooling                                                                     | 8.4 and 8.5 (PHPUnit 13 requires 8.4.1+) | `php-tests` CI jobs                                             |
| WordPress environments (default CI jobs, wp-env dev and tests sites, Docker Compose dev stack) | 8.5                                      | `.wp-env.json`, `compose.yml`, checked by `validate:php-compat` |

The WordPress environments run current PHP so that deprecations real sites
hit show up in development and CI. That version is not a plugin minimum;
raising it changes no `Requires PHP` or Composer `platform` value.
`npm run validate:php-compat` fails when `compose.yml`'s WordPress images or
any literal `php-version:` in `.github/workflows/` disagrees with
`.wp-env.json` `phpVersion`. Matrix legs (`${{ matrix.php }}`) are the other
two ranges and are not checked against it. To change the version, edit
`.wp-env.json` and let the check list every other place.

Per-plugin minimums and the rules for changing them are in
[PHP_PATTERNS.md § Supported PHP Versions](./PHP_PATTERNS.md#supported-php-versions).
PHPUnit 13 receives bugfixes until February 2028
(<https://phpunit.de/supported-versions.html>). Plan the next major before
then.

Contributors need PHP 8.4+ with `dom`, `json`, `libxml`, `mbstring`, `xml`,
`xmlwriter` and `tokenizer` for PHPUnit. `pcntl` is needed for
fair-timetable's time limits (PHPUnit warns without it). `gd`, `zip` and
`intl` are needed for fair-audience's spreadsheet dependency. The plugins
themselves keep supporting older PHP. Don't use 8.4+ syntax in `src/`
because the tests happen to run there.

CI covers the runtime minimums in three ways, since PHPUnit cannot run on
them:

- `php-runtime` (PHP 7.4, 8.0, 8.2, 8.3): for each workspace at that minimum,
  `node scripts/php-compat.mjs runtime --minimum=<version>` installs the
  locked production dependencies, runs `composer check-platform-reqs
--no-dev`, lints every shipped PHP file with `php -l`, and loads
  `vendor/autoload.php` (including Composer's platform check).
- `npm run test:php:compat` (in the PHP 8.4 `php-tests` job) runs
  PHPCompatibilityWP over shipped PHP with `testVersion <minimum>-`. This
  catches newer functions and APIs that `php -l` accepts. It uses the
  PHPCompatibility 10 alpha, the only line that knows PHP 8.x, which needs
  PHPCS 4. That is why it lives in `tools/php-tests/` and not beside the
  root PHPCS 3 install.
- `npm run validate:php-compat` (Repository validation job) checks the
  declarations.

Run the runtime check locally against an older PHP with Docker, for example
`docker run --rm -v "$PWD":/app -w /app/fair-events php:7.4-cli php -l fair-events.php`.
The CI job is the authoritative check.

### Upgrading an existing local wp-env site

A change to `phpVersion` (or anything else in `.wp-env.json`) reaches an
existing local site on its next `wp-env start`. wp-env notices the changed
configuration and rebuilds the containers, keeping the development and tests
databases. It skips that step without warning when wordpress.org is
unreachable, so do it while online:

1. Check that no run is using the instance: `pgrep -fl "playwright test"`.
2. Run `npx wp-env start`. The rebuild takes a few minutes; both databases
   are kept.
3. Check the version: `npx wp-env run cli php -v` and
   `npx wp-env run tests-cli php -v`. If either still shows the old version,
   run `npx wp-env start --update`.
4. After a `core` change, upgrade both databases:
   `npx wp-env run cli wp core update-db` and
   `npx wp-env run tests-cli wp core update-db`. Without it wp-admin shows
   "Database Update Required". Runs of `test:api:local` and `test:e2e:local`
   that start the instance do this for the tests site; `--reuse` runs do not.

Secondary worktrees follow the same steps; the ports in
`.wp-env.override.json` carry over. Don't use `wp-env destroy` for this. It
deletes the databases and images, and nothing about a version change needs
it.

### WordPress release

`.wp-env.json` `core` pins the WordPress release both wp-env sites run, as
`"WordPress/WordPress#<version>"` (currently `WordPress/WordPress#7.2`;
#2393), or, ahead of a major release, as an official release-candidate
archive such as `"https://wordpress.org/wordpress-7.2-RC3.zip"` (#2504; see
[Release-candidate pins](#release-candidate-pins)). CI and local runs test
that exact release, and changing it changes the CI image cache key
(`scripts/wp-env-images.mjs`), so a new pin is really tested.

**Checking the tested version.** `scripts/api-test-runner.mjs` runs
`wp core version` on the tests site in its "Checking WordPress readiness"
phase (after `wp core update-db`, which upgrades a tests database kept from an
older pin; without it wp-admin shows "Database Update Required"), so every `test:api:local` and `test:e2e:local` run prints the exact
release (for example `7.2`) right before the tests start. In CI, open any
shard of the API tests or E2E workflow run and look in the test step's log
for the same phase; each shard installs WordPress fresh from the pin. For a
site you started yourself, run `npx wp-env run tests-cli wp core version`
(or `cli`).

**No automatic updates.** `e2e/mu-plugins/fair-e2e-pinned-core.php` turns
off WordPress automatic updates on both wp-env sites, so a site pinned to a
release candidate no longer updates itself to the next one mid-run (#2616).
The E2E suite's global setup and teardown (`e2e/support/core-pin.js`)
compare `wp core version` with the pin: in CI a mismatch fails the run,
locally it prints a warning. A kept local site that updated itself before
this change still runs the newer release; run
`npx wp-env destroy` and start it again to reinstall the pinned one.

**No WordPress.org lookup.** `@wordpress/env` 12.x resolves its built-in
default `core: null` on every `wp-env start` and `wp-env run`, before the pin
overrides it, which costs a stable-check request that a dropped connection
turns into a failed setup command. The test runners (`scripts/api-test-runner.mjs`,
so `test:api:local` and `test:e2e:local` too, and
`scripts/performance-runner.mjs`) preload `scripts/wp-env-pinned-core.cjs`
through `NODE_OPTIONS` for every child process they start. It acts only
inside the wp-env process, so the `wp-env` commands specs and helpers start
are covered, while npm, npx and Playwright are untouched. It replaces wp-env's
latest-release lookup with the pinned version when the effective root `core`
(`WP_ENV_CORE`, then `.wp-env.override.json`, then `.wp-env.json`) is an exact
`WordPress/WordPress#<version>` or an official
`https://wordpress.org/wordpress-<version>-RC<n>.zip` archive. Without an
exact pin, wp-env keeps its own lookup. CI image preparation (`createBuildPlan()` in
`scripts/wp-env-image-adapter.cjs`) installs the same patch in-process. A bare
`npx wp-env …` in a terminal still makes the lookup; add the shim yourself
with `NODE_OPTIONS=--require=./scripts/wp-env-pinned-core.cjs` if you need it.
The shim supports the same wp-env major as the image adapter and fails with
`UnsupportedWpEnvError` when that changes, so a wp-env major upgrade must
update both. Delete it once wp-env resolves `core` only after merging the
configuration.

**Updating the pin.** The `Update WordPress pin` workflow
(`.github/workflows/update-wordpress-pin.yml`) runs daily and compares the pin
with the release WordPress.org's stable-check marks `latest`
(`scripts/wordpress-pin.mjs`). On a newer stable release it pushes the new pin
to the `automation/update-wordpress-pin` branch and opens a PR, or updates the
open one, naming both versions and linking the announcement from the
WordPress version history. An open PR that already proposes the latest
release is left alone. A failed or ambiguous lookup fails the run before
anything is written; the next day's run tries again. Start it by hand with
`gh workflow run update-wordpress-pin.yml` to pick up an urgent release. Merge
its PR like any dependency update, once the regular CI suites pass. Updating
by hand works too: edit `core` and follow
[Upgrading an existing local wp-env site](#upgrading-an-existing-local-wp-env-site).

The workflow writes with a fine-grained personal access token, because pushes
and PRs made with the default `GITHUB_TOKEN` don't start the PR's checks. The
default token stays read-only, and only the branch-push and PR steps see the
PAT. A run that finds the pin current needs no PAT; one that finds a newer
release fails with an error naming the secret before it writes anything.

**Setting up the token.** A maintainer creates the PAT and keeps it current:

1. Under GitHub **Settings → Developer settings → Fine-grained tokens**,
   generate a token with **Only select repositories** set to
   `marcin-wosinek/fair-event-plugins`, and repository permissions
   **Contents: Read and write** and **Pull requests: Read and write**
   (Metadata: Read is added automatically). Grant nothing else.
2. Pick an expiration (at most a year) and note the date.
3. Save it as the `WORDPRESS_PIN_PAT` repository Actions secret
   (`gh secret set WORDPRESS_PIN_PAT`).
4. Before it expires, generate a replacement the same way, overwrite the
   secret, then delete the old token. An expired or revoked token makes the
   push step fail when a newer release appears.

After setting or rotating the secret, start the workflow by hand. When a newer
release is out, check that it opens one PR whose checks start automatically,
that a repeat run leaves that PR alone, and that a later release updates the
same PR.

**Trying another release locally.** Add `core` to `.wp-env.override.json`,
next to any port overrides already there, then `npx wp-env start`:

```json
{
	"port": 8890,
	"testsPort": 8891,
	"core": "WordPress/WordPress#7.1.4"
}
```

For a one-off run, set `WP_ENV_CORE=WordPress/WordPress#<version>` instead.
Use the same value for `wp-env start` and every later command against that
site, test runs included, because each `wp-env` command reads the
configuration again. Remove the override and run `npx wp-env start` to return
to the pin.

#### WordPress 7.0 compatibility run

Every plugin supports WordPress 7.0 and newer, while regular CI runs only the
pinned current release. To check the oldest supported release, start the same
suites on it by hand:

```bash
gh workflow run integration-tests.yml --ref <branch> -f suites=both \
  -f wordpress_version=7.0
```

`wordpress_version` accepts a stable release (`7.0` or `7.0.9`), and any other
value fails the run before the build. The shards set it as
`WP_ENV_CORE=WordPress/WordPress#<version>` for image preparation, the site
start and the tests, so `.wp-env.json` and its daily updater are unaffected.
Leave it empty to test the pin; pushes and pull requests always do.

Run it before raising a `@wordpress/*` package, adopting a newer core API or
changing the minimum. Record the run link, the commit (on the run's summary)
and the version each shard prints under "Checking WordPress readiness".

#### Release-candidate pins

Ahead of a major release the pin can point at the newest published release
candidate, so local and CI runs catch compatibility problems before it ships.
RC builds have no `WordPress/WordPress` Git tag, so the pin is the official
archive from the [release archive](https://wordpress.org/download/releases/):
`https://wordpress.org/wordpress-<version>-RC<n>.zip`. Other archive URLs
(nightlies, betas, mirrors) are not exact pins: the shim ignores them and the
updater fails on them.

- **A newer RC.** Edit the URL by hand (for example `RC3` → `RC4`) once the
  archive is listed, then follow
  [Upgrading an existing local wp-env site](#upgrading-an-existing-local-wp-env-site).
  The updater does not track candidates.
- **While the RC window lasts**, the daily updater keeps running. Stable
  releases older than the RC's release, including security releases of the
  previous branch, leave the pin alone; the run logs a notice instead.
- **The stable handoff.** As soon as WordPress.org reports the RC's release
  (or a later one) as latest, the updater opens its usual PR replacing the
  archive URL with `WordPress/WordPress#<version>`. Review it like any other
  pin update: check its API and E2E runs pass and report the stable version.
  To switch before the updater runs, start it with
  `gh workflow run update-wordpress-pin.yml`, or replace `core` by hand with
  the stable tag. Both `.wp-env.json` and any personal `core` override in
  `.wp-env.override.json` need the stable value. The updater does not touch
  `compose.yml`: move its image to the stable release in the same PR (or right
  after it), as described in
  [Docker Compose development stack](#docker-compose-development-stack).

#### Docker Compose development stack

The `compose.yml` development site (port 8080) runs the same WordPress
release as the wp-env pin, from the
[official `wordpress` image](https://hub.docker.com/_/wordpress). Its
`wordpress` service uses the exact matching Apache tag:
`wordpress:<version>-php<phpVersion>-apache` for a stable release (for
example `wordpress:7.2-php8.5-apache`, the current image), or the `beta-` tag
for a release candidate (for example `wordpress:beta-7.2-RC3-php8.5-apache`).
Keep the PHP
part equal to `.wp-env.json` `phpVersion`; `npm run validate:php-compat`
checks that, but not the WordPress version. Check the configured image with
`docker compose config --images`, and the running site's version with
`docker compose exec wpcli wp core version`.

**Upgrading an existing Compose site.** The image copies WordPress into the
`wordpress` volume only when that volume is empty, so a new tag alone leaves
an existing site on its old core files. Update core in place to keep the
database and uploads:

1. Pull and recreate the containers: `docker compose up -d`.
2. Update the core files to the release the image names, for example
   `docker compose exec -u 33:33 -e HOME=/tmp wpcli wp core update --version=7.2`
   (use the release candidate's version, such as `7.2-RC3`, while the image
   is a `beta-` tag). The `-u 33:33` matters: the
   `wordpress:cli` image runs as Alpine's `www-data` (uid 82), but the
   volume's files belong to the Apache image's `www-data` (uid 33), so
   without it the update fails with `Could not create directory`.
3. Upgrade the database:
   `docker compose exec -u 33:33 -e HOME=/tmp wpcli wp core update-db`.
4. Check `docker compose exec wpcli wp core version` and open wp-admin; it
   should show the new version and no "Database Update Required" screen.

Don't remove the `wordpress` or `db` volumes for this; they hold the site's
content.

### Native popup check

`npm run validate:native-popups` scans the production JavaScript in
`src/` of fair-events, fair-payments-connector, fair-form, fair-audience,
fair-events-experimental, fair-payments-connector-experimental, fair-finance,
fair-platform and fair-audience-experimental (`SCANNED_PLUGINS` in
`scripts/validate-native-popups.mjs`) for browser-native `confirm()`, `alert()` and `prompt()` — bare, or through
`window`, `globalThis` or `self`, including computed (`window[ 'alert' ]`)
and optional (`window?.confirm?.()`) forms. It parses each file, so comments,
strings, object keys, methods on other objects and locally bound functions of
the same name don't count; `__tests__/`, `*.test.*`/`*.spec.*` and `build/`
are skipped. It reports `file:line:column`, fails on a parse error, and has
no allowlist or baseline — replace the popup per
[UI_GUIDELINES.md](./UI_GUIDELINES.md#popups-and-confirmations). CI runs it
in the Repository validation job; its fixtures live in
`scripts/__tests__/validate-native-popups.test.mjs` (part of `test:tooling`).

## Isolated WordPress test lifecycle

REST API and behavioral E2E tests use the same lifecycle runner and an isolated
`@wordpress/env` `tests` instance. The normal commands own the instance they
start, wait for WordPress readiness, run the selected suite, and stop the
instance after success, failure, or interruption. That includes a
`wp-env start` that fails or is interrupted part-way: whatever containers it
brought up are stopped too. An interrupt that arrives between steps starts no
further steps. `@wordpress/env` 12 needs Node.js 22.13 or later; the
repository's Node.js minimum already covers that.

| Environment            | Tool                | Port     |
| ---------------------- | ------------------- | -------- |
| Regular development    | `docker compose up` | 8080     |
| Isolated API/E2E tests | `@wordpress/env`    | **8889** |

The runner supplies `CI=1`, `WP_BASE_URL=http://localhost:<tests port>`,
`WP_ADMIN_USER=admin`, `WP_ADMIN_PASS=password`, and
`WP_ADMIN_PASSWORD=password`. Both password names remain available while
existing specs use both conventions. The regular development stack is not
started or required.

The tests port is resolved the way wp-env resolves it: `WP_ENV_TESTS_PORT`
first, then `.wp-env.override.json` merged over `.wp-env.json`
(`env.tests.port` before `testsPort`), and 8889 by default. A second worktree
that moves its instance in `.wp-env.override.json` (for example to
`"port": 8890, "testsPort": 8891`) therefore tests its own site with the same
commands, `--reuse` included.

An owned run refuses to use an already-running test instance so it can never
stop services started elsewhere. For a faster feedback loop, explicitly start
the instance and pass `--reuse`; reused runs check readiness but skip builds,
Composer installation, provisioning, and cleanup.

```bash
npm run test:wp-env:start
npm run test:api:local -- --reuse --workspace=fair-events
npm run test:e2e:local -- --reuse e2e/smoke.spec.js
npm run test:wp-env:stop
```

When builds and production Composer dependencies are already in place (for
example, prepared by an earlier step or a previous run), pass `--prepared`
to skip compiling and installing. The run still owns the environment: it
refuses an already-running instance, then starts, provisions, tests, and
stops its own, exactly like a default run.

```bash
npm run test:api:local -- --prepared --workspace=fair-events -- --grep "returns tickets"
npm run test:e2e:local -- --prepared e2e/smoke.spec.js
```

Before starting WordPress, `--prepared` checks every plugin workspace the
test site loads, not only the one under test: each needs a `build/` with
JavaScript (when it has a `build` script) and `vendor/autoload.php` (when it
has a `composer:install:prod` script). Library workspaces without a plugin
header, such as `fair-events-shared`, are skipped, except for builds they
write into the test site: `e2e/mu-plugins/admin-table-example/build/` from
`fair-events-shared` (`TEST_SITE_BUILDS` in `scripts/prepared-outputs.mjs`). Missing outputs fail the
run with exit status 2, listing each path and the command that prepares it;
nothing is built or installed automatically. The check covers presence
only, not freshness or dependency integrity, so rebuild after changing
sources. `--prepared` and `--reuse` cannot be combined: `--reuse` leaves
starting, provisioning, and stopping to you.

Use `test:e2e:setup` only when the isolated instance also needs a full
workspace build, production Composer install, and permalink provisioning.
For an already-built tree, `test:wp-env:start` avoids repeating that work.

A `--reuse` instance kept alive across a long session of ad-hoc debugging
(manual `curl`/API calls, repeated spec runs, fixture creation) accumulates
stale posts/pages/events that never get cleaned up. That can flake unrelated
specs that count or list all items of a type, with confusing failures like
a test timing out well past what the assertion itself should take. A plain `test:wp-env:stop` + `test:wp-env:start`
does **not** clear this, because the database volume persists across a
restart. Reset it as described below. If a full-suite run surfaces failures
unrelated to the change you're testing, check whether they reproduce in
isolation (`--grep` for API specs, a spec path for E2E) before treating them as
a regression.

#### Resetting leftover test data

Signs that the tests database needs a reset:

- Local query counts far above the hosted baseline (e.g. `listings` at 1,341
  queries locally against 60 hosted).
- A spec that looks for its row on the first screen of an admin list times
  out because dozens of leftover posts or pages come first.
- A spec that expects an empty site (no event sources, no events in a week)
  fails on its first assertion.

CI starts from an empty database every time, so failures caused by leftovers
pass there.

To reset:

1. Check that no run is using the instance: `pgrep -fl "playwright test"`.
2. Run `npx wp-env reset tests`. It takes about 20 seconds and empties only the
   tests database. The development site and its data are untouched. WordPress
   is reinstalled, the plugins listed in `.wp-env.json` are activated again
   (their tables are recreated), and the `e2e/mu-plugins` support layer,
   Basic Auth included, keeps working because it is mounted from disk.
3. Restore pretty permalinks, which the reset sets back to the default:
   `npx wp-env run tests-cli wp rewrite structure '/%postname%/' --hard`.
   Owned `:local` runs do this themselves; `--reuse` runs don't.

Use `wp-env destroy` only when the containers themselves are broken. It also
deletes the Docker images, so the next start rebuilds everything. The
`cleanup-*.php` scripts in `e2e/mu-plugins/scripts/` remove one spec's
fixtures; they are not a general reset.

The raw `test:api` and `test:e2e` scripts remain available for CI and advanced
debugging with a manually managed environment. Prefer the `:local` commands for
normal development.

### Troubleshooting lifecycle runs

Use the last phase heading in the output:

- **Browser validation**: install Chromium with
  `npx playwright install chromium`. Host-library or launch errors remain
  visible in Playwright output.
- **Preparation**: inspect workspace build or production Composer output.
- **Startup/readiness**: inspect Docker, `wp-env`, permalink, and WordPress
  readiness output.
- **API/E2E execution**: the environment is ready; a non-zero result comes
  from Playwright discovery, startup, or an assertion.
- **Cleanup**: the runner reports stop failures separately. A cleanup error
  becomes the command status only when no earlier phase failed.

### CI environment images

The E2E, API and performance workflows prepare wp-env's Docker images in a
shared step, `.github/actions/prepare-wp-env`, before the runner starts
WordPress (#2359). Without it, each `wp-env start` on a fresh runner builds
four images, and that build downloads Alpine and Debian packages, the
Composer installer and its signature, and PHPUnit on every run. A single
TLS error there failed a whole shard before any test ran.

**How it works.**

1. `node scripts/wp-env-images.mjs key` asks the installed wp-env for the
   exact Dockerfiles and build arguments `wp-env start` would generate
   (`scripts/wp-env-image-adapter.cjs`) and hashes them into the cache key,
   with the upstream images, the runner OS, architecture and image version,
   `.wp-env.json` (and `.wp-env.override.json`), the root `package.json` and
   `package-lock.json`, the preparation scripts and action, a schema version
   and the ISO week.
2. The archive for that exact key is restored. There are no `restore-keys`:
   a prefix match would be a build from other inputs.
3. `prepare` loads the archive and checks that every image is there and
   carries the key in its label (**hit**). If the archive is missing
   (**miss**), or can't be loaded or lacks an image (**fallback**), it pulls
   current upstream images, writes the generated Dockerfiles and runs
   `docker compose build`, then saves the archive. The cache entry is saved
   right after preparation, so a later test failure doesn't lose it.
4. The runner starts wp-env with the adapter preloaded. It rewrites the
   generated Compose file so the built services use the prepared images
   with no `build:` section, and every archived image gets
   `pull_policy: never`. A reused start builds and pulls nothing. The
   adapter refuses an image whose Dockerfile hash differs from what this
   start generates, or a manifest made for another wp-env version.

Only images are cached: never databases, volumes, credentials or installed
WordPress. The ISO week in the key rebuilds from current upstream images at
least weekly, which bounds how old their security fixes can get.

**Retries.** Image pulls and the build get three attempts, 15 s and 45 s
apart, only when the output matches a known transient network error (TLS,
DNS, connection resets, registry 5xx and rate limits, apk/apt/curl/Composer
download errors). Each retry is logged as a `Transient network error`
warning. BuildKit keeps finished layers, so a retry resumes at the failed
step. Any other failure fails at once, and tests are never retried by this
mechanism. To check both paths in CI, dispatch `Integration Tests` with
`simulate_preparation_failure`: `transient` ignores the cache and fails the
first build attempt with the getcomposer.org error, and `persistent` fails
every attempt.

**When it fails.** The step emits an `Environment preparation failed` error
annotation and job summary naming the phase (`configuration`, `pull`,
`build`, `validate`), the attempts and the error. Its result and log are
uploaded as `wp-env-prepare-<job>-attempt-<n>`. No test runs: the workflow
skips the test step, and a runner handed a failed result refuses to start
(exit status 2). The `E2E` and `API Tests` status jobs read those artifacts
and say which shards failed in preparation rather than in tests. The status
still fails, so rerun the failed jobs.

**Troubleshooting.**

- `UnsupportedWpEnvError`: a wp-env upgrade changed the generator the
  adapter wraps (module paths, exported functions, Dockerfile names). Update
  `scripts/wp-env-image-adapter.cjs` and its supported major versions.
- `StaleImageError` during `wp-env start`: the Dockerfiles changed between
  preparation and start. Rerun the job. If it repeats, an input that
  affects the Dockerfiles is missing from the key.
- Each run's summary shows the cache outcome, attempts, timings and archive
  size. Use it to compare restore and load against a fresh build.

Locally nothing changes: without `FAIR_WP_ENV_PREPARED`, `wp-env start`
builds as usual. To try the CI path, run
`node scripts/wp-env-images.mjs prepare --archive=<tar> --results-dir=<dir>`
and pass `FAIR_WP_ENV_PREPARED=<dir>/result.json` to a `:local` run.

### Long runs: durations and one run at a time

**Full API and E2E suites run in CI, not locally.**
[`integration-tests.yml`](#integration-test-workflow) runs them on every PR
that touches them; together they take about 70 minutes, which is
no use as a local feedback loop. Locally, run individual tests (`--grep`) or at
most one whole spec file, then push and let CI cover the rest. Don't block
on, or wait for, a local full-suite run.

Full suites run with a single worker and take a while. Approximate figures
(November 2026; CI job = critical path with balanced shards):

| Suite                                       | Tests | Local                                     | CI job             |
| ------------------------------------------- | ----- | ----------------------------------------- | ------------------ |
| Root E2E (`test:e2e:local`)                 | 465   | ~40–55 min\*, plus ~5 min build and start | ~17 min (4 shards) |
| fair-events API (`--workspace=fair-events`) | 439   | ~12 min with `--reuse` (measured)         | —                  |
| All API workspaces (`test:api:local`)       | 1328  | ~40–55 min\*, plus ~3 min build and start | ~21 min (4 shards) |

\* Estimated from CI, where the unsharded root E2E test phase took 34–53 min
and the unsharded API test phase 39–52 min.
Local API runs have been about 1.5× slower per test than CI. Workspace E2E
suites (fair-events has 114 tests) don't run in CI. Run them with
`--workspace` and name specs by path (see
[End-to-end tests](#end-to-end-tests)). A regex filter can also match the
WordPress.org screenshot spec, which then rewrites `assets/screenshot-*.png`.

Every spec assumes it is the only client of the test database. Specs count
places and tickets, read captured mail, and change site options such as the
timezone. Two overlapping runs therefore produce failures that look like a
broken environment but are not: counts off by one (`Expected: 2, Received:
3`), unexpected `ticket_type_sold_out` 409s, extra captured emails, and
`socket hang up`. To avoid them:

- **Run one Playwright process per test instance.** That includes ad-hoc
  single-spec reruns: don't start them while a full suite is running against
  the same port. Wait, or use another worktree's instance.
- **Don't change the checkout during a run.** wp-env mounts the worktree
  live, so `git checkout`, `reset`, `rebase` or a rebuild changes the code
  under test mid-request. The tests site then logs fatals such as
  `Class "…" not found`. To compare against `main`, wait for the run to
  finish first.
- **No output for a while doesn't mean a run has died.** The line reporter
  prints one line per test, and seed-heavy specs (e.g.
  `EventStatistics.api.spec.js`) spend minutes in WP-CLI fixtures. A
  finished run ends with a summary (`N passed (12.0m)`). Until you see one,
  check `pgrep -fl "playwright test"` before starting anything else. Send
  each run's output to its own file so two runs never share one log.
- **Check the server before blaming the environment.** Read this worktree's
  tests-site PHP log with
  `docker logs "$(basename "$(npx wp-env status --json | jq -r .installPath)")-tests-wordpress-1" 2>&1 | grep "PHP Fatal"`
  (`wp-env logs` can miss these). Then rerun the failing spec on its own
  with `--retries=0`. If it passes alone, the failure came from shared state
  or an overlapping run, not from the code.
- **Worktrees with their own ports:** the `:local` runner follows
  `.wp-env.override.json`. When you run Playwright directly instead, set
  `WP_BASE_URL` to this worktree's tests port, or the specs fall back to
  another site:
  `CI=1 WP_BASE_URL=http://localhost:8891 WP_ADMIN_USER=admin WP_ADMIN_PASS=password WP_ADMIN_PASSWORD=password npx playwright test …`

### Integration test workflow

`.github/workflows/integration-tests.yml` (**Integration Tests**) is the only
entry point for the API and E2E suites in CI (#2326). It runs on every push to
`main` and every pull request:

1. **`Select suites`** applies the path rules in
   `scripts/integration-suites.mjs` to the change (`git diff` against the
   pull request's base, or the pushed range). Pushes and pull requests use
   the same filters. If the changed files can't be listed, both suites run.
   A change that selects neither runs nothing else. See
   [Trigger policy](#integration-trigger-policy) below.
2. **`Prepare integration build`** runs `npm run build` and then
   `npm run composer:install:prod` once, and packages every runtime plugin's
   `build/`, generated `block-docs/` and production `vendor/`, plus the
   admin table example the tests site's mu-plugin serves, with
   `scripts/integration-build.mjs pack`. The tar archive keeps file modes;
   `integration-build.json` next to it records the commit, workflow run,
   preparation attempt, archive checksum and included paths. It uploads the
   pair as `integration-build-attempt-A` (retained 30 days) and outputs the
   artifact's exact id. Databases, uploads, wp-env state, `node_modules`,
   browsers and release ZIPs are never included. The release `plugins`
   artifact from `continuous-integration.yml` is separate packaging output.
3. **`API / …`** and **`E2E / …`** call the reusable `api-tests.yml` and
   `e2e.yml` with that id. Each inventory job and each of the eight shards
   runs as before, except that a shard installs only npm dependencies (plus
   the browser and Docker images it needs), downloads the build by id, and
   runs `scripts/integration-build.mjs restore` before starting WordPress.
   Restore fails, and the shard never rebuilds, if the artifact is missing
   (expired or deleted), the manifest names another commit, run or attempt,
   the checksum differs, the archive holds anything outside its declared
   paths, or a runtime plugin is left without its outputs. The shard then
   runs `test:api:local`/`test:e2e:local` with `--prepared`, so every shard
   still starts, provisions and stops its own wp-env database, uploads and
   settings.
4. **`API Tests`** and **`E2E`** are the single statuses, as before. Each
   fails when suite selection or preparation failed, and is skipped when the
   change doesn't select its suite.

<a id="integration-trigger-policy"></a>**Trigger policy (#2327).** The
filters favor correctness over CI time, and each selected suite runs in full:

- **Both suites:** everything in a workspace listed in the root
  `package.json` that no narrower rule below covers (backend services,
  repositories, hooks, bootstrap PHP, shared PHP and JavaScript, manifests,
  lockfiles, webpack configuration, block documentation in
  `src/blocks/*/docs/`, which is a build input, and unclassified files);
  root `package.json`, `package-lock.json`, `composer.json` and
  `composer.lock`; `.wp-env.json`, `e2e/mu-plugins/`, `e2e/drop-ins/`, and
  anything in `e2e/` not listed as E2E only, including the `e2e/support/`
  helpers API specs also import; `integration-tests.yml`; and the preparation
  and lifecycle tooling, including the local scripts it imports or the builds
  run (`block-docs.mjs`, `check-e2e-shards.mjs`), the shard timings and their
  tests.
- **API only:** `<workspace>/src/API/__tests__/` (specs, helpers and
  fixtures), `check-api-shards.mjs`, its test, `verify-oauth-proxy.mjs` and
  `api-tests.yml`.
- **E2E only:** browser specs, `e2e/global-setup.js`,
  `e2e/global-teardown.js`, `e2e/screenshots/`, the `e2e/support/` helpers the
  script lists by name, the root `playwright.config.js`,
  `workspace-e2e-runner.mjs`, `wordpress-pin.mjs`, the E2E inventory test and
  `e2e.yml`.
- **Neither:** Jest and PHPUnit tests with their helpers, fixtures and
  configuration (`__tests__/` outside `src/API/`, `*.test.js`,
  `jest.config.*`, `jest.setup.*`, `phpunit.xml`); standalone documentation
  (root `*.md` and `docs/`, a workspace's other `*.md` files and
  `readme.txt`, `e2e/README.md`); and unrelated tooling.

A pull request runs every suite any of its files needs, so adding
documentation or unit tests to a runtime change skips nothing. A move counts
as both its old and new path.

A unit-test fixture that a suite or an `e2e/mu-plugins/` double also reads
needs its own rule (for example `bank-entries.xlsx`). The selector's test
follows the imports and fixture paths of both suites, and fails when a file
one of them uses doesn't select it: move that file to the rule for the suites
that use it. A new `e2e/support/` helper runs both suites until it is listed
as E2E only.

A new workspace is covered as soon as it is added to the root
`package.json`. When a preparation or lifecycle script gains a new local
import, or a workspace build starts running another root script, add that
file to the shared rule in `scripts/integration-suites.mjs` and a case to
`scripts/__tests__/integration-suites.test.mjs`
(`node --test scripts/__tests__/integration-suites.test.mjs`).

**Superseded runs (#2886).** Pushing a new revision to a pull request cancels
that PR's older run of this workflow and of `continuous-integration.yml`.
Other PRs, pushes to `main` and manual runs are never cancelled this way, and
manual runs on one ref can overlap.

**Manual runs.** Actions → _Integration Tests_ → _Run workflow_, or
`gh workflow run integration-tests.yml --ref <branch> -f suites=api|e2e|both`
(add `-f php_diagnostics=true` for the
[PHP diagnostics sweep](#php-diagnostics-sweep), or `-f wordpress_version=7.0`
for the [compatibility run](#wordpress-70-compatibility-run)). `api-tests.yml` and
`e2e.yml` can no longer be dispatched on their own.

<a id="focused-repetition-runs"></a>**Focused repetition runs.** To show
that a flaky E2E scenario is fixed, repeat it on CI's environment (Ubuntu,
Node.js 24, locked dependencies, the prepared build, an isolated tests site
on PHP 8.5, `CI=1`, locked headless Chromium). The run uses one runner with a
clean test database that is kept between repetitions, so the spec's cleanup
is exercised too:

```bash
gh workflow run integration-tests.yml --ref <branch> -f suites=e2e \
  -f e2e_focus_spec=e2e/user-flows/notification-configurations.spec.js \
  -f e2e_focus_grep='confirms, removes only its row and keeps its history' \
  -f e2e_focus_repeat_each=30
```

It replaces the four shards with one `E2E focused run` job that runs
`test:e2e:local --prepared <spec> --project=chromium --repeat-each=<n>
--retries=0 --workers=1 [--grep <pattern>]`. Retries are always off, because
the Playwright configuration enables two under `CI`. The job summary records
the commit, Node.js and Playwright versions, and the exact command. The
Playwright report is uploaded as for a shard. Pull requests and pushes never
set these inputs.

**Reruns.** _Re-run failed jobs_ keeps the preparation job's outputs, so the
rerun shards restore the same build of the same attempt; reports and API
coverage verification read every attempt's artifacts as before. _Re-run all
jobs_ prepares a new `integration-build-attempt-A` and passes its id to every
shard. When the build has expired or was deleted, a rerun shard fails with
that message: use _Re-run all jobs_ or start a new run.

### REST API tests

Use Playwright's request API for real HTTP tests of REST routes. API specs should
cover authentication and permissions, validation, response shape, errors, and
observable WordPress behavior. They use test-only Basic Auth supplied by
`e2e/mu-plugins/fair-e2e-basic-auth.php`; they do not open browser pages.

Run all API suites or focus a workspace and Playwright selection:

```bash
npm run test:api:local
npm run test:api:local -- --workspace=fair-events
npm run test:api:local -- --workspace=fair-events -- GetTickets.api.spec.js --grep "returns tickets"
```

The root command runs `npm run test:api --workspace=<name>` for each workspace
that defines `test:api`, in root `package.json` order. A failing workspace does
not stop the next one; the run fails with the first failing status and names
the failing workspaces at the end. API-capable workspaces should expose a
script that targets `src/API/__tests__/`; workspaces without API specs should
omit it.

Two runner options exist mainly for CI, and work locally too:

```bash
# Run the second of six duration-balanced API shards.
npm run test:api:local -- --shard=2/6
# Write api-results/<workspace>.json (Playwright JSON) and
# api-results/timings.json (build, Composer, wp-env start, readiness,
# each workspace, cleanup).
npm run test:api:local -- --results-dir=api-results
```

`--shard` is owned by the runner, not forwarded to Playwright. It lists every
API workspace, assigns their spec files together to shards by recorded
duration, and runs each workspace with a `--test-list` of its files in that
shard; a workspace with no files there is skipped. Combined with
`--workspace`, it runs only that workspace's part of the shard. See
[Rebalancing shards](#rebalancing-shards). `--results-dir` switches the reporters to `github,html,json`, so every
workspace also leaves an HTML report in `<workspace>/playwright-report/`.

**Run WP-CLI fixtures one at a time.** Await each `npx wp-env run` before
starting the next; don't wrap several in `Promise.all`. In CI run 41784629083,
two concurrent `wp-env run` calls left wp-env reporting `Environment not
initialized` for every later fixture, across all remaining workspaces and the
final cleanup. To test a race between server-side writers, start the
processes inside the container from one `wp-env run`. The `parallel` action of
`e2e/mu-plugins/scripts/payment-links.php` shows how: it starts each child
`wp eval-file` with `proc_open`, waits an optional `delayMs` between starts, and
returns all results in order.

The same rule holds for E2E specs: never start a background `wp-env run` (for
example with `spawn`) and keep calling `wpCli()` or `runScript()` while it
runs. A spec needing a long-lived concurrent process lets one fixture
coordinate the whole phase. The `contend` action of
`e2e/mu-plugins/scripts/notification-startup-fixture.php` (#2188) shows the
pattern:

- It starts the lock holder as a child `wp eval-file` with its output in files.
- It waits for a ready file instead of a fixed sleep, and signals release
  through a second file. Every wait has a deadline.
- It reads state through fresh child processes, so its own option cache never
  answers.
- It makes the real page request to the `tests-wordpress` service with the
  site's `Host` header, because `localhost` inside the CLI container is the
  container itself.
- It stops the holder and removes the signal files on every failure. It
  reports the holder's output, exit code and signal with `ok: false` instead
  of failing the WP-CLI run, so the spec can attach them to the report.

`.github/workflows/api-tests.yml`, called by the
[integration test workflow](#integration-test-workflow), uses the same
lifecycle command and test-only authentication as local development, split
into six isolated shards:

- **`API shard N/6`** jobs each restore the run's prepared build and run
  `npm run test:api:local -- --prepared --shard=N/6 --results-dir=api-results` on their
  own runner, so every shard has its own wp-env containers, database, uploads,
  captured emails and settings. Inside a shard the suite stays sequential
  (`workers: 1`, `fullyParallel: false`, two CI retries), because specs share
  WordPress state. Shards don't cancel each other when one fails.
- **`API shard inventory`** lists every workspace's suite through its own
  `test:api` script, without WordPress, computes the same assignment as the
  shards, lists each shard through the same `--test-list` files, and fails on
  listing errors, an empty suite, or a test that is missing from every shard or
  assigned to more than one (`scripts/check-api-shards.mjs --total=6`). Test
  keys include the workspace. The uploaded inventory also records each
  shard's files and estimated seconds.
- **`API Tests`** is the single status. It fails unless the inventory check
  and all six shards succeeded, and it compares each shard's JSON results with
  the planned inventory: a planned test that never ran, or an unplanned one
  that did, fails it. Existing skips count as run; flaky retries and failures
  are listed in its step summary.

Every shard uploads `api-report-shard-N-of-6-attempt-A` (`api-results/` with
timings and JSON results, plus each workspace's HTML report and
`test-results/` traces) on success as well as failure. Open the failing shard's
job: its log ends with the failing workspaces, and its step summary has the
phase timings. Reports are not merged. For benchmark runs, dispatch
`gh workflow run integration-tests.yml --ref <branch> -f suites=api`.

Shards hold whole spec files, balanced by recorded duration across all
workspaces ([Rebalancing shards](#rebalancing-shards)). Change the shard count
in one place, `API_SHARDS` in the `Select suites` job of
`integration-tests.yml`: the inventory check, matrix, job names and artifact
names follow it.

Before rebalancing, measured in November 2026 (#2153; five runs each of one commit per layout,
dispatched together, 1250 tests, PHP 8.5, Playwright 1.64.1,
`ubuntu-latest`, two CI retries, all caches warm, queue delay excluded):

| Median (range)           | Sequential (1 job) | 4 shards         |
| ------------------------ | ------------------ | ---------------- |
| Workflow elapsed (min)   | 45.3 (42.1–55.9)   | 22.9 (18.1–24.5) |
| Test step, slowest job   | 44.4 (41.2–54.9)   | 21.9 (17.0–23.1) |
| Runner minutes, all jobs | 46 (43–56)         | 66 (64–68)       |
| Failed runs              | 1 of 5             | 0 of 5           |

Sharding halves the wait for a result and costs about 45% more runner
minutes: each shard repeats ~3 minutes of setup (build, wp-env start), and the
inventory and status jobs add about 2 minutes. Shard 3 is the slowest (17–23
min of test time against 8–15 for the others), mostly because a slow
fair-payments-connector spec group lands there. Every run had the known flaky
retry in fair-audience's `SignupHookBridge` free-signup test, in both layouts.
The failed sequential run lost its wp-env site mid-suite (`Environment not
initialized`).

The changes that run it are listed in the
[trigger policy](#integration-trigger-policy).

### End-to-end tests

Use browser E2E specs for complete journeys such as registration, RSVP,
payments, block insertion, admin workflows, or integration across features.
The root Playwright configuration discovers only the repository `e2e/` suite;
it does not automatically run every workspace E2E suite.

Run the root suite, a workspace suite, or an individual spec:

```bash
npm run test:e2e:local
npm run test:e2e:local -- --workspace=fair-events
npm run test:e2e:local -- e2e/smoke.spec.js --grep "admin login"
npm run test:e2e:local -- --workspace=fair-events -- e2e/events-week.spec.js --project=chromium
```

Playwright options keep their order and interactive modes use the same owned
lifecycle:

```bash
npm run test:e2e:local -- --headed
npm run test:e2e:local -- --debug
npm run test:e2e:local -- --ui
```

Workspace eligibility comes from the authoritative root `package.json` and
requires a `test:e2e` script. The workspace runner defaults discovery to
`e2e/`, preventing accidental API-spec execution. If a forwarded `.spec.js`
path is present, it replaces that default discovery filter.

The isolated instance mounts and activates only the plugins listed in
`.wp-env.json`. A workspace that requires an unmounted plugin fails clearly;
the runner does not silently alter provisioning.

Fair Calendar Button and Fair Timetable are mounted through `mappings` but
stay inactive, so unrelated specs keep the same baseline. A root spec that
needs one of them, or needs an active plugin turned off, uses the
`pluginState` fixture from `e2e/support/plugin-state.js`
(`pluginState.activate('fair-timetable')`). It changes plugins through
WP-CLI, records each plugin's status before its first change, and restores
them in reverse order in teardown, with its own timeout, even when the test
or the browser fails. Deactivate a dependent plugin before the plugin it
requires, for example Fair Events Experimental before Fair Events.

To add a root E2E test:

1. Add a `*.spec.js` file under `e2e/`. New behavioral specs go here, never
   under a workspace ([Spec placement check](#spec-placement-check)).
2. Import from `@playwright/test`.
3. Navigate with paths such as `page.goto('/wp-admin')`; `baseURL` is supplied.
4. For admin flows, log in through `/wp-login.php` with `WP_ADMIN_USER` and
   `WP_ADMIN_PASSWORD`. See `e2e/smoke.spec.js`.

Specs that capture outgoing mail or replace external services use the test-only
support layer in `e2e/mu-plugins/`. See [`e2e/README.md`](./e2e/README.md).

To run work a flow deferred to WP-Cron (a queued delivery, a deferred email),
use `runScheduledHooks([hook, …])` from `e2e/support/cron-diagnostics.js`,
not `wp cron event run --due-now`. Since WP-CLI 3.0, `--due-now` respects
WordPress's `doing_cron` lock. While a web-spawned `wp-cron.php` holds it,
the command skips everything with a stderr warning and still exits 0 (#2616).
A named hook ignores the lock and runs every scheduled event of that hook
through its registered callback. The helper also records allowlisted cron
state around the run in the job log and in
`e2e-results/cron-diagnostics.jsonl`.

To test an installation where a plugin was **never** installed (no tables,
options or history, which deactivation on the shared site leaves behind), use
a fresh-install site: a separate WordPress in the tests database, selected by
the `X-Fair-E2E-Site` header or `FAIR_E2E_SITE` for WP-CLI. See
[`e2e/README.md` § Fresh-install sites](./e2e/README.md#fresh-install-sites).

To save a post/page through the standard Gutenberg editor (as opposed to a
plugin's own custom admin app), the top-bar button is labeled **"Save"** for
an already-published item, not "Update" — and the screen has a second,
unrelated "Save"/"Open save panel" element, so
`getByRole('button', { name: 'Save', exact: true })` is required to avoid a
strict-mode violation.

#### Spec placement check

`npm run validate:e2e-placement` (`scripts/validate-e2e-placement.mjs`) runs
in **Repository validation**, independently of the integration-suite filters,
so a misplaced spec fails even when E2E is skipped. It reads the workspace
list from the root `package.json` and checks every Playwright spec
(`*.spec.js` and its variants) inside a workspace. A workspace spec passes
only if it is:

- a REST API spec at `<workspace>/src/API/__tests__/**/*.api.spec.js`;
- a dedicated screenshot generator: the exact file a workspace `screenshots`
  or `screenshots:*` script passes to `playwright test`
  ([WordPress.org screenshots](#wordpressorg-screenshots)); or
- listed in the migration manifest, `scripts/e2e-placement-exceptions.json`.

Anything else fails with the path and the root location to move it to.

The manifest lists, by exact path, the workspace behavioral specs that existed
before the rule. It may only shrink. When a PR moves a spec under root `e2e/`,
it removes that entry; an entry whose file is gone is stale and fails. The
check compares the manifest with the base branch (`--base=<ref>`, default
`origin/$GITHUB_BASE_REF`, else `origin/main`). Once the base has the
manifest, an added entry fails, so a new or renamed workspace spec cannot
borrow an exception. Before that, each entry must name a file that exists on
the base. If the base cannot be resolved, fetch it (`git fetch origin main`);
CI checks out full history for this job.

#### Calling `wp.apiFetch` from a spec

A spec that creates fixtures with the browser's `wp.apiFetch` must wait for a
callable client first. WordPress prints `#wpadminbar` near the top of the
admin body, but the `wp-api-fetch` script loads further down the page, so
`waitForSelector('#wpadminbar')` can return while the document is still
`loading`. At that point `window.wp` already exists, holding the scripts that
loaded earlier, so the call fails with `wp.apiFetch is not a function` rather
than `wp is not defined`. The failure only shows on a slow runner and passes
on retry. This caused the block-docs examples flakes in #2152.

Wait with `waitForFunction(() => typeof window.wp?.apiFetch === 'function')`
on an admin URL before the first request, and again after every navigation.
`e2e/block-docs-examples.spec.js` does this through
`e2e/support/block-docs-api-fetch.js`. The helper waits up to 10 seconds, then
fails with the stage, URL, request and what it found instead of a client. It
sends each request exactly once. `e2e/block-docs-api-fetch.spec.js` covers it
without a WordPress site.

`.github/workflows/e2e.yml`, called by the
[integration test workflow](#integration-test-workflow), runs the same managed
lifecycle on relevant pull requests, split into four Playwright shards:

- **`E2E shard N/4`** jobs each restore the run's prepared build and run
  `npm run test:e2e:local -- --prepared --shard=N/4` on
  their own runner, so every shard has its own wp-env containers, database,
  uploads, captured emails and settings. The runner assigns whole spec files
  by recorded duration and runs its shard's files through `--test-list`
  ([Rebalancing shards](#rebalancing-shards)). Inside a shard the suite stays
  sequential (`workers: 1`, `fullyParallel: false`), because specs share
  WordPress state. Shards don't cancel each other when one fails.
- **`E2E shard inventory`** lists the suite without WordPress, computes the
  same assignment, lists each shard through the same `--test-list`, and fails
  if the suite is empty or any test is missing from every shard or assigned to
  more than one (`scripts/check-e2e-shards.mjs`).
- **`E2E`** is the single status: it fails unless the inventory check and all
  four shards succeeded. Its step summary also lists every test that failed a
  first attempt and passed on retry, with the first error
  (`scripts/e2e-retry-summary.mjs`, report only). Retries stay on; a green run
  with entries there is hiding first-attempt failures (#2667). Reproduce one
  with `--retries=0 --repeat-each=<n>` before choosing a fix.

Every shard uploads `playwright-report-shard-N-of-4-attempt-A` (HTML report,
traces and failure screenshots, plus `e2e-results/results.json` with stats),
on success as well as failure. Open the failing shard's job and its artifact;
reports are not merged.

`--shard` covers the root suite only; combining it with `--workspace` is
rejected. Change the shard count in both the matrix and the inventory check's
`--total`.

Before rebalancing, measured in November 2026 (#2102; five runs each, 446 tests, PHP 8.5,
Playwright 1.64.1, `ubuntu-latest` = ubuntu-26.04, all caches warm):

| Median (range)           | Sequential (1 job) | 4 shards         |
| ------------------------ | ------------------ | ---------------- |
| Workflow elapsed         | 42.8 (34.6–54.3)   | 20.9 (20.3–22.5) |
| Test step, slowest job   | 41.7 (33.7–53.1)   | 19.7 (18.9–21.4) |
| Runner minutes, all jobs | 43 (35–55)         | 65 (58–69)       |

Sharding halves the wait for a result and costs about 50% more runner
minutes: each shard repeats ~3 minutes of setup (caches, Docker images,
wp-env start). The shards are uneven: shard 4 takes 16–18 min of test time,
shard 2 only 4–6 min, so the slowest shard sets the elapsed time. Flaky
retries came from the block-docs examples spec (`wp.apiFetch is not a
function` right after login), which also flaked in sequential runs; see
[Calling `wp.apiFetch` from a spec](#calling-wpapifetch-from-a-spec) for the
cause and fix (#2152).

### Upgrade tests

`npm run test:upgrade` updates a populated site from an older Fair Events
release and checks that its data survived. A fresh install can't show that.
It is local and opt-in; CI doesn't run it yet (#2923).

```bash
npm run test:upgrade                                    # smoke scenario, this checkout
npm run test:upgrade -- --candidate ~/fair-events.zip   # a prebuilt archive
npm run test:upgrade -- --scenario tests/upgrade/scenarios/smoke-missing-signup.json
```

A run takes about a minute once the Docker images are present. It:

1. packages the candidate and checks it with `verify-dist-archive.cjs`,
2. downloads the starting release and checks its pinned SHA-256,
3. starts a disposable WordPress and activates the starting release,
4. seeds the dataset and checks the baseline; an invalid one stops the run,
5. replaces the plugin files while the plugin stays active,
6. sends one web request, so the upgrade runs as on a normal startup, without
   reactivation or a direct migration call,
7. compares the site with the baseline, then removes everything it created.

**Prerequisites:** Docker with Compose v2 as a local engine, `unzip`, and
access to WordPress.org. To package the checkout, also WP-CLI with the
[`dist-archive` command](https://github.com/wp-cli/dist-archive-command) and
current build output, because the runner packages `build/` and `vendor/` as
they are:

```bash
npm run build -w fair-events
npm run composer:install:prod -w fair-events
```

The candidate's version comes from the last release tag, such as
`2.9.0-32-g22b471510`; uncommitted changes add `-dirty`. Packaging uses a
copy, so `dist/` and the working tree stay untouched.

**Isolation.** Every run gets its own Compose project (`fair-upgrade-…`), so
runs can overlap. The runner accepts no site URL, database or volume, and
refuses a remote Docker engine or a project that already exists. The site
publishes no port and has no route to the internet. A test-only must-use
plugin also suppresses mail and blocks HTTP requests, and each run checks
both before activating Fair Events. Payments can't leave the site either.

#### Scenarios

| Manifest (`tests/upgrade/scenarios/`) | Result                                                         |
| ------------------------------------- | -------------------------------------------------------------- |
| `smoke.json` (default)                | Passes                                                         |
| `smoke-missing-signup.json`           | Fails at **Baseline check**; the candidate is never installed  |
| `smoke-missing-add-on.json`           | Fails at **Upgrade check**: the upgrade is not recorded as complete |

The two variants show that the runner notices a problem. They must exit
nonzero; a pass is a bug.

To add a scenario, write a manifest and, when needed, a release descriptor
and a dataset. The runner doesn't change. Paths are relative to the manifest,
and unknown fields are refused.

| Manifest field    | Meaning                                                                            |
| ----------------- | ---------------------------------------------------------------------------------- |
| `name`            | Shown in the report                                                                |
| `startingRelease` | Release descriptor: `version`, `url` (https) and `sha256` of a Fair Events archive |
| `dataset`         | Directory with the scripts below                                                   |
| `observeOptions`  | Optional. WordPress options to read right after the candidate's first request      |
| `options`         | Optional. Passed to the scripts, so variants can share a dataset                   |

Pin WordPress.org archives. GitHub build prereleases are deleted after 30 days.

Each dataset script returns a function
`( array $context, callable $check ): ?array`. It runs in WordPress through
WP-CLI, with the plugin version of that moment loaded:

| Script                          | Purpose                                                               | Its result becomes     |
| ------------------------------- | --------------------------------------------------------------------- | ---------------------- |
| `seed.php`                      | Creates synthetic records on the starting release                     | `$context['seed']`     |
| `baseline.php`                  | Checks the seeded records and returns the snapshot to compare with    | `$context['baseline']` |
| `before-upgrade.php` (optional) | Changes the verified site just before the candidate is installed      | `$context['change']`   |
| `verify.php`                    | Compares the upgraded site with the snapshot                          | nothing                |

`$check( $label, $passed, $detail )` records an assertion. A failed one ends
the run after its step, and a baseline or verify step without any fails too.
Throw an exception when a record can't be created. `$context` also holds
`options` and, in `verify.php`, `observed`: the `observeOptions` values as
the first web request left them. Use those to judge whether the upgrade
finished, because running `verify.php` loads the plugin again and could
finish it. Knowledge of tables and expected outcomes belongs in the dataset.

#### Failures

The report names the stage, both versions and each failed assertion, then
shows the last WordPress and PHP log lines. The exit code is 1 for a failure,
2 for a refused input or environment, and 128 plus the signal number after an
interruption. Cleanup runs in every case, and leftovers fail the run. Only a
killed runner (`SIGKILL`) can leave containers behind: find them with
`docker compose ls --all --filter name=fair-upgrade` and remove one with
`docker compose -p <name> down --volumes`.

#### What the smoke scenario doesn't cover

It has one free signup and one schedule, from 2.7.0 only. It proves that the
runner works, not that an upgrade path is supported; see
[UPGRADE_VERIFICATION.md](./UPGRADE_VERIFICATION.md#upgrade-paths). Not
covered: payments and refunds (#2918), the previous stable release (#2920),
recurring events (#2921), interrupted upgrades (#2924) and companion plugins.
It checks which workshops can be chosen, but doesn't submit a new signup.

### PHP diagnostics sweep

The sweep records the PHP warnings, notices and deprecations that the API and
E2E suites raise on the tests site. Run it when PHP or WordPress is upgraded, or
when a plugin's minimum changes. It is opt-in. Ordinary runs keep the tests
site's defaults (`WP_DEBUG` off) and never load the probe (#2163).

**Locally**, add `--php-diagnostics` to an owned run of one spec file or one
test. It refuses `--reuse`, because it edits the tests site's `wp-config.php`
and only does that to an instance it starts and stops itself:

```bash
npm run test:api:local -- --php-diagnostics --workspace=fair-events -- GetTickets.api.spec.js
npm run test:e2e:local -- --php-diagnostics e2e/smoke.spec.js
```

**In CI**, open the Integration Tests workflow under Actions, choose
_Run workflow_, pick the suites, and tick _PHP diagnostics sweep_. Every shard runs its usual
files. Each shard's job summary shows the grouped results, and its
`php-diagnostics-<suite>-shard-N-of-T-attempt-M` artifact (`T`: the suite's shard count)
holds the raw logs and the report.

What a sweep does, after WordPress is ready and before any test:

1. Backs up `wp-config.php` and sets `WP_DEBUG` to true, `WP_DEBUG_DISPLAY`
   to false, and `WP_DEBUG_LOG` to a file in
   `wp-content/fair-php-diagnostics/`. HTTP requests log to `http.log` and
   WP-CLI commands to `cli.log`. It uses `wp config set` instead of the
   deprecated `env.tests.config` option of `.wp-env.json`.
2. Sends one request with a run-specific token. The test-only
   `e2e/mu-plugins/fair-e2e-php-diagnostics.php` probe raises a uniquely
   marked warning, and the sweep requires that warning in `http.log` and
   absent from the response. If it is missing, the log can't be read, or the
   warning is displayed, no tests run and the run fails as a logging failure.
3. After the tests, including failed or interrupted ones, it copies both logs
   out of the container, restores `wp-config.php`, and then stops the
   instance. If the restore fails, the run fails and prints the command that
   restores the file by hand. A diagnostics run that was killed before it
   could restore puts the original back on its next start.

Output lands in `php-diagnostics/` at the repository root (gitignored):
`http.log`, `cli.log`, `report.json` and `summary.md`. The summary is also
printed at the end of the run. Entries are grouped by runtime (HTTP or
WP-CLI), severity, message, file and line, with counts. Multiline traces stay
with their entry. Probe entries are excluded. Groups are listed by owner:

| Owner                | What it covers                                                             |
| -------------------- | -------------------------------------------------------------------------- |
| Repository plugins   | Code under a workspace's plugin directory, plus the bundled shared library |
| Test support         | `e2e/mu-plugins/` and the `db.php` drop-in                                 |
| Bundled third-party  | Other packages in a plugin's `vendor/` or `node_modules/`                  |
| WordPress core       | `wp-admin/`, `wp-includes/` and the root PHP files                         |
| Other plugins/themes | Anything else under `wp-content/`                                          |
| WP-CLI               | `phar://` paths from the WP-CLI phar                                       |

Application log messages (`error_log()` lines that WP_DEBUG-gated code writes,
such as a failed participant link) and unparsed lines are listed separately.
They aren't PHP diagnostics.

**Reading the result.** _Clean_ means the probe verified logging, the tests
passed, and the logs hold no PHP diagnostics and no unparsed lines.
_Logging failed_ means the log can't be trusted, so read nothing as clean.
Findings don't fail the run yet. Logging failures and test failures do. Fix
each entry from a repository plugin, or file it as its own ticket.

WP-CLI noise is in two places, and neither comes from our plugins. The WP-CLI
phar prints its own PHP 8.5 deprecations, for example `react/promise` case
statements or a `php-cli-tools` `Colors.php` "null as an array offset" notice,
straight to the job output. The ones raised before WordPress loads never reach
the logs. Any that WP-CLI raises later, and anything else that the commands
run by specs and the runner raise, land in `cli.log` and are labelled WP-CLI in
the summary. WP-CLI shows diagnostics on stderr, so fixtures that parse its
stdout are unaffected.

### Rebalancing shards

CI runs six isolated API shards and four isolated E2E shards. Which spec files
run in which shard comes from recorded durations rather than Playwright's file-count
split (#2224). `scripts/shard-assignment.mjs` is the single assignment path;
the lifecycle runner and both inventory checks use it.

**Assignment rules.**

- The unit is a whole spec file, so file-level hooks and `describe.serial`
  groups stay together. Splitting a large spec is out of scope.
- The suite is listed without WordPress (the root config for E2E, each
  workspace's own `test:api` script for API). Files are sorted by weight,
  longest first, and each goes to the currently lightest shard. Ties keep
  discovery order and go to the lowest-numbered shard, so the same inventory
  and timing data always give the same assignment.
- API files of all workspaces are balanced together, so one slow workspace
  doesn't load a single shard. Inside a shard, workspaces run in root
  `package.json` order and files in discovery order.
- Weights are the checked-in median seconds per file in
  `scripts/shard-timings/e2e.json` and `scripts/shard-timings/api.json`, keyed
  by path from the repository root. They are never fetched during a run.
- A new or renamed file without an entry weighs the median of the recorded
  files. Entries without a file are reported as stale and ignored. Both
  appear in the shard job log and the inventory job log.
- Each shard runs its files through Playwright's `--test-list`, which matches
  exact rootDir-relative paths and is AND-ed with the workspace script's own
  path argument and any forwarded `--grep` or file filter. Passing your own
  `--test-list` together with `--shard` is rejected.

**When to refresh.** Refresh after adding or removing slow specs, or when a
shard's test time drifts more than a few minutes from the others in the
`report` output. Pick at least three recent successful runs of `main` (or
`workflow_dispatch` runs) whose artifacts haven't expired (seven days):

```bash
gh run list --workflow=integration-tests.yml --branch=main --status=success --limit=5
node scripts/shard-timings.mjs refresh --suite=e2e --run=<id> --run=<id> --run=<id>
node scripts/shard-timings.mjs refresh --suite=api --run=<id> --run=<id> --run=<id>
node scripts/check-e2e-shards.mjs --total=4
node scripts/check-api-shards.mjs --total=6
```

`refresh` downloads each run's shard reports (latest attempt per shard) with
`gh`. A file's duration runs from its first test start to its last test end.
Only clean samples count, meaning every test ran once and passed or was
skipped; samples with retries, failures or tests that never ran are reported
per run and counted as `excluded`. Each shard job's runner speed is divided
out before the median is taken, and saved per run as `shardSpeeds`: GitHub's
runners differ by up to 60% for the same work, and a slow one slows every file
of its job alike (#2887). A file that was never clean keeps the
median of its excluded samples with `samples: 0`. The known flaky
`EventSignupHookBridge` spec is one of these. Review the timing diff and the
check output (estimated minutes per shard) in the PR that refreshes them.

Runner speed can only be told apart from slow files when the runs include at
least two different shard assignments. Runs of one commit all use the same
one, so a shard that happened to get slow runners looks like a shard of slow
files; `refresh` warns about it. Refresh from those runs, dispatch the branch
with the new assignment, then refresh again from both sets of runs.

**Measuring a change.** Dispatch the baseline and the candidate together and
in alternation, at least three of each per suite, so both see the same runner
image and caches. Then compare them:

```bash
gh workflow run integration-tests.yml --ref <baseline-branch> -f suites=e2e; gh workflow run integration-tests.yml --ref <candidate-branch> -f suites=e2e
node scripts/shard-timings.mjs report --suite=e2e --label=Before --run=<before id> … --reference-run=<after id> …
node scripts/shard-timings.mjs report --suite=e2e --label=After --run=<after id> … --reference-run=<before id> …
```

Judge the balance by the **speed-adjusted** gap and slowest shard. The raw gap
mostly shows which runners the shards got: with the speeds seen in #2887, even
four equal E2E shards would have a median raw gap of 5–6 minutes.
`--reference-run` adds the other side's runs to the speed estimate without
listing them. Both reports must cover the same set of runs to share a scale,
and without a second assignment the adjusted figures are left out.

`report` gives, per run and as medians with ranges, the workflow elapsed
time from first job start to last job end (queue delay excluded), each
shard's test time (Playwright's duration for E2E, the sum of the workspace
test phases for API), the fastest-to-slowest gap, runner minutes over all
jobs, and flaky and failed tests. In an Integration Tests run holding both
suites, the figures for one suite leave out the other suite's jobs but keep
the shared `Select suites` and `Prepare integration build` jobs. Keep failed
runs in the table and say why any run is excluded.

<a id="comparing-shard-counts"></a>**Comparing shard counts (#2890).** A shard
count changes the wait for a whole pull request and the load on the runner
pool, so compare paired draft PRs instead of dispatched runs:

1. On one benchmark commit, replace the count with a branch-name switch:
   `API_SHARDS: ${{ endsWith(github.head_ref, '-six') && 6 || 4 }}`. The edit
   to `integration-tests.yml` selects both suites.
2. Per pair, push that commit to two new branches (`…-1-four`, `…-1-six`) and
   open a draft PR to `main` from the first. Open the second only after all
   checks of the first finish, and alternate which count goes first. Start
   when no other runs are queued, and don't let `main` move within a pair.
3. Compare the pairs, then explain the shard balance:

   ```bash
   node scripts/pr-feedback.mjs --pr=<four> --pr=<four> --pr=<four>
   node scripts/pr-feedback.mjs --pr=<six> --pr=<six> --pr=<six>
   node scripts/shard-timings.mjs report --suite=api --label=Six --run=<id> … --reference-run=<four id> …
   ```

`pr-feedback.mjs` covers every workflow of the PR's head revision. Feedback
runs from the earliest workflow creation to the last job's end; `main` has no
required checks configured, so every check counts. Queue delay runs from a
job's creation, when the jobs it needs are done, to its start. A pair is valid
only if both rows show the same head and tested tree, `success`, and shards of
both suites. Keep excluded runs listed with the reason, and repeat a pair when
its queue difference could change the decision.

**Results (#2890): six API shards adopted.** Measured on 2026-12-29 to
2026-12-30 with four matched pairs of draft PRs, all on head `83d22c59b` and
`main` at `d0a0a5ad5`, with four E2E shards on both sides. Which count ran
first alternated. All eight runs passed on the first attempt, with no flaky tests
in the API suite. Medians (range), in minutes:

| Whole PR                 | 4 API shards        | 6 API shards        | Change |
| ------------------------ | ------------------- | ------------------- | ------ |
| Feedback time            | 34.2 (27.8–36.3)    | 25.6 (24.4–26.4)    | -25%   |
| Runner minutes, all jobs | 209.6 (181.2–223.8) | 206.6 (195.0–209.9) | -1%    |
| Queue delay, sum         | 3.7 (3.6–3.9)       | 3.8 (3.3–4.9)       |        |
| Slowest API shard, test  | 28.9 (23.4–30.7)    | 19.5 (19.2–19.6)    | -33%   |

The rule was to adopt six if median feedback fell by at least 15% and runner
minutes rose by at most 10%. Six was faster in every pair (by 12%, 18%, 30%
and 29%). The small drop in runner minutes is within the variation between
runs, not a saving. With six API shards, E2E finished last in two of the four
runs, so more API shards alone would gain little.

- Four: #3010 (run 52592650497), #3036 (52623872843), #3037 (52633468819),
  #3040 (52659934574).
- Six: #3011 (run 52603207000), #3035 (52613745457), #3038 (52642605566),
  #3039 (52651560320).
- Excluded: #3007 (four) passed, but its partner #3009 (six) conflicted with
  `main` and never ran, so they form no pair.

**Results (#2224).** Measured on 2026-11-09 with interleaved
`workflow_dispatch` runs of a baseline branch (`main` plus a manual trigger)
and the balanced branch: PHP 8.5, Playwright 1.65, `ubuntu-latest`, two CI
retries, warm caches. There were three runs per side for E2E and six for API.
All runs were dispatched together, so the elapsed times include waits for a
free runner. Compare the critical path instead: the inventory job plus the
slowest shard job plus the status job. Medians (range), in minutes:

| E2E (465 tests)           | Before           | Balanced         |
| ------------------------- | ---------------- | ---------------- |
| Slowest shard, test time  | 14.4 (13.4–16.3) | 11.5 (11.2–11.9) |
| Fastest shard, test time  | 4.4 (4.3–6.1)    | 10.6 (9.1–10.6)  |
| Fastest-to-slowest gap    | 10.1 (9.1–10.1)  | 1.3 (0.6–2.3)    |
| Critical path (jobs)      | 19.7 (18.6–21.3) | 16.6 (16.0–17.1) |
| Runner minutes, all jobs  | 56.8 (56.2–60.3) | 61.7 (60.2–63.1) |
| Flaky / failed tests, sum | 1 / 0            | 0 / 0            |

| API (1328 tests)          | Before           | Balanced         |
| ------------------------- | ---------------- | ---------------- |
| Slowest shard, test time  | 16.7 (13.6–18.9) | 14.9 (13.4–15.5) |
| Fastest shard, test time  | 9.7 (8.2–11.9)   | 11.4 (9.0–13.7)  |
| Fastest-to-slowest gap    | 7.3 (1.9–9.5)    | 3.0 (1.3–5.7)    |
| Critical path (jobs)      | 22.0 (19.2–26.2) | 21.2 (19.5–22.0) |
| Runner minutes, all jobs  | 69.7 (62.4–82.9) | 74.5 (61.0–77.9) |
| Flaky / failed tests, sum | 9 / 2            | 7 / 4            |

Balancing evens out the shards and shortens the slowest one, but each suite
used about 7–9% more runner minutes. Almost all of the extra time is test
time, spread over many mid-sized spec files with no link to their position in
a shard. It may come from leftover site state of other specs that now share a
shard, or from runner variance: the last API pair used fewer minutes balanced
than before. The trade-off was accepted on #2224. All runs are kept:

- Before, E2E: 42605626819, 42605643357, 42605659535. API: 42605635108,
  42605651488, 42605667217, 42610832048, 42610839519 (failed: the known
  `MetaDeliveryQueue` "overlapping workers" flake), 42615470886.
- Balanced, E2E: 42605631176, 42605647373, 42605663460. API: 42605639382,
  42605654889, 42605671284, 42610836026, 42610843986, 42615475918. The first
  three failed every attempt of `PaymentHistoryReconciliation`'s findings
  filter test, an order dependency that balancing exposed: another spec's
  canceled payment entered its exact-set check. The test now compares only its
  own payments. 42610836026 failed on the same `MetaDeliveryQueue` flake.

The assignment's estimate (sum of file spans) is below a shard's real test
time. It leaves out per-workspace start-up (API) and gaps between files, and
it adds the same amount to every shard, so it doesn't change the balance.

## Package script conventions

Workspaces expose only the scripts supported by their tests:

- Define `test:js` when the workspace has a JavaScript suite.
- Define `test:php` and chain it from `test` only when a PHP suite exists.
- Define `test:api` only when API specs exist.
- Define `test:e2e` only when workspace E2E specs exist.
- Keep `test:api` and `test:e2e` out of plain `npm test`; both require live
  WordPress and remain opt-in.

The root lifecycle validates workspace names against the root `package.json`,
which is the authoritative workspace list.

## Specialized workflows

### Local Mollie checkout

A local site cannot receive Mollie webhooks, so Mollie refuses its checkouts.
To reach Mollie's sandbox checkout from the settings test payment and the
ticket form on your machine, install the opt-in development helper described
in [docs/local-mollie-checkout.md](./docs/local-mollie-checkout.md). It forces
test mode, omits the webhook URL, and never ships in a plugin ZIP.

### Resetting the demo site

`npm run demo:reset -- --acknowledge-reset` recreates the regular Docker
Compose site (`compose.yml`, port 8080) as a clean demo installation:

| Setting           | Value                                                          |
| ----------------- | -------------------------------------------------------------- |
| Site title        | Fair Events Plugins: Demo                                      |
| Administrator     | `admin` / `password`                                           |
| Site & admin mail | marcin.wosinek@gmail.com                                       |
| Languages         | English (US, active) and Spanish (`es_ES` core and themes)     |
| Plugins           | All mounted project plugins available; only Fair Events active |
| Content           | None: sample post, page, privacy page and comment removed      |
| Permalinks        | `/%postname%/`                                                 |

**It is destructive.** It removes this checkout's Compose containers and its
two data volumes, `<project>_wordpress` and `<project>_db` (the project is the
checkout's directory name, e.g. `fair-event-plugins`), so all posts, users,
uploads, installed themes/plugins/languages, options and `wp-config.php` go.
Repository files, images, other Compose projects, wp-env instances and every
other volume are kept; it never prunes. Without `--acknowledge-reset` it
exits with status 2 and changes nothing.

Prerequisites:

- Docker with Compose v2, on a local engine (a remote `DOCKER_HOST` or
  Docker context is refused).
- `npm install`, `npm run build -w fair-events` and `npm run composer:install`,
  so Fair Events can be activated. Build any other plugin you will activate.
- Ports 8080, 8081 and 3306 free. Another checkout's running Compose stack is
  reported by name; stop it there with `docker compose stop` first.
- Network access to `api.wordpress.org` and `downloads.wordpress.org` for the
  Spanish language packs.

Before deleting anything the script checks those prerequisites, that
`compose.yml` mounts the two named volumes, not bind mounts or external
volumes, and that both volumes carry this project's Compose labels. It then
starts the stack, waits (bounded) for the database, the WordPress files and
HTTP, installs, and verifies the settings above, the admin login over HTTP
and that the mounted plugins are discoverable. Any failure names the stage
and exits non-zero; status 2 means nothing was changed, status 1 means the
site is incomplete. Fix the cause and run the command again: every run
starts from empty volumes.

The site gets `scripts/demo/fair-demo-safety.php` as an MU plugin. It
suppresses all outgoing email, refuses outgoing HTTP requests except
WordPress.org and the site itself (so no payment provider or messaging
service is reached), and pauses cron until the reset has verified the
baseline. The credentials are public and for local use only.

Screenshot fixtures stay with their workflows: run the WordPress.org
screenshots below against the reset site. The Manage Event screenshots use
their own isolated wp-env instance and need no reset.

### WordPress.org screenshots

`fair-events/e2e/wordpress-org.spec.js` generates the plugin-directory images
at a consistent 1200×900 viewport. Fair Timetable and Fair Calendar Button
have their own `e2e/wordpress-org.spec.js`. Each is registered as the exact
target of its workspace's `screenshots` scripts, which exempts it from the
[Spec placement check](#spec-placement-check). Review a new registration as an
artifact generator: it captures images and asserts only what framing needs.
A `wordpress-org.spec.js` filename or a `page.screenshot()` call alone earns
no exemption, and a directory target is rejected. These scripts remain separate from the
behavioral E2E lifecycle because they use locale assets and the regular
development stack. Start from a clean site with
`npm run demo:reset -- --acknowledge-reset` ([Resetting the demo site](#resetting-the-demo-site)),
which also installs the Spanish core and theme language packs.

The spec accepts `SCREENSHOT_LOCALE` (`''` for English). Run both locale scripts
in the same session so their output does not drift:

```bash
npm run screenshots -w fair-events
npm run screenshots:es -w fair-events
```

Before a localized capture, install the relevant core and theme language packs
(already done on a reset site) and generate current translation/build
artifacts:

```bash
docker compose run wpcli wp language core install es_ES
docker compose run wpcli wp language theme install --all es_ES
npm run translation:untranslated -- --plugin=fair-events --locale=es_ES
npm run makemo -w fair-events
npm run build -w fair-events
```

English images are written as `assets/screenshot-N.png`; Spanish images use
`assets/screenshot-N-es.png`, the partial-locale fallback described in
[DEPLOYMENT.md](./DEPLOYMENT.md).

### Manage Event screenshots

`npm run screenshots:manage-event` captures every Manage Event tab of a
synthetic demo event on the isolated test site (`-- --reuse` for a running
instance). The demo data, safety checks, conditional-tab prerequisites,
output layout (`e2e/screenshots/output/manage-event/latest/`) and how to add
coverage for a new tab are documented in
[docs/manage-event-screenshots.md](./docs/manage-event-screenshots.md).

### Ad-hoc page screenshots

Use the headless Playwright helper for a one-off admin or public screenshot:

```bash
# npm run screenshot -- <path> <dimensions> <filename>
npm run screenshot -- "/wp-admin/admin.php?page=fair-finance-budgets" mobile budgets-mobile.png
```

Dimensions may be `desktop`, `tablet`, `mobile`, or `WIDTHxHEIGHT`. Options
include `--viewport`, `--wait <ms>`, `--wait-for <selector>`, `--no-login`,
`--upload <imgbb|github>`, `--issue <number>`, `--pr <number>`,
`--branch <name>`, and `--expiry <seconds>`. The file is written relative to
the current directory.

The helper defaults to the regular Docker development site at `:8080`. Set
`WP_SCREENSHOT_BASE_URL`, `WP_SCREENSHOT_USER`, and
`WP_SCREENSHOT_PASSWORD` in the gitignored `.env` when that site uses custom
login details. `WP_BASE_URL` and `WP_ADMIN_*` remain legacy fallbacks, but the
dedicated names avoid accidentally sharing browser-login credentials with API
tests that use a different environment and authentication model.

For PR embedding, add `--upload github`. It shells out to the
already-authenticated `gh` CLI (no new API key) and uploads the PNG as a
GitHub attachment after writing the local file:

- With no open PR for the checked-out branch, `--issue <n>` attaches it to a
  ticket comment marked with the branch and filename. A later upload of the
  same filename from the same branch supersedes that comment only.
- Once the branch has an open PR (or with `--pr <n>`), it attaches it to the
  PR and updates the description's `![<filename>](...)` reference.

`npm run screenshot:attach -- --pr <n> <file>...` attaches already-captured
PNGs to a PR in one go (fetching any missing before image from its issue
comment), and `npm run screenshot:verify -- --pr <n> [<filename>...]` checks
that every image the description references resolves. Both, and the upload
itself, exit non-zero on failure and never remove the local PNG. Attachment
logic lives in `scripts/pr-assets.mjs`, tested with a fake `gh` in
`scripts/__tests__/screenshot-attachments.test.mjs`. See
[COMMIT_GUIDE.md](./COMMIT_GUIDE.md) for the full responsive-UI PR workflow,
including replacement and failure recovery.

`--upload imgbb` (needs `IMGBB_API_KEY` in the gitignored repository `.env`)
remains available as an alternative public host; uploads expire after 30 days
by default, and imgbb accepts 60–15552000 seconds, while `0` disables expiry.

> **Public exposure, synthetic data only.** This repository is public, so
> both GitHub attachments and imgbb links are visible to anyone with the
> link, and GitHub caches them. Never upload participant names, email
> addresses, finance data, or other real data — capture from a local
> dev/demo instance only.

### Plugin Check reporting

`e2e/plugin-check.spec.js` installs the official Plugin Check plugin on the
wp-env tests instance and reports complete-scan error and warning counts for
each Fair Event plugin.

- Start the instance with `npm run test:e2e:setup` first.
- The first run needs network access to fetch Plugin Check.
- The suite reports findings but fails only when Plugin Check cannot run or
  its output cannot be parsed.
- Full scans are slow. Dependencies are excluded by Plugin Check defaults;
  `build/` is included because it ships.

### Manual WordPress integration checks

Use a temporary WP-CLI `eval-file` check when behavior requires a bootstrapped
WordPress instance but does not justify a permanent test—for example rendered
block output, hook side effects, or repository calls against real tables.

`compose.yml` mounts plugin directories, not loose files at the repository
root. Create a `.tmp-*.php` script, copy it into a mounted plugin with absolute
paths, execute it, then delete both copies:

```bash
cp /absolute/path/fair-event-plugins/.tmp-check.php \
   /absolute/path/fair-event-plugins/fair-audience/.tmp-check.php

docker compose --profile cli run --rm wpcli \
  wp eval-file wp-content/plugins/fair-audience/.tmp-check.php

rm -f /absolute/path/fair-event-plugins/fair-audience/.tmp-check.php \
      /absolute/path/fair-event-plugins/.tmp-check.php
```

Use absolute paths rather than `cd … && cp/rm`. The script must report a clear
result and remove any rows, posts, or users it creates. Promote a repeatedly
needed check to a permanent API or E2E test.
