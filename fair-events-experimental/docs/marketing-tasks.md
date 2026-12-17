# Marketing tasks

The `marketing-tasks` bundle (#2605, off by default) lets organizers assign
dated, manual marketing tasks to team members: for example, sharing the
weekly summary in WhatsApp groups, or posting a WhatsApp Status or on
Instagram. It needs the `team-members` bundle; while either is off, the
screens, the assignee page and every route answer 404, and stored tasks are
kept.

## Data

One site-scoped table, `fair_events_marketing_tasks`, installed by
`Models\MarketingTaskRepository` on `init` while the bundle is available
(schema version in `fair_events_experimental_marketing_tasks_db_version`):
`title`, `instructions` (plain text with line breaks), `due_date` (date
only, site-local), `member_id` (one team member profile), `created_by` and
timestamps. Indexed by `(member_id, due_date, id)` and `(due_date, id)`.

## Access

- Organizers (`manage_options`) use Marketing → Marketing Tasks
  (`admin.php?page=fair-events-marketing-tasks`). While the
  `marketing-assets` bundle is off there is no Marketing menu, and the same
  page sits under Fair Events. Its API is `/fair-events/v1/marketing-tasks`
  (list, create, read, update) and
  `/fair-events/v1/marketing-tasks/assignees`. Tasks are sitewide, not tied
  to an event.
- Only profiles linked to an existing WordPress account can be assigned.
  A task keeps its `member_id` when the profile is deleted or unlinked;
  the organizer sees **Needs reassignment** and must choose another member
  before saving.
- Assignees open `?fair_marketing_tasks=mine` (list) and
  `?fair_marketing_tasks={id}` (one task). Logged-out visitors are sent to
  log in and back. The signed-in account is mapped to its profile through
  the profile's `user_id` on every request (`Services\MarketingTasks`), so
  access follows the current account link: reassigning, unlinking or
  relinking takes effect on the next request. Someone else's task answers
  the same 404 as a missing one, both on the page and on
  `/fair-events/v1/my-marketing-tasks/{id}`.

## Groups

`/fair-events/v1/my-marketing-tasks` returns `today` in the site's time zone
(`wp_date()`), and the page groups by calendar date: **Past due**,
**Today**, **Next 7 days** (tomorrow through seven days after today) and
**Later** (no cutoff), each by due date.

## Side effects

None: saving or reassigning only writes the task row. Nothing is sent,
scheduled or published. Recurrence, notifications, completion tracking and
automated publishing are out of scope.
