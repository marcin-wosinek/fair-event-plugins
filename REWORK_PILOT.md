# Ticket rework pilot

A four-week pilot measuring where the write-ticket → plan-ticket → make-pr
workflow creates extra work. This guide covers launching it, the weekly
report and the final review. The tooling belongs to
[#2932](https://github.com/marcin-wosinek/fair-event-plugins/issues/2932);
the reports and the review are posted on
[#2959](https://github.com/marcin-wosinek/fair-event-plugins/issues/2959).

## What gets recorded

| Record                  | Where                             | Format                                                                                |
| ----------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| Correction and reason   | Corrective plan comment, label    | [TICKETS.md § Correction records](./TICKETS.md#correction-records)                    |
| Human intervention      | Ticket comment                    | [TICKETS.md § Intervention records](./TICKETS.md#intervention-records)                |
| Intervention coverage   | Ticket comment at closure         | [TICKETS.md § Intervention records](./TICKETS.md#intervention-records)                |
| Ticket and corrected PR | `Primary ticket:` and `Corrects:` | [COMMIT_GUIDE.md](./COMMIT_GUIDE.md#linking-tickets-and-corrections)                  |

The report ignores records in comments by anyone who is not an owner, member
or collaborator of the repository.

## Launch

A maintainer launches the pilot once this workflow is on `main`:

1. Create the six reason labels. `gh label list` shows which exist already:

    ```bash
    for reason in missed-requirement incorrect-assumption regression \
        integration-gap visual-issue test-infrastructure; do
        gh label create "$reason" --color D4C5F9 \
            --description "Correction reason (REWORK_PILOT.md)"
    done
    ```

2. Choose the start: the first full Monday after the rollout. The reports are
   due on the next four Mondays, and the review on the day of the fourth.
3. Record the dates in the description of #2959. The report reads the first
   line, so keep its exact form:

    ```markdown
    - Pilot start: YYYY-MM-DD
    - Report dates: YYYY-MM-DD, YYYY-MM-DD, YYYY-MM-DD, YYYY-MM-DD
    - Review date: YYYY-MM-DD
    ```

## Weekly report

On each report Monday, generate the report for the week that just ended:

```bash
npm run report:rework -- --week YYYY-MM-DD > report.md
```

`--week` is the Monday the reporting week starts on. A week runs from that
Monday 00:00 UTC to the next Monday, exclusive. The command uses the
authenticated `gh` CLI, only reads from GitHub, takes under a minute and
prints Markdown. It prints numbers, file and job names and public links, never
titles or comment text.

Before posting it as a comment on #2959:

1. Read **Data gaps**, and run the command again if a record could not be read.
2. Go through the items listed for review: reopens without a plan, unresolved
   corrections, follow-up mentions and PRs naming several tickets.
3. In the interventions table, ask for the missing confirmations and records,
   then regenerate. Say in the comment which gaps remain.

## How each section counts

- **Corrections** belong to the week their plan was posted, once per round ID.
  Follow-up plans without a record are recognised by an opening paragraph that
  mentions a follow-up to testing, and count as unclassified. A reopen is
  matched by any corrective plan between the close before it and the close
  after it.
- **Fixes within seven days** look at implementation PRs merged in the week
  _before_ the reporting week, so that each has a full 168-hour window. These
  are PRs into `main` that change a source file, without bot and release PRs.
  A fix counts when it has a `Corrects:` line or links a corrective plan that
  identifies the original PR. The rate is withheld until the week has ended.
- **First-attempt CI** covers PRs opened in the week. It takes the first
  attempt of the `pull_request` runs of `continuous-integration.yml` and
  `integration-tests.yml` on the revision the PR was opened with. Integration
  Tests calls the API and E2E suites, whose failed jobs are named. For older
  revisions, `api-tests.yml` and `e2e.yml` count when they ran on their own.
  Reruns, later revisions, pushes and manual runs do not count. A revision the
  report cannot identify makes the PR unknown, not passed.
- **Shared source files** compares each ticket with the next one in merge
  order, starting from the last ticket of the prior week. Adjacent PRs of one
  ticket form one group. Generated files, screenshots, changelogs, lockfiles
  and translation catalogs are excluded, and so are bot and release PRs.
- **Human interventions** covers tickets closed in the week, and counts the
  records since the ticket was last reopened. The average uses only tickets
  with confirmed coverage.

Undefined rates are shown as `N/A`. Weeks before the pilot start have no
manual records, which appear as gaps, not as zero.

## Four-week review

On the fourth report Monday, after posting that week's report, post the review
on #2959:

1. **Coverage first.** List the weeks with missing confirmations, unknown CI
   results or unresolved fixes. Don't compare a weekly rate where they are
   common enough to change it. If a reporting defect was fixed during the
   pilot, regenerate the earlier weeks.
2. **Compare the four weeks** for each section, with counts beside rates. Four
   weeks are a small sample, so call any trend indicative.
3. **Review the ticket pairs** of the most shared files. Set aside planned
   sequences of work and keep the pairs where a later ticket redid an earlier
   one.
4. **Select one improvement** for a recurring problem, with links to its
   evidence, and file a ticket for it. If the evidence supports none, say why.
5. **Decide** whether to continue, change or stop the weekly report, and
   record the decision.

Correct reporting defects under #2932. Workflow improvements get their own
tickets.
