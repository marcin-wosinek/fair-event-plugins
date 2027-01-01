---
name: write-epic
description: Draft and, after approval, file an unscheduled Fair Event Plugins GitHub parent issue for a new multi-sprint initiative. Use when asked to capture an epic or long-term feature scope.
---

# Write an epic

Read EPICS.md and TICKETS.md. Review the conversation, related issues and current behaviour in the repository. If an existing epic covers the request, identify it and offer refinement before creating a duplicate.

Draft the parent using the EPICS.md body sections. Divide scope into outcomes that can be refined independently. Mark new scope Unrefined. Separate confirmed decisions from assumptions, highlight shared data or external integration risks, and explain estimate uncertainty. Keep code references and implementation plans for individual tickets.

Show the complete title, body, labels, Project 5 destination, empty Iteration and any required label creation. Wait for explicit approval of the draft before any writes.

After approval, follow EPICS.md to create the label if approved and missing, file the parent with gh issue create --body-file and verify its labels, project membership and empty Iteration. Report the URL, verified state and a suggested /refine-epic command. Leave child creation for refinement.
