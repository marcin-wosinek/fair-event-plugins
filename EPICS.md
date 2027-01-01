# Multi-sprint epics

Use an open GitHub issue with the `epic` label in
[Project 5](https://github.com/users/marcin-wosinek/projects/5) to preserve
product decisions across sprints. Find parents with `is:open label:epic`.
Leave Iteration empty. Exclude parents from automatic scheduling and
implementation queues. Only ordinary child tickets enter the sprint workflow.

## Commands

- `/write-epic Ticket discounts and friend invitations` drafts the parent.
- `/refine-epic #3500 review` reports gaps and recommends the next slice.
- `/refine-epic #3500 next Focus on coupons, about two days` drafts tickets
  for the next sprint. Run again as capacity and priorities change.

## Parent body

Keep the durable product brief in the issue body. Use the discussion for
context and record approved changes in the brief when refining.

- **Goal and motivation** — who benefits, why now, and observable success.
- **Decisions** — agreed product behaviour and reasons. Keep proposals separate.
- **Scope** — stable identifiers and outcomes, with the remaining work explicit.
- **Delivery order** — dependencies, risks, rough effort range and assumptions.
- **Open questions** — real choices, recommendations and alternatives.
- **Out of scope** — exclusions and explicitly dropped outcomes with reasons.

Example scope table (illustrative issue numbers):

| ID | Outcome | Refinement | Child tickets | Remaining scope |
| --- | --- | --- | --- | --- |
| A | Manage coupons in Pricing | Partial | #3501 | Usage limits |
| B | Preserve original and discounted ticket prices | Refined | #3502 | None |
| C | Track who invited each buyer | Unrefined | — | Entire outcome |

Refined means the linked tickets cover the outcome. Use native GitHub
sub-issues for delivery status. All existing children can be complete while
scope remains unrefined. A cancelled child leaves a gap unless replaced or
explicitly dropped. Check acceptance evidence, including pending testing,
before recommending closure. Close only on explicit instruction once every
outcome is verified or explicitly dropped.

## GitHub operations

Use the repository resolved by `gh repo view --json nameWithOwner`. Check
labels before creation. If `epic` is missing, include its creation in the
approval request. Apply it when creating the parent so automation can filter
on it immediately. Follow the item lookup and verification guidance in
[TICKETS.md](TICKETS.md), skipping sprint assignment for parents. If automation
assigns an iteration to a newly created parent, clear only that item's
Iteration value and verify. Report recurring automation conflicts. Never
change project field definitions, workflows or iteration configuration.

List all native children, including closed ones, and attach existing issues
by numeric database ID (different from the issue number):

```sh
gh api --paginate "repos/$repo/issues/$parent/sub_issues"
child_id=$(gh api "repos/$repo/issues/$child" --jq .id)
gh api --method POST "repos/$repo/issues/$parent/sub_issues" -F sub_issue_id="$child_id"
```

Check the child's existing parent first. Skip an existing correct link and
never replace another parent. Verify links by listing children again.
On partial failure, report completed steps, URLs and outstanding actions.
On retry, reconcile live state and resume missing steps without duplicates.
Use temporary body files for multiline writes, clean them up and omit AI attribution.
