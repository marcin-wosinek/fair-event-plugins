---
name: plan-ticket
description: Ground a Fair Event Plugins GitHub issue in the current codebase, resolve implementation decisions with the user, and post an approved implementation-plan comment. Use for requests to plan a ticket or issue.
---

# Plan a ticket

Check the target issue labels first, including for comment URLs. If labelled `epic`, stop and suggest `refine-epic` per EPICS.md. For a child, consult its parent for product decisions and keep work scoped to the child.

Resolve an issue number or URL, then read the issue and all discussion. Ground the proposal in the repository as it exists now: identify concrete paths, current patterns, constraints, and the closest sibling implementation. Read the applicable reference documents listed in `AGENTS.md` before drafting.

Structure the plan in implementable layers such as access/URL, frontend, backend, data, and tests. Re-check the ticket's open questions against the code, drop questions already resolved by current behavior, and add newly discovered forks. Recommend an option and explain the alternative for each real fork.

Read `TESTING.md` § Verification planning and handoff. For third-party integration work, new or existing, default to a proportionate technical spike from § External integration discovery before finalizing dependent implementation: check current official documentation and run the smallest representative operation with the intended account, permissions, and environment, using read-only checks or authorized test environments. Reuse recent evidence only when it covers the same operation, account, permissions, environment, and API version or page format. Record documented, observed, and unverified behavior, omitting credentials and personal data; if discovery is blocked, present discovery separately and do not mark dependent implementation Ready. For changes involving persisted data, migrations, sessions, or plugin boundaries, name the relevant representative site scenarios and their initial states, actions, expected results, and verification methods. Include `TESTING.md` in Read first when these procedures apply.

When the work changes shared business data or integration behavior, even inside one plugin, follow `TESTING.md` § Cross-plugin ownership check: name the owner, consumers, and maintainers of derived records and snapshots for each affected concept, describe each new or changed transition and its integration test, and list the applicable ownership and integration docs under Read first. Present any ownership conflict as a fork with a recommended resolution and alternatives, and record the approved outcome under `## Decisions`. Otherwise, add no ownership section or extra reading.

When the work adds or moves a behavioral browser spec, place it in the repository-root `e2e/` suite, never in a workspace, and name its root path and the focused local command from `TESTING.md` § Browser spec placement and discovery, with `--grep` when only one case needs to run.

End the draft with `## Read first` and list the exact applicable repository reference docs. Present the full plan in chat and resolve every fork with the user. Open the chat presentation with the issue number and link, the issue title, and its summary (the issue's own Summary section, or a one-to-two-sentence restatement when it has none), so the user can regain context at a glance; this header is chat-only and stays out of the posted comment. Do not post while any decision is unresolved or before explicit approval.

The approved GitHub comment must begin with `## Implementation plan`, contain resolved outcomes under `## Decisions`, and end with `## Read first`. Post it with a temporary body file, remove that file afterward, and do not add AI attribution.

After the approved implementation plan comment is posted, set the ticket's project status to Ready following `TICKETS.md` § Project status transitions: check the current Status first, write only when needed, never move a later status backward, and read the item back to verify. If only a discovery plan was approved and dependent implementation remains blocked, leave its status unchanged and report the blocker instead. Report the posted comment and the status transition as separate outcomes. When retrying after the comment was already posted, find the existing `## Implementation plan` comment and retry only the status step; never post a duplicate plan.
