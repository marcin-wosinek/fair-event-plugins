---
name: write-ticket
description: Draft and, after explicit approval, create a Fair Event Plugins GitHub issue and place it in the requested sprint. Use for ticket or issue-writing requests in this repository.
---

# Write a ticket

Read `TICKETS.md` before drafting.

Describe behavior, motivation, expected behavior, risks, genuine open questions with recommendations, and behavior-level acceptance criteria. Explore the repository as needed, but do not put file paths, symbols, class names, functions, or route strings in the issue. Stable reference-doc links are allowed.

Flag uncertain external-provider assumptions and relevant existing-site conditions as risks or open questions, without claiming untested behavior works. For any new or existing third-party integration (such as Instagram, WhatsApp, or Mollie), recommend a proportionate technical spike: name the provider assumption to verify and link any applicable recent evidence. Leave discovery experiments and concrete verification scenarios to planning under `TESTING.md` § Verification planning and handoff.

If the request starts with `current` or `next`, treat that as the target sprint. Otherwise ask for the sprint when presenting the draft. Resolve the matching iteration from the existing iterations in GitHub Project 5 (`marcin-wosinek`) by comparing today's date with iteration dates. Apply `responsive-ui` whenever behavior changes layout across viewports; otherwise inspect existing labels before choosing one.

Iteration configuration is outside this workflow's authority. If the requested iteration does not exist, stop and report that it must be created in the project settings before the ticket can be assigned. Never call `updateProjectV2Field`, and never create, edit, or delete iterations through GraphQL: iteration configuration updates replace the whole configuration, so an incomplete list can delete iterations and clear every affected item assignment.

Show the complete title, body, sprint, and labels in chat. Do not create or mutate anything until the user explicitly approves that draft. After approval:

1. Create the issue using a temporary body file and `gh issue create`.
2. Read the issue's Project 5 item and Iteration field; project automation may have already added and scheduled it. Add the item or set the Iteration only when the read shows that step is still needed.
3. Read the project item again and verify the requested iteration before reporting success or failure. If a `gh project` command errors, inspect the actual project state through `gh api graphql` before diagnosing credentials or reporting an incomplete assignment. A failing `gh auth status` alone does not establish that API access is unavailable.
4. Remove the temporary file and report the issue URL and verified sprint assignment.

Do not add AI attribution.
