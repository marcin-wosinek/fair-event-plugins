---
name: make-pr
description: Implement a Fair Event Plugins GitHub issue or a specific issue comment on a topic branch, verify it, and open a pull request. Use for requests to implement or make a PR from a ticket.
---

# Implement a ticket and open a PR

Resolve the supplied issue number, issue URL, or issue-comment URL. For a comment URL, that exact comment is the spec and the rest of the issue is context. For a whole issue, prefer the latest comment whose first line is `## Implementation plan`; its `## Decisions` and `## Read first` sections are authoritative, while the issue body remains context. If no plan exists, use the issue body.

Before starting any new work, check the remaining plan capacity. Read it from the latest `Remaining plan capacity:` line in context (a user-level `UserPromptSubmit` hook adds it to each prompt); if that line is absent, ask the user for their `/usage` numbers instead of guessing.

- **5-hour session window:** if less than 10% is left, report it and ask the user to confirm before starting. Start only on an explicit yes.
- **7-day window:** if less than 5% is left, report it and ask the user to confirm before starting. Start only on an explicit yes.

This guards work not yet begun; work already underway may be finished.

If the spec and current code diverge materially, or a scope/design decision remains unresolved, stop and ask. Record an agreed new decision as a timestamped `## Decision` issue comment rather than editing the plan.

After resolving the issue and implementation scope, and before implementation begins, set the ticket's project status to Implementation following `TICKETS.md` § Project status transitions. This applies to whole-issue and issue-comment inputs alike: check the current Status first, write only when needed, never move a later status backward, and read the item back to verify. Report a missing project item, missing status option, or unverified update with the exact remaining action, separately from the implementation outcome.

Never work on `main`. Update `main`, create a short issue-suffixed topic branch, read every document in `## Read first`, and implement against current sibling patterns and `AGENTS.md`.

Before committing, satisfy the complete Definition of Done in `AGENTS.md`. Verify user-facing behavior in the running WordPress site. Add a changeset for user-visible changes according to `RELEASES.md`. For `responsive-ui` issues, capture the required before/after screenshots at all three viewports.

Put new behavioral browser specs in the repository-root `e2e/` suite, never in a workspace, and run `npm run validate:e2e-placement`. When adding or moving a spec, run the exact focused command the plan names (or the one from `TESTING.md` § Browser spec placement and discovery) and report its result. Before opening or updating the PR, record the spec's test titles from the standard CI listing in that section, and list the standard `E2E` status, including the shard inventory check, as pending in the testing handoff.

Follow `TESTING.md` § Verification planning and handoff: check that any external discovery evidence still applies and verify the planned representative site scenarios. If no plan exists, identify applicable discovery needs and site scenarios before implementing. Record unverified checks with their reasons and acceptance owners; verify the deployed build before diagnosing site failures. Follow `TICKETS.md` § Acceptance after merge when acceptance remains pending.

Keep new and changed source strings translatable, but do not expand feature or wording tickets into translation work. Unless the spec explicitly requests translations, defer POT/PO updates, translated text, and MO/JSON catalog regeneration to the dedicated translation PR described in `TRANSLATIONS.md` § Translation PR scope. Required JS/CSS builds still run. Mention deferred translation work in the PR body and link the recurring translation tracking ticket when one exists; do not create a separate translation ticket for every feature.

Follow `COMMIT_GUIDE.md`. Stage explicit paths, use an imperative commit subject, add `Closes #N` only when a whole issue's acceptance criteria are verified, or `Refs #N` for partial comment-scoped work or pending acceptance, and map every acceptance criterion to evidence in the PR body. Push and create the PR using a temporary body file. Do not add AI attribution.

Never wait for CI or SonarQube results: the user rotates several tickets through one workspace, and a waiting session blocks it. After pushing, do not poll or watch runs, start background watchers, schedule a recheck, or run `scripts/sonar-review.mjs`, which waits up to 15 minutes. Start any manual CI run the spec requires and move on. Fix CI failures or SonarQube findings only when the user asks in a later request, following `TESTING.md` § SonarQube review.

Right after opening or updating the PR, post the testing handoff as a comment on the source issue. Include the PR URL as the reference to the change. When acceptance or the PR needs CI or SonarQube results, list each one under **Remaining** as pending: the full SHA, the run or check link, what the result must show, and the owner. Use `Refs #N` while an acceptance criterion depends on a pending result, or when the ticket requires a `main` analysis. Never present a pending result as passed. Keep the handoff out of the PR description and PR comments. Include the handoff in the final report and link to the issue comment, then end the session's work on the ticket.

Open the final chat report with the issue number and link, the issue title, and its summary (the issue's own Summary section, or a one-to-two-sentence restatement when it has none), so the user can regain context at a glance; this header is chat-only and stays out of the PR body. Then report the PR URL and suggest an appropriate code review; suggest security review when the issue identifies security-sensitive surface.
