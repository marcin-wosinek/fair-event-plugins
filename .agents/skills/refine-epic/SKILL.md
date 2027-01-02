---
name: refine-epic
description: Review an existing Fair Event Plugins epic or progressively turn selected scope into approved GitHub sub-issues for the current or next sprint. Use for epic progress reviews, decomposition and drafting sprint tickets from an epic.
---

# Refine an epic

Read EPICS.md, TICKETS.md and .agents/skills/write-ticket/SKILL.md. Resolve the parent number or URL in this repository and verify the epic label. Read the body, all discussion, native children, their status and relevant PRs. Check related unlinked issues for duplicates and inspect current behaviour. Flag conflicting decisions or missing evidence.

Map each outcome to delivered, pending and uncovered behaviour. Recommend the smallest useful next slice given dependencies, requested focus and capacity. Explain what remains deferred. For review or recommendation requests, report this assessment and stop without writes, even when a sprint is mentioned.

For ticket requests, select current or next from the input, or ask alongside the drafts. Default to one independently testable ticket. Follow write-ticket for each draft, including labels, risks and acceptance criteria. Include the parent number and scope IDs, agreed constraints and enough context to implement independently. Propose reusing matching tickets instead of duplicating them.

Show complete drafts, target sprint, proposed native links and exact parent edits (use placeholders for new numbers). Obtain explicit approval before any writes. Identify any changes to existing tickets separately. Keep unresolved scope visible.

After approval:

1. Recheck the parent, children and target iteration before creating anything. Reconcile concurrent edits and seek renewed approval for material changes. Stop if the target iteration is unavailable.
2. Follow write-ticket's creation and sprint verification steps for approved new tickets. Attach each approved child using EPICS.md and verify. Leave existing assignments unchanged unless explicitly approved.
3. Re-read the parent before editing. Preserve unrelated edits, substitute verified numbers and update only approved scope rows and decisions. If edits conflict, report the remaining reconciliation. Never mark uncovered scope Refined.
4. Verify the saved body, links and sprint assignments. Report each URL, partial failures and remaining scope. Keep the parent unscheduled and open. Leave implementation plans and Ready transitions to plan-ticket.
