# Verifying upgrades on existing sites

How to upgrade a live site across a release that changes stored signup,
schedule or payment data, and prove that nothing was lost. For the deployment
commands see [DEPLOYMENT.md](./DEPLOYMENT.md); for one-time notes of past
releases see [DEPLOYMENT_HISTORY.md](./DEPLOYMENT_HISTORY.md).

Use this for a release that raises a stored data version, moves or removes
data, or changes which plugin writes signups or payments. Other releases
follow the normal deployment.

**This file is public.** Never add a site name, URL, attendee, payment or
total from a real site here, in an issue, in a test fixture or in a CI
artifact. The private record holds those (see [Private record](#private-record)).

## Upgrade paths

### Release skipping policy

> **Skipping releases: supported** (since 2026-12-30)

A site may update from an older release straight to the current one. The only
required stop is `build-2.2.0`, for a site whose payment history was never
migrated (path C).

This line is the only place that decides it; the rest of this guide refers
here. **To end support for skipping,** change it to **not supported** with the
date. From then on a site that is behind installs every release in between, in
order, with the full procedure for each, and path E is no longer available as
a direct update. Nothing in the plugins enforces the policy.

The policy is a working assumption of the maintainer, not a rehearsal result.
The before and after checks are required on every update, and a difference
pauses the rollout as usual.

### Paths

Sites are grouped by the versions they start from and the data they hold:

- **Supported:** update directly to the target release.
- **By policy:** direct while the policy above supports skipping, otherwise one
  release at a time.
- **Staged:** supported only through the named intermediate release.
- **Not supported:** don't upgrade a live site along it.

| Path | Starting state | Route | Decision | Automated coverage |
| ---- | -------------- | ----- | -------- | ------------------ |
| A | Previous stable release, with signups and tickets | Next release | Supported | [#2920](https://github.com/marcin-wosinek/fair-event-plugins/issues/2920) |
| B | Paid, partially paid, refunded or pending purchases, payment history migration finished | Direct | Supported. An earlier rehearsal covers part of it, see below | [#2918](https://github.com/marcin-wosinek/fair-event-plugins/issues/2918) |
| C | Payment history that was never migrated | Through `build-2.2.0`, then by policy | Staged. Skipping `build-2.2.0` is refused by design | [#2918](https://github.com/marcin-wosinek/fair-event-plugins/issues/2918) |
| D | Recurring events with a rescheduled date across a daylight saving change | Direct | Supported | [#2921](https://github.com/marcin-wosinek/fair-event-plugins/issues/2921) |
| E | More than one release behind, including Fair Events before 2.8.0 with schedules or workshops marked Not bookable | Direct | By policy | [#2920](https://github.com/marcin-wosinek/fair-event-plugins/issues/2920), on top of the 2.7.0 smoke scenario of [#2917](https://github.com/marcin-wosinek/fair-event-plugins/issues/2917) |
| F | Fair Events and Fair Audience updated one after the other, in either order | Events first, same target release | Supported. Audience first is a compatibility check, not a route | [#3054](https://github.com/marcin-wosinek/fair-event-plugins/issues/3054) |
| G | An upgrade that stopped halfway | Retry, else restore | Recovery only, see [Pause, recover, restore](#pause-recover-restore) | [#2924](https://github.com/marcin-wosinek/fair-event-plugins/issues/2924) |

A site can match several rows; all of them must allow the upgrade.

**Path B, what is already known.** The [#2742 rehearsal](./DEPLOYMENT_HISTORY.md#upgrade-notes-ticket-payments-without-the-connector-2742)
updated Fair Events 2.7.0, Connector 2.9.1 and Fair Audience 2.3.1 to the
`build-2.7.0-45-ga6583162` candidates. Paid tickets, a refund and an open
checkout survived both Events/Connector orders. It used payment test doubles,
and didn't cover partial payments, partial refunds or later releases.

### Site inventory

**Not recorded yet.** The maintainer fills this in from the private record.
Until then the paths above come from the release history, not from known
sites. List each distinct combination once, without a count or anything else
that points to a site. Write "unknown" for a fact nobody could check.

| Events | Audience | Connector | Other extensions | Relevant data | Paths | Target build |
| ------ | -------- | --------- | ---------------- | ------------- | ----- | ------------ |
| _pending_ | | | | | | |

When a combination matches no path, add the path here and extend a coverage
ticket, file a new one, or write down why automation isn't needed.

### What changes between releases

| Leaving Fair Events | What the upgrade does | Consequence for the checks |
| ------------------- | --------------------- | -------------------------- |
| 1.x (stored data before 3.47.0) | Moves event times to separate date and time columns | Compare local dates and times by hand; the old columns have other names |
| 2.2.0 or older | Needs a finished payment history migration, or proof that there is no history | Path C. `build-2.2.0` itself is the intermediate release |
| 2.5.0 or older | Creates the ticket refunds table | Earlier refunds exist only at the payment provider |
| 2.7.0 or older | Copies workshop names into the schedule, closes bookings for workshops marked Not bookable, then drops the room, description and bookable columns | Path E. Older versions can't read the result, so going back means restoring the backup |

Take the stored data version from the site, not from the plugin version: an
incomplete upgrade leaves it behind.

### Update order

Update **Fair Payments Connector, then Fair Events, then Fair Audience**,
leaving out what the site doesn't have. Update other Fair plugins last.

If Audience (2.1.0 or newer) is updated first, the result depends on the active Fair Events:

- **2.2.0 or older:** Audience pauses with a notice that it needs a newer
  Fair Events, and changes nothing. Updating Fair Events lifts it, provided
  Fair Events itself may start.
- **2.3.0 or newer:** Audience follows Fair Events' own decision and starts.
- **Inactive:** Audience starts, but refuses purchases.

### Staged route through `build-2.2.0`

Path C applies when **Payment history** in `build-2.2.0` shows an unfinished
migration, or when a newer Fair Events refuses to start and says history was
found or couldn't be read. Follow
[the supported upgrade path](./DEPLOYMENT_HISTORY.md#upgrade-notes-supported-upgrade-path-after-the-payment-history-migration-2255),
finish the migration on `build-2.2.0`, then update.

Keep a private copy of its three archives and check them against the
checksums in those notes. GitHub build releases are temporary: the daily
cleanup deletes prereleases older than 30 days among those it lists, so the
download may disappear.

## Roles

| Role | Who | Responsibility |
| ---- | --- | -------------- |
| Supervisor | The maintainer | Runs the checks, keeps the private record, decides to continue, pause or restore |
| Restore operator | Named per site before the upgrade | Has proven access to restore both the database and the plugin files |

They can be the same person. WordPress admin access alone doesn't make
someone a restore operator.

## Before the release

1. **Rehearse the path** on a disposable site with synthetic data, using the
   real archives of the starting and target releases. Run every check below before and after.
   Block outgoing email and payment requests there. The policy above doesn't
   wait for this, but without a rehearsal the first live site is the test:
   record that in the private record.
2. **Stop automatic deployment.** Publishing a clean `build-X.Y.Z` release
   deploys at once, in parallel, to every GitHub environment with
   `AUTO_DEPLOY_ON_RELEASE=true`. Check the variable in **every** environment
   and unset it where the release needs supervision, before merging the
   release PR.
3. **Turn off plugin auto-updates** in WordPress (Plugins → Automatic
   Updates) on sites that also receive the plugins from WordPress.org.
4. **Choose the first site per path.** Upgrade one site, finish its checks,
   then continue with the next one on that path.

## On the site

### 1. Prepare

1. Confirm the site matches an available path. If it skips releases, check the
   [release skipping policy](#release-skipping-policy) first.
2. Confirm the restore operator is available for the whole window.
3. Pick a quiet time. List open checkouts and undecided refunds; wait for
   them where possible.
4. **Prevent writes.** Use a maintenance page of the host that also stops
   requests to WordPress, and pause server-triggered WP-Cron. WordPress's own
   maintenance file isn't enough: it stops counting after ten minutes. If
   writes can't be stopped, note the start time and
   [reconcile them](#reconciling-writes).
5. Back up the database **and** the plugin directories, together. Confirm
   that the backup can be restored, by restoring it to a separate copy.
6. Capture the baseline.

Stored data upgrades run on the **first request** after the new files land,
not only on activation. Writes must be stopped and the baseline saved before
deploying.

### 2. Deploy

One run of the deploy workflow copies all configured plugins and then
reactivates them. With `PLUGINS_TO_DEPLOY=all` it copies Fair Events before
the Connector. To check after each step, set `PLUGINS_TO_DEPLOY` to a single
plugin, dispatch the workflow for that site only, and repeat in the
[update order](#update-order). Restore the variable afterwards.

After each step:

1. Compare the version on the Plugins screen with the intended build. A green
   workflow run isn't proof: a failed reactivation only prints a warning.
2. Load an admin page and look for a Fair Events or Fair Audience notice.
3. Read the stored versions again ([V1](#v1-versions-and-upgrade-state)).

### 3. Compare

Repeat every check, compare with the baseline, reopen the site, and repeat
V1–V5 once more after a second request to confirm that nothing keeps changing.
Then make one test signup if the site allows it, and remove it.

## Live checks

All of these only read. Run them the same way before and after. When #2919
ships its diagnostic command, run it first; it doesn't replace the per-record
comparison.

**With database access**, save this as `checks.sh` outside the web root, set
the table prefix, and run it from the WordPress directory as
`sh checks.sh /private/path/before`, later with `/private/path/after`. Then
run `diff -r before after`. `wp db query` doesn't load plugins, and
`--skip-plugins` keeps the option reads from starting an upgrade.

```sh
#!/bin/sh
P=wp_ # The site's table prefix: wp db prefix --skip-plugins --skip-themes
OUT=$1
mkdir -p "$OUT" && chmod 700 "$OUT" || exit 1

q() {
	if wp db query "$2" --skip-plugins --skip-themes >"$OUT/$1.tsv" 2>"$OUT/$1.err"; then
		rm -f "$OUT/$1.err"
	else
		echo "UNVERIFIED: $1 (see $1.err)"
	fi
}

# V1
wp plugin list --fields=name,status,version --skip-plugins --skip-themes >"$OUT/plugins.txt"
for o in fair_events_db_version fair_audience_db_version \
	fair_payment_db_version fair_payment_shared_schema_version \
	fair_events_payment_history_completion \
	fair_events_program_migration_unresolved timezone_string gmt_offset; do
	printf '%s: ' "$o"
	wp option get "$o" --format=json --skip-plugins --skip-themes 2>/dev/null || echo '(not set)'
done >"$OUT/options.txt"

# V2
q signups "SELECT id, event_date_id, ticket_type_id, participant_id, quantity, status, amount, transaction_id FROM ${P}fair_events_signups ORDER BY id"
q tickets "SELECT id, signup_id, unit_position, event_date_id, ticket_type_id, status, holder_participant_id FROM ${P}fair_events_tickets ORDER BY id"
q activities "SELECT id, ticket_id, ticket_option_id, status FROM ${P}fair_events_ticket_activities ORDER BY id"

# V3
q dates "SELECT id, event_id, master_id, occurrence_type, start_date, start_time, end_date, end_time, status FROM ${P}fair_event_dates ORDER BY id"

# V4
q transactions "SELECT id, amount, currency, status, testmode FROM ${P}fair_payment_transactions ORDER BY id"
q links "SELECT id, signup_id, transaction_id, role, allocated_amount, currency FROM ${P}fair_events_signup_payment_links ORDER BY id"
q refunds "SELECT id, signup_id, ticket_id, activity_id, transaction_id, amount, currency, status FROM ${P}fair_events_ticket_refunds ORDER BY id"
q totals "SELECT currency, testmode, SUM(paid) AS paid, SUM(refunded) AS refunded, SUM(paid) - SUM(refunded) AS net FROM (SELECT currency, testmode, amount AS paid, 0 AS refunded FROM ${P}fair_payment_transactions WHERE status = 'paid' UNION ALL SELECT r.currency, t.testmode, 0, r.amount FROM ${P}fair_events_ticket_refunds r LEFT JOIN ${P}fair_payment_transactions t ON t.id = r.transaction_id WHERE r.status = 'refunded') m GROUP BY currency, testmode ORDER BY currency, testmode"

# V5
q schedule "SELECT s.id, s.event_date_id, s.ticket_option_id, s.start_datetime, s.end_datetime, s.sort_order, COALESCE(NULLIF(TRIM(s.title), ''), o.name) AS shown_title FROM ${P}fair_events_schedule_items s LEFT JOIN ${P}fair_events_ticket_options o ON o.id = s.ticket_option_id ORDER BY s.id"
```

The files hold record IDs and amounts of a real site. Keep them in the
private record only.

**Without database access**, use the admin screens named in each check for a
representative sample: the next event, one past event, one series, one
workshop event, and one purchase in each payment state. Record the check as
sampled, not as passed.

### V1. Versions and upgrade state

- **Screens:** Plugins; Fair Events → Payment history → Upgrade readiness.
- **Expect:** the intended versions are active, and the stored data versions
  equal those of a rehearsal or a fresh install of the same build.
  Payment history says **Safe to upgrade**. `fair_events_program_migration_unresolved` isn't set.
- **A lower Fair Events data version** means the upgrade is incomplete. A
  stop at 3.64.0 with unresolved entries lists workshops whose name can't be
  determined. Give each a title (an event → Schedule, with Fair Events
  Experimental); the next request finishes the upgrade.

### V2. Signups and tickets

- **Screens:** Fair Events → All Events → an event → List.
- **Expect:** `signups.tsv`, `tickets.tsv` and `activities.tsv` are identical.
  Equal totals aren't enough: a registration on the wrong date keeps the
  count.
- **Allowed difference:** an unpaid hold that expired, if its expiry time has
  passed.

### V3. Event dates

- **Screens:** Fair Events → Calendar, then the public event page.
- **Expect:** `dates.tsv` is identical and the site timezone is unchanged. For
  a series that crosses a daylight saving change, both pages show the same
  local start time for a changed and an unchanged date, with the right number
  of places left on each.
- **From 1.x:** the query fails before the upgrade because the columns are
  new. Note the local times of a sample from the Calendar instead.

### V4. Payments and refunds

- **Screens:** an event → Statistics; Fair Payments Connector → Transactions;
  the payment provider's dashboard.
- **Expect:** each transaction, link and refund is identical, and `totals.tsv`
  shows the same paid, refunded and net amounts per currency. `testmode` 1 is
  test money; never add it to live money. `NULL` marks refunds whose
  transaction was deleted.
- **Compare links before totals.** Totals still match when a refund points to
  the wrong purchase; `links.tsv` and `refunds.tsv` don't.
- **Unverifiable here:** refunds made in the provider's dashboard, and refunds
  from before the refunds table existed. `net` ignores both. Compare them with
  the provider or record them as unverified.
- **Before 2.2.0** there is no links table and the check reports
  `UNVERIFIED`. The staged route creates it; take a new baseline on
  `build-2.2.0` after the migration is verified.

### V5. Schedules and booking restrictions

- **Screens:** an event → Schedule (needs Fair Events Experimental), then the
  public signup form.
- **Expect:** `schedule.tsv` is identical: same times, order and shown names.
- **Not bookable workshops.** Before leaving 2.7.0 or older, list them:

  ```sql
  SELECT ticket_option_id FROM wp_fair_events_schedule_items
  WHERE ticket_option_id IS NOT NULL AND bookable = 0 ORDER BY ticket_option_id;
  ```

  Afterwards the column is gone, and each of those IDs must appear in:

  ```sql
  SELECT id FROM wp_fair_events_ticket_options WHERE booking_closed = 1 ORDER BY id;
  ```

  Check on the public form that one closed workshop can't be booked and one
  open workshop can.

### Unavailable checks

A missing table, screen or permission makes a check **unverified**, never
passed. Record why. The upgrade may go on only when the supervisor decides
that the check isn't required for the site's path and writes down the reason.

## Pause, recover, restore

**Pause** all further deployments, on this path and any other that shares the
changed data, when:

- a comparison shows a difference nobody can explain,
- a plugin refuses to start or shows an upgrade notice,
- the stored data version stays behind after a second request,
- a required check is unverified.

Keep writes stopped while deciding.

**Recover forward first.** A plugin that refuses to start wrote nothing:
follow its notice, or reinstall the previous archives. An incomplete upgrade
is designed to resume on the next request once its cause is fixed. Rehearse
any other repair on a copy first.

**Restore** when records are wrong or missing, or the site can't serve
visitors, and no fix was verified on a copy. The restore operator:

1. keeps writes stopped and saves a copy of the current database,
2. [collects the writes](#reconciling-writes) made since the backup,
3. restores the database and the plugin files **from the same backup**; one
   without the other isn't a supported state,
4. repeats V1–V5 against the baseline,
5. re-enters or refunds the collected writes, then reopens the site.

### Reconciling writes

A backup restore loses every signup and payment made after it. Before
restoring, or when writes couldn't be stopped, list the rows with a higher ID
than the last one in the baseline, and the rows whose status changed. Compare
payments and refunds with the provider's dashboard from the start of the
window: the provider may have completed a payment that the site never
recorded. Each one is re-entered, refunded or explained in the private record.

## Private record

Keep one record per site and upgrade, outside this repository, readable only
by the supervisor and the restore operator:

- site, inventory date, installed and active versions, stored data versions,
- recurring events, workshop restrictions, ticket sales, refunds, older
  payment history; "unknown" where nobody checked,
- who can back up and who can restore the database and the plugin files, and
  when a restore was last proven,
- path, target build, start and end time of the window,
- each check: passed, sampled, failed or unverified, with the before and after
  files,
- differences and their explanation, pauses, restores, open items and owner.

Delete the before and after files once the upgrade is accepted and the backup
they belong to expires.

After an upgrade, update the public tables above with the decision for the
path, the starting versions and the target build only.
