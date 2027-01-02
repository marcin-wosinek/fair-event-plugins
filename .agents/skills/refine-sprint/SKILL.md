---
name: refine-sprint
description: Review existing Fair Event Plugins sprint tickets together for unclear requirements, contradictions and confusing wording. Use for backlog refinement, next sprint review or resuming refinement before planning.
---

# Refine a sprint

## Establish scope

Read TICKETS.md. Default to `next`. Resolve next or a named iteration using
its date rules and existing IDs in GitHub Project 5. Never call `updateProjectV2Field`.
For an explicit milestone use repository issues in that milestone instead.
Ask for a choice if ambiguous. If unavailable, report the gap.

Paginate project items or milestone issues through the last page. Match the
iteration by ID and restrict to this repository's open issues. List the target,
dates if known, count and linked numbers with titles. Identify drafts, inaccessible
items and incomplete pagination so the user knows the limits of coverage.

## Review before asking

Read bodies, comments, linked dependencies, parent decisions and relevant project
docs. Check existing behavior in code where it can settle a factual question.
For shared data follow TESTING.md § Cross-plugin ownership check and
BUSINESS_DATA_OWNERSHIP.md. Compare tickets together after reading the set.

- **Unclear** — identify missing actors, permissions, triggers, observable
  outcomes or edge cases that would change acceptance.
- **Inconsistent** — compare titles, scope and acceptance criteria with each
  other, related tickets and documented rules. Allow for intentional changes.
- **Confusing** — show two plausible readings of a term or instruction and
  how they change the outcome.
- **Dependencies** — flag overlapping scope, missing prerequisites and ordering
  assumptions, including work outside the sprint.

Use stable references such as `#123 + #124 / seat release`. Check previous
reports, issue history and user-supplied handoffs. Mark findings new, changed,
still open or resolved. Reopen settled decisions only with conflicting new
evidence. If no baseline exists, say so and present a first review.

## Report and discuss

Lead with shared decisions, then individual findings. Within each group put
planning blockers before clarifications and wording fixes. For each finding
link and quote the shortest relevant phrases, explain the observable impact
and ask one concrete question. Recommend an answer when evidence favors it
and cite the source. When already settled, give the wording fix directly.
Leave implementation choices to plan-ticket.

Example — “Cancel immediately” and “release after refund” leave a waiting
participant unsure when they can book. Should cancellation or successful
refund free the seat?

List tickets with no open questions and those only partially reviewed.
For a report-only request stop here. Otherwise discuss shared questions first
in small batches, applying each decision to all affected tickets before asking
the next batch. Record a compact handoff with target, review date, ticket IDs,
decisions, outstanding questions and pending edits for reuse in another session.

## Apply approved wording

Show exact per-issue replacements and ask for explicit approval before editing
GitHub. Recheck bodies and comments for concurrent changes, seeking fresh
approval for changed proposals. Preserve unrelated text and formatting.
Skip already applied edits, verify saved bodies and report links and failures.
Limit writes to approved wording. Leave scheduling, labels, status and plans
to their respective workflows.
