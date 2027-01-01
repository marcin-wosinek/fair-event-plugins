---
name: reopen-ticket
description: Turn testing findings on an existing Fair Event Plugins implementation into a new corrective implementation plan, reopen the issue if closed, and return it to Ready after approval.
---

# Reopen a ticket after testing

Check the target issue labels first, including for comment URLs. If labelled `epic`, stop and suggest `refine-epic` per EPICS.md. For a child, consult its parent for product decisions and keep work scoped to the child.

Read `TICKETS.md`, the issue and all discussion, and the relevant implementation or linked PR. Treat the user's testing findings, screenshots, and reproduction steps as the starting evidence.

Inspect the current code and read the applicable reference documents listed in `AGENTS.md`. Distinguish observed behavior from inferred causes. Ask only for missing information that materially affects the correction.

Follow `TESTING.md` § Verification planning and handoff: verify the deployed build and required companion plugin versions before diagnosing a site failure, reproduce the missed representative scenario, and plan focused regression coverage where appropriate. Revisit external discovery evidence if the failure challenges a provider, permission, or page-format assumption. Include `TESTING.md` in Read first when these procedures apply.

When the correction changes shared business data or integration behavior, even inside one plugin, follow `TESTING.md` § Cross-plugin ownership check: name the owner, consumers, and maintainers of derived records and snapshots for each affected concept, describe each new or changed transition and its integration test, and list the applicable ownership and integration docs under Read first. Check whether the earlier plan missed an ownership conflict; present any conflict as a decision with a recommended resolution and alternatives. Otherwise, add no ownership section or extra reading.

Plan changes to the existing implementation. Identify what already works, the remaining discrepancy, concrete affected paths, and focused regression coverage. Do not repeat completed implementation work as new tasks.

Present the full proposed plan in chat, opening with the issue number, link, title, and a short summary of the testing findings. Resolve genuine decisions with the user, recommending an option for each fork.

Propose one primary correction reason with its supporting evidence, following `TICKETS.md` § Correction records. Use `unclassified` when the evidence does not settle it. Give the draft a round ID when you first present it, and keep that ID through every revision and retry.

The proposed comment must:

- Begin with `## Implementation plan`.
- State that it is a follow-up based on testing the existing implementation.
- Contain the `### Correction record` section from `TICKETS.md` § Correction records, with the round ID, the reason, and the original PR when known.
- Describe the findings, corrective changes, and verification.
- Record resolved outcomes under `## Decisions`.
- End with `## Read first`, listing exact applicable reference docs.

Before publishing, obtain explicit approval of the plan. Make clear that approval also covers the proposed reason, and authorizes adding its label, reopening the issue if closed, and returning its Project 5 Status to Ready. Existing explicit approval in the conversation remains valid.

After approval:

1. Post a new plan comment using a temporary body file. Preserve earlier plans and comments unchanged. Do not add AI attribution.
2. Add the reason's label to the issue and read the labels back to verify. Keep every earlier reason label. `unclassified` has no label. If the label does not exist in the repository, do not create it; report the exact remaining action.
3. Reopen the GitHub issue if closed; leave an open issue open.
4. Set the ticket's project status to Ready following `TICKETS.md` § Project status transitions, including its explicit `reopen-ticket` exception. Check the current Status first, write only when needed, and read the item back to verify.
5. Read back the comment and issue state to verify.
6. Remove the temporary body file.

Do not alter the sprint or project-wide configuration. If the project item or Ready option is missing, report the exact remaining action.

On retry, find the follow-up comment by its round ID and finish only incomplete steps; never post a second comment with the same ID. A later correction gets a new comment, a new round ID and its own reason. An older implementation plan is not this follow-up; do not edit it or mistake it for a duplicate. If a write errors, read back its state before retrying.

Report the new comment URL, the reason label, the issue reopening outcome, and the verified project status separately.
