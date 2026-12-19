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

A task can also point at one approved version of a
[Ready to publish item](./marketing-assets.md#publication-records-2746)
(#2746): `deliverable_id`, the approval's content ID in `approval_id`, the
item's name when assigned in `item_label`, and an optional intended
`channel`. `completed_at` marks a task without an item as done. Tasks from
before version 2 have no item and are not done.

## Completion

- **Without an item:** the assignee or an organizer marks it as done or not
  done.
- **With an item:** done while a publication record made *from this task*
  matches its `approval_id` and, when one is set, its `channel`. This is read
  from the records, never stored, so correcting or removing a record reopens
  the task at once. It cannot be marked by hand (409
  `rest_marketing_task_needs_publication`). An organizer's own record of the
  item completes no task, and two tasks for two channels finish separately.

When a newer version is approved, a task that is still open keeps its
version; the organizer and the assignee see a warning, and the organizer
moves it with **Use the newest approved version**. The item, version and
channel of a done task cannot change.

While `marketing-assets` is off, or after the item, its event date or its
occasion is removed, the task stays with the item's name and reads as
unavailable (`item.status` `feature_off` or `removed`). Nothing can be
recorded from it then; other fields can still be edited.

## Access

- Organizers (`manage_options`) use Marketing → Marketing Tasks
  (`admin.php?page=fair-events-marketing-tasks`). While the
  `marketing-assets` bundle is off there is no Marketing menu, and the same
  page sits under Fair Events. Its API is `/fair-events/v1/marketing-tasks`
  (list, create, read, update), `…/marketing-tasks/assignees`,
  `…/marketing-tasks/items` (items to attach) and
  `PUT …/marketing-tasks/{id}/completion`. Tasks are sitewide, not tied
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
- `GET …/my-marketing-tasks/{id}` adds the assigned version's files and text,
  and the records made from this task. It never returns other alternatives or
  revisions, SVG sources, review feedback or other tasks of the item.
  `PUT …/{id}/completion` and `POST …/{id}/publications` (`approval_id` as
  shown, `channel`, `published_on`, optional `url`) use the same checks. The
  publisher is always the assignee's profile name. 409
  `rest_marketing_task_changed` when an organizer changed the version
  meanwhile.

## Groups

`/fair-events/v1/my-marketing-tasks` returns `today` in the site's time zone
(`wp_date()`), and the page groups by calendar date: **Past due**,
**Today**, **Next 7 days** (tomorrow through seven days after today) and
**Later** (no cutoff), each by due date. Done tasks follow under **Done**.

## Side effects

None: saving, reassigning or completing only writes the task row or a
publication record. Nothing is sent, scheduled or published. Recurrence,
notifications and automated publishing are out of scope.
