# Marketing assets

The `marketing-assets` bundle (#2396, off by default) keeps the text and
images an organizer uses to promote one event date: an Instagram post, a
WhatsApp status, a WhatsApp group message. Organizers manage them in the
**Marketing** tab of Manage Event; external tools such as Event Content
Studio use the authenticated API below.

Assets are **public** (#2430): every event date has a page anyone can
open without an account or secret link, where collaborators browse,
filter, copy the texts and download the images. See
[Public sharing](#public-sharing). A team member's name appears there
only after an administrator confirms it when saving the link; see
[Publishing team member names](#publishing-team-member-names).

## Turning it on and off

Enable **Marketing assets** in Fair Events → Settings → Experimental (or
`FAIR_EVENTS_EXPERIMENTAL_FEATURE_MARKETING_ASSETS`). While it is off:

- the Marketing tab is not loaded, every route below (authenticated and
  public) answers 404 `rest_no_route`, and the public pages answer the
  theme's 404;
- every stored asset and link is kept, and comes back when it is turned on;
- the cleanup described under [Lifecycle](#lifecycle) keeps running;
- images are not touched: their files and direct URLs keep working.
- SVG uploads through the Media Library are no longer added or checked by
  this plugin (see [SVG in the Media Library](#svg-in-the-media-library)).

## Data

Two site-scoped tables, installed by `Models\MarketingAssetRepository` on
`init` while the bundle is on (schema version in
`fair_events_experimental_marketing_assets_db_version`):

- `fair_events_marketing_assets` — one row per asset: the exact
  `event_date_id`, `label`, `text`, `text_format` (`plain` or `html`;
  schema version 3, #2521, where every earlier row reads `plain`),
  `attachment_id` (nullable), `image_removed`, `source_attachment_id`
  (nullable; schema version 4, #2599, where every earlier row has none),
  `schedule_item_id` (nullable), `request_uuid` (nullable, unique per
  `event_date_id`; schema version 5, #2607, where every earlier row and
  every create without `request_id` has none), `use_from` and `use_to`
  (nullable `DATE`s; schema version 6, #2602, where every earlier row has
  both blank).
- `fair_events_marketing_asset_members` — one row per linked team member,
  unique on `(asset_id, member_id)`, with `disclosure_version`: the version
  of the public-name disclosure accepted when the link was saved, 0 when
  the name is not published (schema version 2, #2430).

Assets belong to the exact event date they were created on. A generated
occurrence of a series has its own list; the series' other dates and
independent copies never show it. There is no series inheritance in this
version.

## Usage dates

An asset may carry optional `use_from` (**From**) and `use_to` (**To**)
calendar days. On the Marketing tab they are set when a deliverable moves
to Ready to publish (see [Marketing tab](#marketing-tab-2733)). They tell
collaborators when to use the asset and never restrict it: the asset stays
listed, visible and usable before, during and after them.

- Send `YYYY-MM-DD` strings. A real calendar day is required (`2026-02-30`
  is rejected with a 400 on `use_from` or `use_to`). Dates carry no time
  zone: the day saved is the day shown.
- An empty string or `null` clears a date; omitting it on create leaves it
  blank and omitting it on update keeps the stored day.
- The same day is valid for both. A `use_to` before `use_from` is a 400 on
  `use_to`, checked against the stored day when only one is sent.
- Both are returned as `YYYY-MM-DD` or `null` by the organizer routes and
  the public asset list, and shown on the Marketing tab and public cards.

## Authentication

Every route requires a user with `manage_options` who may also
`edit_post` the event's linked post (an occurrence uses its series' post).
Anonymous requests get 401; other users 403.

External clients authenticate with
[Application Passwords](https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/)
over HTTPS: create one for an administrator in Users → Profile, then send
`Authorization: Basic base64(<username>:<application password>)` with each
request. WordPress only offers Application Passwords on HTTPS sites (or with
`WP_ENVIRONMENT_TYPE` set to `local`). Never send them over plain HTTP.

The admin tab uses the logged-in cookie and REST nonce through `apiFetch`.

## Routes

All in `fair-events/v1`, under `/event-dates/{event_date_id}/marketing-assets`:

| Route           | Methods    | Notes                                                                                                                                                                                                                                                                     |
| --------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` (collection) | GET        | `page` (from 1), `per_page` (1–100, default 50), optional `label` (exact use case). Returns `{ items, total, page, per_page, total_pages, labels }`, oldest first, plus `X-WP-Total` / `X-WP-TotalPages`. `labels` lists every use case of the date, whatever the filter. |
| `` (collection) | POST       | Create. 201 with the asset; 200 with the asset already saved when `request_id` repeats one (see [Retrying a create](#retrying-a-create)).                                                                                                                                 |
| `/options`      | GET        | What the date's assets can link (see below).                                                                                                                                                                                                                              |
| `/sources`      | POST       | Upload an SVG source (multipart, field `file`); 201 with the source. Also needs `upload_files`. See [SVG sources](#svg-sources).                                                                                                                                          |
| `/{asset_id}`   | GET        | One asset.                                                                                                                                                                                                                                                                |
| `/{asset_id}`   | PUT, PATCH | Update. Omitted fields keep their value; `null` (or `[]`, `0`, `""` where it applies) clears an optional one.                                                                                                                                                             |
| `/{asset_id}`   | DELETE     | `{ deleted: true, previous }`. The attachment stays in the Media Library.                                                                                                                                                                                                 |

An `asset_id` that belongs to another event date is 404
`marketing_asset_not_found`, also on another date of the same series. A
missing event date is 404 `rest_event_date_not_found`.

### Fields

Request fields (POST requires `label`):

| Field                  | Type              | Meaning                                                                                                                                                                                                                                          |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `label`                | string            | What the asset is for, e.g. "Instagram post". One line, at least one visible character, up to 191 characters. Public, and offered as a filter.                                                                                                   |
| `text`                 | string \| null    | Up to 10 000 characters as sent. As plain text it is stored and returned byte for byte: Unicode, whitespace, CRLF or LF line breaks and markup-like text are never changed or interpreted. As HTML it is sanitized; see [HTML text](#html-text). |
| `text_format`          | string            | `plain` (the default) or `html`. Omitted on update, the stored format is kept. A change of format alone applies to the stored text: to `html` it is sanitized, to `plain` the saved source becomes literal text.                                 |
| `attachment_id`        | integer \| null   | A PNG or JPEG attachment the user can read.                                                                                                                                                                                                      |
| `source_attachment_id` | integer \| null   | An SVG source from `POST …/sources`, or an SVG from the Media Library that passes the same checks. Omitted, the current source is kept; `null` or `0` unlinks it. Never public, and never counts as content.                                     |
| `member_ids`           | integer[] \| null | Members of the date's team (the series' team for a generated occurrence). Replaces the linked set. Up to 50. Adding a member needs `publish_member_names`.                                                                                       |
| `schedule_item_id`     | integer \| null   | An entry of the date's schedule (the series' schedule for a generated occurrence). Never public.                                                                                                                                                 |
| `request_id`           | string            | POST only, optional. A UUID identifying this create; see [Retrying a create](#retrying-a-create).                                                                                                                                                |
| `publish_member_names` | boolean           | Confirms that the name and surname of every member in `member_ids` are shown on the public page and offered as filters. See [Publishing team member names](#publishing-team-member-names).                                                       |

An asset needs **text with at least one visible character, a usable image,
or both**. Whitespace, separators and invisible formatting characters alone
do not count; the check never modifies the text. For HTML the check runs on
the sanitized text with its tags removed, so `<p><br></p>` or an image tag
alone is no text.

### HTML text

HTML text (#2521) is public on the asset page and is put on visitors'
clipboards as rich text, so `Services\MarketingAssetHtml` sanitizes it when
it is saved and again in every public response. It keeps `p`, `br`, `h2`–`h4`,
`ul`, `ol`, `li`, `strong`, `b`, `em`, `i`, `u`, `blockquote` and `a` with
`href` and `title`; links keep only `http`, `https`, `mailto` and `tel`
destinations (other protocols are removed from the `href`). Scripts, styles,
templates, frames, embedded objects, SVG and MathML are removed with their
content; every other tag is removed and its text kept; every other
attribute, event handlers and inline styles included, is removed. The
saved (sanitized) source is what the API returns and the editor reopens.

The Marketing tab's editors use a textarea with a **Text format** selector
(Plain text or HTML); switching keeps what was typed. HTML is shown there as
its source, as it is copied into other tools. Browsers normalize a textarea's line
breaks to LF, so text edited there is saved with LF; text that is not
edited is not resent and keeps whatever line breaks the API stored.

Response (one asset):

```json
{
	"id": 12,
	"event_date_id": 140,
	"label": "Instagram post",
	"text": "Winter social is back!\n\nDec 12, 7 pm",
	"text_format": "plain",
	"attachment_id": 55,
	"image": {
		"attachment_id": 55,
		"available": true,
		"unavailable_reason": null,
		"url": "https://example.org/wp-content/uploads/2026/11/poster.png",
		"mime_type": "image/png",
		"width": 1080,
		"height": 1080,
		"alt": null,
		"title": "poster"
	},
	"image_removed": false,
	"source_attachment_id": 61,
	"source": {
		"attachment_id": 61,
		"available": true,
		"unavailable_reason": null,
		"url": "https://example.org/wp-content/uploads/2026/11/poster.svg",
		"filename": "poster.svg",
		"filesize": 48210,
		"title": "poster"
	},
	"member_ids": [ 2 ],
	"members": [
		{ "id": 2, "name": "Ana", "surname": "Ruiz", "public": true }
	],
	"schedule_item_id": 31,
	"schedule_item": {
		"id": 31,
		"title": "Acro workshop",
		"start_datetime": "2026-12-12 19:00:00",
		"end_datetime": "2026-12-12 20:00:00"
	},
	"created_at": "2026-11-24T10:00:00Z",
	"updated_at": "2026-11-24T10:00:00Z"
}
```

- `image.available` is false (with `unavailable_reason` `trashed`,
  `unsupported_type` or `missing_file`) when the attachment still exists
  but cannot be used. `image` is null when there is none.
- `image_removed` is true after WordPress deleted the attachment. The
  label, text and links stay; an asset left without text must be repaired
  (text or another image) before any other change is saved, or deleted.
- `source` is null when there is none. `source.available` is false (with
  `unavailable_reason` `trashed`, `unsupported_type`, `missing_file` or
  `unvalidated`) when the attachment still exists but cannot be used.
- `members` and `schedule_item` hold only links that still resolve. Names
  are the only profile fields returned; `public` says whether the name is
  published on the public page. `schedule_item` dates are naive
  site-local times, shifted to the occurrence for a series.

### Options

`GET …/options`:

```json
{
	"event_date_id": 140,
	"team": {
		"available": true,
		"members": [ { "id": 2, "name": "Ana", "surname": "Ruiz" } ]
	},
	"schedule": {
		"available": true,
		"items": [
			{
				"id": 31,
				"title": "Acro workshop",
				"start_datetime": "…",
				"end_datetime": "…"
			}
		]
	},
	"share_url": "https://example.org/?fair_marketing_assets=140",
	"index_url": "https://example.org/?fair_marketing_assets=all",
	"supported_mime_types": [ "image/jpeg", "image/png" ],
	"source_mime_type": "image/svg+xml",
	"max_source_bytes": 10485760,
	"max_label_length": 191,
	"max_text_length": 10000,
	"max_members": 50
}
```

`share_url` is the date's public page and `index_url` the list of every
date's page. `team.available` is false while the `team-members` bundle is off;
`schedule.available` is false while this Fair Events has no schedules or
the event's schedule is not enabled. Their lists are then empty.

### Errors

| Status    | Code                                                                                                                                        | When                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 400       | `rest_invalid_param`                                                                                                                        | Validation. `data.params` has one message per field; `data.details.<field>.code` is one of the codes below. |
|           | `marketing_asset_label_required`, `marketing_asset_label_invalid`, `marketing_asset_label_too_long`                                         | `label`                                                                                                     |
|           | `marketing_asset_text_invalid` (not UTF-8), `marketing_asset_text_too_long`                                                                 | `text`                                                                                                      |
|           | `marketing_asset_text_format_invalid`                                                                                                       | `text_format`: neither `plain` nor `html`                                                                   |
|           | `marketing_asset_content_required`                                                                                                          | `content`: neither text nor a usable image                                                                  |
|           | `marketing_asset_attachment_not_found`, `marketing_asset_attachment_type`, `marketing_asset_attachment_forbidden`                           | `attachment_id`                                                                                             |
|           | `marketing_asset_source_not_found`, `marketing_asset_source_type`, `marketing_asset_source_unvalidated`, `marketing_asset_source_forbidden` | `source_attachment_id`                                                                                      |
|           | `marketing_asset_member_not_on_team` (with `ids`), `marketing_asset_too_many_members`                                                       | `member_ids`                                                                                                |
|           | `marketing_asset_publication_unconfirmed` (with `ids`)                                                                                      | `member_ids`: a member added without `publish_member_names`                                                 |
|           | `marketing_asset_publication_needs_members`                                                                                                 | `member_ids`: `publish_member_names` sent without `member_ids`                                              |
|           | `marketing_asset_schedule_item_not_found`                                                                                                   | `schedule_item_id`                                                                                          |
|           | `marketing_asset_request_id_invalid`                                                                                                        | `request_id`: not a UUID                                                                                    |
| 401 / 403 | `rest_forbidden`                                                                                                                            | Not logged in / not allowed.                                                                                |
| 404       | `rest_no_route`                                                                                                                             | The bundle is off.                                                                                          |
| 404       | `rest_event_date_not_found`, `marketing_asset_not_found`                                                                                    | See above.                                                                                                  |
| 409       | `marketing_asset_team_unavailable`                                                                                                          | Adding a member, or publishing a name not yet public, while team management is off.                         |
| 409       | `marketing_asset_schedule_unavailable`                                                                                                      | Linking a new schedule item while the schedule is off.                                                      |
| 500       | `marketing_asset_save_failed`, `marketing_asset_delete_failed`                                                                              | Nothing was changed.                                                                                        |

While team or schedule management is off, existing links are kept and can
be removed; only new links (and publishing names not yet public) are
refused.

### Retrying a create

A create may send `request_id`, a UUID the client makes (#2607). The asset
stores it, unique per event date, in the same transaction. A later create
on the same date with the same UUID (case-insensitive) saves nothing and
returns 200 with the asset the first request saved, unchanged, even if its
other fields differ. Attempts that overlap save one asset: the unique index
makes the others wait and then return that asset. So a client that lost
the answer to a create can send it again without making a duplicate. The
permission checks run first, so a replay without permission gets 401 or
403 and learns nothing. The same UUID on another date creates that date's
own asset. Creates without `request_id` work as before.

## Publishing team member names

Linking a team member to an asset publishes their **name and optional
surname** on the date's public page, and offers them there as a filter.
Email, phone, Instagram, Facebook, website, bio and grammatical gender are
never published. Creating a profile or adding someone to an event's team
publishes nothing.

The publication is authorized by the save that links the member:

- **Marketing tab.** **Edit details** says that linked members' names are
  public and offered as filters. When members are added, saving
  requires checking **Show these names on the public marketing assets
  page**, which lists the names that become public.
- **API.** Send `publish_member_names: true` together with the complete
  `member_ids`. Without it, a request that adds a member is refused with
  `marketing_asset_publication_unconfirmed`. The confirmation is recorded
  on every link in `member_ids` (`disclosure_version` 1).

Links saved before #2430 have no confirmation (`disclosure_version` 0 after
the schema upgrade) and their names stay private: the editor marks them
"name not public", and `members[].public` is false. Other edits keep them
private. To publish them, check the confirmation in the editor, or send
`member_ids` with `publish_member_names: true`.

Removing a link removes that member's name from the asset; a member no
longer linked to any asset of the date disappears from its filters.
Removing someone from the event's team removes their links (see
[Lifecycle](#lifecycle)). Names are read from the current profile, so an
edit in Fair Events → Team members shows on the next read.

With **team management** (`team-members`) off, published names and
filters stay on the public page and links can still be removed, and asset
content can be edited, but members cannot be added or swapped and names
not yet public cannot be published: the editor hides the confirmation, and
the API answers 409 `marketing_asset_team_unavailable`. The directory and
its private profile fields stay unavailable.

## Public sharing

While the bundle is on, every event date has a public page, whatever the
event's publication status: draft, private and published events, single
dates and each occurrence of a series. Assets support preparing the
marketing, so they can be shared before the event is announced. Publishing
or drafting the event later changes nothing about the page. The page
shares only the assets: it does not publish the event, and the event's own
pages, feeds and facts follow their usual publication rules.

Since #2733 the page shows the date's **Ready to publish** items: the
approved revision of each deliverable, with the text and days of its
approval (see [Production and Ready to publish](#production-and-ready-to-publish-2733)).
Work in Production is never on it, and a newer revision changes nothing
until an organizer updates the approval. Assets saved through the Event
Content Studio API reach it through the [mirror](#mirroring).

| Page                    | Link                                      |
| ----------------------- | ----------------------------------------- |
| Every date's asset page | `/?fair_marketing_assets=all`             |
| One date's assets       | `/?fair_marketing_assets={event_date_id}` |

The links work with any permalink setting. Manage Event → Marketing links
to the date's page, with a **Copy public page link** button, and to the
list; each date's page links back to the list. A published event is named
by its title; any other is named "Event #{id}", so its title stays private.
Both pages are `noindex` and sent with `Cache-Control: no-store`, so page
caches and CDNs keep no copy and a removal or turning the bundle off shows
on the next request. An unknown ID answers a 404 page.

On a date's page, visitors can:

- **filter** by team member and by use case, alone or together, and clear
  the filters. A member filter keeps every asset showing that member,
  including assets shared with others. Two people with the same name are
  separate choices. The address bar follows the selection, so the page
  can be shared or reloaded with the same filters (see below);
- **copy** a text with **Copy text**: plain text is copied exactly as
  stored, with Unicode, spacing and line breaks and without markup. HTML
  text is shown formatted and copied as one clipboard item, like selecting
  it and using the browser's Copy command: the sanitized HTML (`text/html`)
  for destinations that keep formatting, and the rendered text
  (`text/plain`) for plain-text ones. When the browser refuses clipboard
  access or cannot write both formats, the text is selected for copying
  with the device's own command; if it cannot be selected either, the
  visitor is told to select it by hand;
- **download** a PNG or JPEG with **Download image** when the file is on
  the site's own domain. When images are served from another domain (a
  CDN), browsers don't download cross-origin links, so the button reads
  **Open image** and opens it in a new tab to save from there. Ordered
  frames are shown in their order and a video with its stills, each file
  with its own **Download** (or **Open**) link.

**Shared filters.** The selected filters are kept in the page URL as
`fair_marketing_label` (the use case) and `fair_marketing_member` (a key
from `filters.members`), e.g.
`/?fair_marketing_assets=140&fair_marketing_label=Instagram+post`. The URL
is updated in place (`history.replaceState`), so Back leaves the page as
usual; clearing a filter removes its parameter, and the event, other
parameters and the fragment are kept. When a filtered link is opened, each
value is checked against what the date currently offers: one that is no
longer offered (a renamed use case, a member whose link was removed) is
dropped from the URL while the other still applies. A valid pair with no
matching assets stays selected and shows the empty state. If the check
cannot load, the URL is kept so **Try again** can retry it.

The page shows a loading message, an empty state (no assets yet, or none
matching the filters), and an error with **Try again**. An asset whose
image was deleted shows that the image is no longer available.

### Public API

Anonymous and read-only, in `fair-events/v1`; registered only while the
bundle is on (else 404 `rest_no_route`). Responses carry
`Cache-Control: no-store` and `X-Robots-Tag: noindex`.

`GET /marketing-assets` — `page`, `per_page` (1–100, default 50). Every
event date with at least one Ready to publish item, newest first:

```json
{
	"items": [
		{
			"event_date_id": 141,
			"title": null,
			"url": "https://example.org/?fair_marketing_assets=141"
		},
		{
			"event_date_id": 140,
			"title": "Winter social",
			"url": "https://example.org/?fair_marketing_assets=140"
		}
	],
	"total": 2,
	"page": 1,
	"per_page": 50,
	"total_pages": 1
}
```

`title` is the event's title, decoded to plain text, when it is published
and its linked page (if any) is publicly viewable without a password; null
otherwise.

`GET /marketing-assets/{event_date_id}` — `page`, `per_page`, `label`
(exact use case) and `member` (a key from `filters.members`). A
well-formed key that matches nobody returns no assets.

```json
{
	"event_date_id": 140,
	"title": "Winter social",
	"url": "https://example.org/?fair_marketing_assets=140",
	"index_url": "https://example.org/?fair_marketing_assets=all",
	"filters": {
		"members": [
			{ "key": "3f9a0c1d2b4e5f60", "name": "Ana", "surname": "Ruiz" }
		],
		"labels": [ "Instagram post", "WhatsApp status" ]
	},
	"items": [
		{
			"id": 12,
			"kind": "image",
			"label": "Instagram post",
			"text": "Winter social is back!\n\nDec 12, 7 pm",
			"text_format": "plain",
			"image": {
				"url": "https://example.org/wp-content/uploads/2026/11/poster.png",
				"mime_type": "image/png",
				"alt": null
			},
			"image_unavailable": false,
			"media": [
				{
					"role": "image",
					"available": true,
					"url": "https://example.org/wp-content/uploads/2026/11/poster.png",
					"mime_type": "image/png",
					"alt": null
				}
			],
			"members": [
				{ "key": "3f9a0c1d2b4e5f60", "name": "Ana", "surname": "Ruiz" }
			],
			"use_from": null,
			"use_to": null
		}
	],
	"total": 1,
	"page": 1,
	"per_page": 50,
	"total_pages": 1
}
```

- `filters` cover the whole date, not the page: `labels` in the order first
  used, `members` the members with a published link who are still on the
  team, by name.
- Member keys are scoped to the date: they reveal no profile ID and differ
  between dates for the same person.
- `id` is the deliverable's ID (since #2733; it was the marketing asset's
  ID before). `kind` is `image`, `frames` or `video`; `media` lists the
  approved revision's files in order (`role` `image`, `frame`, `video` or
  `still`), each with `available` and, when available, `url`, `mime_type`
  and `alt`. `text`, `text_format`, `use_from` and `use_to` are the
  approval's.
- `image` is the single image of an `image` item, null without a usable
  one or for other kinds; `image_unavailable` is true when an image item's
  file is deleted, trashed or missing.
- Never returned: schedule links, attachment IDs and metadata, timestamps,
  profile IDs and every other profile field.

| Status | Code                        | When                                                      |
| ------ | --------------------------- | --------------------------------------------------------- |
| 400    | `rest_invalid_param`        | A malformed parameter, e.g. a `member` that is not a key. |
| 404    | `rest_event_date_not_found` | No such event date.                                       |
| 404    | `rest_no_route`             | The bundle is off.                                        |

### Feature combinations

| `marketing-assets` | `team-members` | Result                                                                                                                                                                                |
| ------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| off                | off            | No Marketing tab, no public pages or routes (404). Directory hidden. Everything stored is kept.                                                                                       |
| off                | on             | As above for marketing; the directory and event teams work.                                                                                                                           |
| on                 | off            | Marketing tab, public pages and routes work with published names and filters. Members can be removed but not added, swapped or published. Directory and private profiles unavailable. |
| on                 | on             | Everything available.                                                                                                                                                                 |

Turning marketing off and on again restores the assets, their links and
their published names.

## Uploading images

Images are uploaded with the core media route, then linked by ID:

```bash
curl -u "admin:<application password>" \
  -H "Content-Type: image/png" \
  -H 'Content-Disposition: attachment; filename="poster.png"' \
  --data-binary @poster.png \
  https://example.org/wp-json/wp/v2/media
# → { "id": 55, "source_url": "…", … }

curl -u "admin:<application password>" \
  -H "Content-Type: application/json" \
  -d '{"label":"Instagram post","attachment_id":55}' \
  https://example.org/wp-json/fair-events/v1/event-dates/140/marketing-assets
```

The upload uses WordPress' own permissions (`upload_files`) and file
checks: a file whose content doesn't match its type is refused there. Any
other file WordPress accepts (a GIF, a PDF) is refused when linked, with
`marketing_asset_attachment_type`. The admin tab opens the Media Library
filtered to PNG and JPEG for choosing or uploading.

## SVG sources

An asset can carry an optional SVG source (#2599): the editable original
of its image, for the event team. It is never on the public page or in the
public API, which keeps offering the PNG or JPEG. It is stored as an
ordinary Media Library attachment, so, like images, anyone with its direct
URL can open it (a #2599 decision).

Because a browser runs scripts in an SVG opened directly, uploads go
through `POST …/marketing-assets/sources`, which accepts only static SVG:

- well-formed XML whose root is `<svg>` in the SVG namespace, up to 10 MB;
- no DOCTYPE or entity declarations, no processing instructions;
- only static SVG elements (shapes, text, gradients, patterns, masks,
  filters, `use`, `style`…), plus editor metadata (Inkscape, Sodipodi,
  RDF, Adobe Illustrator…); no `script`, `foreignObject`, animation or
  `a`, and no element from another namespace such as XHTML;
- no event-handler attributes and no `xml:base`;
- references only inside the file (`#id`), or raster images embedded as
  `data:image/png|jpeg|gif|webp` on `image`/`feImage`; no `@import`,
  `url()` to another file, `javascript:` or CSS expressions.

The file is checked before WordPress moves it into the uploads folder and
again once stored (another plugin's upload filter may rewrite it), and the
SHA-256 of the stored file is kept on the attachment. Linking a source
whose file no longer matches that hash, or has none (an SVG uploaded
through the Media Library, see below, or changed since), checks the stored
file again with the same rules: one that fails is refused with
`marketing_asset_source_unvalidated`, one that passes is linked and its
hash kept.

```bash
curl -u "admin:<application password>" \
  -F "file=@poster.svg;type=image/svg+xml" \
  https://example.org/wp-json/fair-events/v1/event-dates/140/marketing-assets/sources
# → { "attachment_id": 61, "available": true, "url": "…", … }
```

Upload errors: 400 `marketing_asset_source_missing`,
`marketing_asset_source_invalid` (not a well-formed SVG),
`marketing_asset_source_unsafe` (active content or external references),
`marketing_asset_source_too_large`; 500
`marketing_asset_source_upload_failed` or
`marketing_asset_source_unsupported` (no PHP DOM extension). A refused or
failed upload changes no asset.

On the Marketing tab, each image, frame or still of a new revision can
upload, choose (from the Media Library), replace or remove its SVG source;
saving the revision saves the association, and each revision offers its
sources for download. Removing or replacing a source, deleting the asset
or turning the bundle off keeps the attachment in the Media Library.

### SVG in the Media Library

While the bundle is on (#2734), any user who can upload media
(`upload_files`) can also upload SVG files through the Media Library, the
`/wp/v2/media` route or a sideload, and choose them in the SVG source
picker. On a multisite network, SVG must also be among the network's
allowed upload file types. Every SVG upload, whoever allowed it, is
checked with the rules above before WordPress moves it into the uploads
folder and again once stored; a refused upload leaves no attachment and no
file, with the validation message as the upload error. PNG, JPEG and other
uploads are unchanged.

Like any Media Library file, an uploaded SVG is public at its direct URL as
soon as it is uploaded, without signing in; the Marketing and review
screens only decide who finds the link through this plugin. Turning the
bundle off stops adding SVG to the allowed types and stops these checks:
WordPress and other active plugins decide about SVG uploads again, and
SVG files already uploaded stay in the Media Library.

## Image versions

Several designs of one piece are **alternatives** of one deliverable on the
Marketing tab (#2733), each with its own numbered revisions; ordered frames,
such as a carousel, are one `frames` deliverable. The former **Add image
versions** batch, which created one asset per image, is gone. Assets it
created stay ordinary assets, each its own deliverable.

## Image visibility

Images are ordinary WordPress attachments. This feature adds no private
storage, signed URLs or file-access layer, and organizers are told so in
the editor before they choose or upload an image. The public page lists an
image's URL, but gating that page (turning the bundle off) never made the
file itself confidential. On a standard WordPress installation:

- anyone with an image's direct URL can open it as soon as it is
  uploaded, before the event is published or shared, and publishing the
  event or the public page changes nothing about it;
- removing an image from an asset, deleting the asset, or turning the
  bundle off removes the association only, and so removes the image from
  the public page. The attachment stays in the Media Library and its URL
  keeps working: none of these revokes it;
- to make the file itself unreachable, delete it in Media Library. That
  is a WordPress action, separate from removing it from a marketing asset;
- deleting the attachment in the Media Library follows WordPress' normal
  file deletion;
- site-level media access controls (from another plugin or the server)
  apply as they would to any other upload.

Marketing images are posted as they are, so they carry no focal-point
metadata and the editor offers no cropping (a #2396 decision, kept for
#2430).

## Image brief

The Marketing tab also keeps an optional, **private** image brief for the
date (#2524): instructions for whoever makes its campaign images, such as
the exact phrase every poster must include. It has its own **Save image
brief** button; saving an empty brief clears it. Unsaved text survives
switching tabs and arms the page's leave warning, like an open asset edit.

Fair Events stores it on the event-date row (`image_brief`, DB 3.58.0), so
each date of a series, generated occurrences included, has its own. It is
never on the public page or in the public API, and it is returned to
authorized callers of the complete campaign-facts read as
`event.imageBrief` (see `REST_API_BACKEND.md` § Complete campaign facts).

`GET`, `POST /fair-events-experimental/v1/event-dates/{event_date_id}/image-brief`
— same authentication as the asset routes, registered only while the
bundle is on:

- Request (`POST`): `{ "image_brief": "…" }`. Plain text up to 10,000
  characters; line breaks and punctuation are kept, line endings become
  `\n` and surrounding whitespace is removed. `""` or `null` clears it.
  Omitting the field is 400 `rest_missing_callback_param`.
- Response (both): `{ "event_date_id": 140, "image_brief": "…" | null,
"max_length": 10000 }`, read back from the database.
- Errors: 400 `rest_image_brief_invalid` (not a string or not UTF-8) and
  `rest_image_brief_too_long`; 404 `rest_event_date_not_found`; 500
  `rest_image_brief_save_failed` or `fair_events_source_unavailable`; 501
  `fair_events_image_brief_unsupported` while the active Fair Events is
  older than this feature. The tab then says Fair Events needs an update,
  and the asset controls keep working.

Turning the bundle off removes the tab and the route and keeps every
brief; complete campaign facts keep returning it.

## Lifecycle

Registered whether or not the bundle is on, and a no-op until the tables
exist (`Services\MarketingAssets::register_lifecycle_hooks()`):

| Event                                              | Effect                                                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fair_events_event_date_deleted`                   | The date's assets and their links are deleted.                                                                                                                       |
| `delete_attachment`                                | Assets using it lose the image and are marked `image_removed`, or lose the SVG source; label, text and links stay.                                                   |
| `fair_events_experimental_team_member_unlinked`    | Links to that member are removed from the assets of every date sharing the team (the owner and its generated occurrences), and their review links there are revoked. |
| `fair_events_experimental_marketing_asset_deleted` | Fired after an asset is deleted: it leaves every legacy review request, and its legacy comments and reactions are deleted.                                           |
| `fair_events_schedule_item_deleted`                | Links to that schedule entry are cleared, inside the schedule save's transaction.                                                                                    |

Writes lock the asset row and the team and schedule rows they link, inside
one transaction. A concurrent unlink or schedule save either happens first
(and the new link is refused, or an existing one dropped) or waits for the
write and then removes the link through the hooks above. Reads also leave
out links that no longer resolve.

## Team feedback

Organizers ask team members for feedback on exact revisions of the
[workflow](#production-and-ready-to-publish-2733) (#2631; revision-scoped
since #2733): single images, ordered frames and videos with their stills
alike. Needs both the `marketing-assets` and `team-members` bundles
(`Services\MarketingReviews::available()`); with either off every route,
and the review page, is 404, and the stored history stays for when both
are back on.

### Data

`Models\MarketingReviewRepository` installs its tables on `init` (schema
version in `fair_events_experimental_marketing_reviews_db_version`):

- `fair_events_marketing_reviews` — a request on one event date. Requests
  made since #2733 have `workflow` `deliverables`; earlier ones keep
  `marketing` or `production`.
- `fair_events_marketing_review_revisions` — the revisions a request
  covers. The [cutover](#cutover) filled it for earlier requests.
- `fair_events_marketing_review_invitations` — one personal link per
  member: only the SHA-256 of its token is stored; `revoked_at` closes it.
- Legacy, read by the migration and kept: `…_review_assets` (the asset IDs
  of earlier requests), `fair_events_marketing_feedback_comments` and
  `…_feedback_reactions` (feedback given before the cutover, now copied
  onto revisions).

Comments and verdicts are stored on the revision
(`fair_events_marketing_revision_comments`, unique on `(member_id,
submission_key)` so a retried send is stored once, and
`…_revision_verdicts`, one per team profile and revision), so a new
revision starts without feedback and an earlier one keeps its own. A
legacy marketing asset still in an open legacy request keeps its files
fixed (409 `marketing_asset_files_in_review` from the Studio API).

### Access

- **Personal link** — `/?fair_marketing_review=link#<token>`: 32 random
  bytes, base64url, in the fragment so it never reaches server logs or
  referrers. The page sends it in the `X-Fair-Marketing-Review-Token`
  header. A link shows exactly the revisions of its request, also after
  newer ones are saved (marked "a newer revision exists"), and acts as its
  member; it stops working when revoked, replaced, or when the member
  leaves the team (and stays closed if they are added back). Links are
  returned once, at creation or replacement. Links made before #2733 open
  the revisions their assets became.
- **Signed in** — `/?fair_marketing_review=<event_date_id>` (login
  required): a user whose account is linked to a profile on the date's team
  (the series team for a generated occurrence) sees the latest revision of
  every alternative of that exact date and can give feedback on any of its
  revisions.
- The former production review page, `/?fair_production_review=…`, shows
  the same page, so earlier links keep working.

Review responses and pages are `Cache-Control: no-store`, `noindex` and
`Referrer-Policy: no-referrer`, and never include contact details or
attachment IDs.

### Routes

All in `fair-events/v1`, registered only while both bundles are on.

| Route                                                                     | Methods                                  | Access                                                                                                                            |
| ------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `/event-dates/{id}/marketing-reviews`                                     | GET, POST `{ revision_ids, member_ids }` | Organizer. GET: `{ reviews: [ { id, created_at, revision_ids, invitations } ], team_review_url }`; POST: 201 `{ review, links }`. |
| `/event-dates/{id}/marketing-reviews/invitations/{invitation_id}/revoke`  | POST                                     | Organizer, for any request of the date.                                                                                           |
| `/event-dates/{id}/marketing-reviews/invitations/{invitation_id}/replace` | POST                                     | Organizer: revokes and returns a new link (201).                                                                                  |
| `/marketing-review/invitation`                                            | GET                                      | Link token. `{ access, event, reviewer, revisions }`.                                                                             |
| `/marketing-review/invitation/revisions/{revision_id}/comments`           | POST `{ body, submission_key }`          | Link token. 201, or 200 for a replay; 409 `marketing_review_submission_conflict` when the key was used for another revision.      |
| `/marketing-review/invitation/revisions/{revision_id}/verdict`            | PUT `{ verdict }`                        | Link token. `approve`, `reject`, or `null` to clear.                                                                              |
| `/event-dates/{id}/marketing-review` (+ `/revisions/…` as above)          | GET, POST, PUT                           | Signed-in team member.                                                                                                            |

Each listed revision has `deliverable` (`id`, `kind`, `label`, `format`),
`alternative` (`label`, `position`, `count`), `number`, `latest`, `text`,
`text_format`, `media` (ordered, with `role`, `available`, `url`,
`mime_type`, `filename`, `alt` and an SVG `source`), and the reviewer's own
`verdict` and `comments`. Feedback appears to organizers on the revision in
the Marketing tab.

Errors: 401 `marketing_review_token_missing` / `_token_invalid` (or not
signed in), 403 `marketing_review_link_inactive`, `_no_profile`,
`_not_on_team`, 404 `marketing_review_revision_not_found` for a revision
outside the link's request or the date, 400 `rest_invalid_param` with
`data.params`. At most 100 revisions and 50 people per request, comments
up to 5000 characters.

**Retired in #2733** (404 `rest_no_route`): the asset-scoped reviewer
routes (`…/assets/{asset_id}/comments`, `…/assets/{asset_id}/reaction`),
`POST`/`GET /event-dates/{id}/production-reviews` and its invitation
routes, `/production-review/invitation` and
`/event-dates/{id}/production-review` with their comment and verdict
routes. Requests now name revisions; the reviewer routes above serve every
kind.

## Group block event links

While the bundle is on, a Group block in an event article can be linked to
one schedule item or one team member of the article's event (#2507), so
editors can tell which sections represent each item or person. The
**Event link** panel in the Group settings links, changes and removes the
link; the editor canvas labels linked Groups with their target's name.
Nothing changes on the public page.

- **Where.** The article must belong to exactly one event: its primary
  article or a secondary one, with a recurring event resolving to its
  series (`EventDates::get_link_owner_ids_for_post()`). Anyone who can edit
  the article can use the panel; unrelated posts and legacy posts linked to
  several events get no panel.
- **Choices.** Every schedule entry, whether or not the schedule is shown,
  named like the schedule (a workshop by its ticket option), and the
  event's team members while Team Members is on. The editor receives only
  the event ID and the targets' IDs and names
  (`Editor\GroupEventLink::editor_config()`); no route is added.
- **Storage.** The Group attribute `fairEventsExperimentalEventLink`,
  `{ "eventId": 12, "type": "schedule" | "team", "id": 34 }`, in the block
  comment, with `"publicAssociation": true` when a team link may appear in
  public campaign facts (see below). The Group's HTML is unchanged. The attribute is registered with
  the bundle off too, so an article edited meanwhile keeps its links.
- **One Group per target.** Each target is linked from one Group per
  article, nested Groups included; other articles may link the same
  target. The editor tracks which Group claims each target during the
  session: a duplicated or pasted Group loses its link and the original
  keeps it, wherever the copy lands. An article that already holds
  duplicates when opened is not changed; later Groups are flagged for
  repair. Imports and direct content writes are not checked.
- **Removed targets.** A link to an entry removed from the schedule, a
  member taken off the team, or a team member while Team Members is off
  reads **Event link unavailable**; the editor can clear or replace it
  without touching the Group's content.
- **Campaign facts** (#2552). Fair Events exports each linked Group's plain
  text as `linkedSections` in the base, public and complete campaign facts
  (see `REST_API_BACKEND.md` § Campaign facts). Team targets come from this
  plugin through `fair_events_campaign_linked_section_team_members`
  (`TeamMembership::filter_linked_section_team_members()`): the members
  assigned to the event while Team Members is on.
- **Public team association.** For a team member link, the panel's **Show
  this link in public campaign facts** toggle allows the public campaign
  facts to name the member for that Group and include its text. It is off
  for new links and for links saved before it existed, and choosing another
  target or removing the link clears it, so the permission never carries
  over to another target. It is separate from a marketing asset's
  disclosure permission, which applies only to that asset.

## Production assets

Production assets (#2633) are an event date's videos and the stills used
to produce them, reviewed by the team. Their routes and review page need
both the Marketing assets and Team members bundles; they are absent while
either is off, and every stored row is kept. Since #2733 there is no
separate Production tab: these assets are deliverables in the Production
section of the [Marketing tab](#marketing-tab-2733), where their feedback
is shown on each revision, and an old `tab=production` link opens the
Marketing tab.

- **Video.** One final video per date in this release (a second is a 409
  `production_video_exists`); replacing it and version history are
  deferred. MP4, WebM, MOV or OGV, up to the site's upload limit.
- **Stills.** A rendered PNG, an SVG source, or both, shown together as one
  still. An SVG is checked with `MarketingAssetSvg` before it is stored.
  A still can instead reference an exact marketing version of the same
  date: the still copies that version's attachment IDs and records its ID.
  While referenced, the marketing version's files stay fixed (the same
  lock as a version sent for feedback). Removing the still from production
  never touches the marketing version or its marketing feedback.
- **Files** are Media Library attachments with ordinary attachment URLs.
  Access control covers the Production page, its file actions and the
  feedback API; anyone holding a copied attachment URL can fetch the file
  after signing out or leaving the team.
- **Feedback.** Since #2733 videos and stills are reviewed like every
  deliverable, through [Team feedback](#team-feedback): signed in at
  `?fair_marketing_review={event_date_id}` (earlier
  `?fair_production_review=` links show the same page) or through a
  personal link. Comments and **Approve** / **Reject** verdicts (#2744)
  stay on the revision they were given on; a new revision starts without
  them. Feedback given before #2733 (`fair_events_production_comments`,
  `fair_events_production_verdicts`) was copied onto the revisions and is
  kept. A verdict is an opinion only: it never changes an asset or
  publishes anything.
- **Lifecycle.** A deleted attachment makes the file show as unavailable;
  a deleted event date removes its production assets, comments and
  verdicts; a
  deleted marketing version detaches the still, which keeps its files.

REST (`/fair-events/v1`): organizers (`manage_options` plus `edit_post` of
the linked event) use `GET`/`POST event-dates/{id}/production-assets`,
`POST …/production-assets/files` (`kind` = `video`, `png`, `svg`; needs
`upload_files`) and `GET`/`PUT`/`DELETE …/production-assets/{asset_id}`; `review_url` in the
list is the date's team review page. The production review routes were
retired in #2733 (see [Team feedback](#team-feedback)). An asset ID is
always resolved inside the date in the URL, so an ID of another date is a 404.

## Marketing overview (#2731)

A top-level **Marketing** menu (`admin.php?page=fair-events-marketing`,
`manage_options`, only while the bundle is on) shows two sections:
**Occasions** (below) and **Events**. The former `fair-events-marketing-assets`
slug is a hidden page with the same gate and capability that redirects
(302) to the overview, keeping a numeric `occasion` parameter.

**Events** lists, from `GET /fair-events/v1/marketing-overview/events`
(`API\MarketingOverviewController`; organizers only, dates of events
the user may not edit left out):

- every event date with at least one deliverable or saved marketing or
  production asset, whatever its date or status. The **Marketing** column
  shows its deliverables per phase, e.g. "1 in Production · 1 ready to
  publish" (#2733), counted while the tables exist, also with Team Members
  off;
- every active event date without assets, drafts included, that **starts**
  from today through 30 calendar days ahead, inclusive, in the site's
  timezone, marked **Nothing prepared**.

Rows (`id`, `title` as stored, site-local `start_date`, `asset_count`,
`phases`, `unpublished`, `manage_url`) are sorted by date, undated last, then by ID.
`phases` is `{ production, ready_to_publish }`: the date's deliverables in
each phase of the [marketing workflow](#production-and-ready-to-publish-2733),
each counted at most once per phase. `unpublished` counts the ready ones
without a [publication record](#publication-records-2746) of their approved
version; the column adds "· 1 not published yet". Each links to
that date's Marketing tab in Manage Event.
The section loads independently of the occasions, with its own error and
empty states.

## Production and Ready to publish (#2733)

One two-phase workflow for an event date's marketing work, built so that
occasions can adopt it next (#2745). The
[Marketing tab](#marketing-tab-2733), [team feedback](#team-feedback) and
the [public collaborator page](#public-sharing) work on it directly. The
Event Content Studio routes and the production asset routes above still
read and write the legacy tables, unchanged; every write through them is
copied into the workflow in the same save (see [Mirroring](#mirroring)).

### Vocabulary

- **Deliverable**: one piece the team needs, such as "Instagram story –
  early bird", owned by an event date. Its `kind` is `image` (one PNG or
  JPEG, optionally with its SVG source), `frames` (1–30 ordered images) or
  `video` (one MP4, WebM, MOV or OGV with up to 30 ordered stills). An
  optional `format` names the channel, such as `instagram-story`.
- **Alternative**: a different design of the same deliverable.
- **Revision**: a numbered iteration of one alternative. Its files and
  their order never change: other files, or the same files in another
  order, are the next revision. Feedback stays with its revision.
- **Frames**: the ordered images of one revision (frames, or a video's
  stills).
- **Publication**: the organizer's approval of one revision for **Ready to
  publish**, with its text, text format and optional **From** and **To**
  usage days, who approved it and when. It keeps pointing at that revision
  when newer ones are saved, until an organizer publishes again, which
  records a new approval; earlier publications stay as history. Reviewer
  verdicts never gate it.

A deliverable is in **Production** while it has no publication, or a
revision saved after its publication; it is in **Ready to publish** while it
has a publication. One deliverable can be in both, and counts at most once
in each: with revision 1 published and revision 2 (or another draft
alternative) saved, the date shows 1 Production and 1 Ready to publish, and
revision 1 stays approved.

### Data

`Models\MarketingWorkflowRepository` installs eight site-scoped tables on
`init` while the bundle is on (schema version in
`fair_events_experimental_marketing_workflow_db_version`):
`fair_events_marketing_deliverables` (`owner_type` `event_date` and
`owner_id`), `…_alternatives`, `…_revisions`, `…_revision_media` (role,
position, attachment and SVG source per file), `…_publications` (one
active row per deliverable, superseded rows kept), `…_deliverable_members`
(name disclosures, as on assets), `…_revision_comments` and
`…_revision_verdicts` (one per team profile and revision). Owners implement
`Services\MarketingWorkflow\Owner`; `EventDateOwner` is the event-date
adapter.

Files are ordinary Media Library attachments: anyone with a file's direct
URL can open it, as described under [Image visibility](#image-visibility).
A file deleted from the Media Library stays recorded on its revision and
publication and reads as unavailable.

### Migration

Once per site, on `init` after the tables exist (completion recorded in
`fair_events_experimental_marketing_workflow_migration`), every legacy asset
is copied in, each in its own transaction and matched by its legacy ID. A
run that stops part-way continues on a later request; a repeated run adds
nothing. Legacy rows are kept.

- Each **marketing asset** becomes one deliverable (`image`, also when it
  has text only) with one alternative and revision 1, keeping its label,
  text, text format, usage days, schedule link, SVG source, member links
  with their name disclosures, and list position. An asset in an **open
  review request** (one with at least one unrevoked invitation, whether or
  not Team Members is on) lands in Production. Every other asset, text-only
  ones and ones whose image was deleted included, is published as a
  **legacy import** with no recorded approver.
- Each **production video** becomes a `video` deliverable whose revisions
  follow its legacy revisions; each **still** becomes an `image`
  deliverable that keeps its link to the marketing version it came from
  (`source_deliverable_id`). Production assets are never published.
- **Comments and verdicts** move with their revision (marketing `love` and
  `dislike` become `approve` and `reject`). Review requests, invitations and
  personal links stay where they are and keep working.

#### Cutover

The same run then moves the review and public pages onto the workflow
(#2733); the option records `1` after the copy and `2` after the cutover,
so a site that ran only the copy finishes on its next request:

- A copied marketing asset that was never published because it was in an
  open review request at copy time, and whose request has closed since, is
  published as a legacy import of its latest revision, as the public page
  showed it before. Assets still in an open request stay in Production and
  **leave the public collaborator page** until an organizer moves them to
  Ready to publish.
- Each earlier review request gets the revisions its assets became: a
  marketing asset's revision current when the request was made, every
  revision of a production video, a still's revision. Its personal links
  keep working on the revision review.
- After the cutover, feedback is no longer copied from the legacy tables,
  and a verdict given on a revision replaces a copied legacy one.

### Mirroring

The Studio and production asset routes stay the source of truth for
legacy assets and the workflow follows them, inside the same transaction
(a failed copy fails the save with nothing changed):

- A **create** through the marketing asset API (the Studio contract above,
  `request_id` retries included) adds a deliverable, published and approved
  by the caller unless the asset is already in an open review request.
- An **update** with other files adds a revision; on a published asset it
  also replaces the publication with a new approval, as the public page
  shows the new files. A text edit of a published asset updates the
  mirrored revision and also records a new approval (#2746), so a
  [publication record](#publication-records-2746) keeps the words that were
  published. A usage-day edit changes the publication in place.
- A **delete** removes the deliverable with its history. Deleting a copied
  deliverable through the workflow API goes the other way: it deletes the
  legacy asset through its own service, with the same cleanup.
- Production uploads, revisions and renames are copied likewise (and,
  before the [cutover](#cutover), legacy comments and verdicts). Lifecycle
  cleanup (a deleted date, attachment, team link or schedule entry) applies
  to the workflow too.

### REST

Organizers (the [authentication](#authentication) of the asset routes), in
`fair-events/v1` under
`/event-dates/{event_date_id}/marketing-deliverables`, registered only while
the bundle is on. Nothing here is public: the public page reads the
active publications through its own [API](#public-api).

| Route                                                       | Methods | Notes                                                                                                                                      |
| ----------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `` (collection)                                             | GET     | `{ items, counts: { production, ready_to_publish }, unpublished, recording }`, in list order.                                                                      |
| `` (collection)                                             | POST    | `kind`, `label`, optional `format`, `alternative_label`, `media`, `text`, `text_format`. 201 with the deliverable.                         |
| `/{deliverable_id}`                                         | GET     | One deliverable, with `publication_history`.                                                                                               |
| `/{deliverable_id}`                                         | PATCH   | `label`, `format`, `member_ids`, `publish_member_names`, `schedule_item_id`. See [Links](#links).                                          |
| `/{deliverable_id}`                                         | DELETE  | `{ deleted, previous }`. 409 `marketing_deliverable_published` while published. A copy deletes its legacy asset.                           |
| `/{deliverable_id}/alternatives`                            | POST    | Optional `label`, `media`, `text`, `text_format`. 201.                                                                                     |
| `/{deliverable_id}/alternatives/{alternative_id}/revisions` | POST    | `media`, optional `text`, `text_format`. 201. The same files, order and text as the latest revision is 400 `marketing_revision_unchanged`. |
| `/{deliverable_id}/publication`                             | PUT     | `revision_id`, optional `text` (default: the revision's), `text_format`, `use_from`, `use_to`. Records the approver and time.              |

`media` is an ordered list of `{ role, attachment_id, source_attachment_id }`:
role `image` for an image, `frame` for frames, `video` then `still` for a
video. An `image` deliverable has at most one image and may have none when
its text is readable (a text-only item); a revision with neither is 400
`marketing_revision_content_required`. Every file must be usable and readable by the user; an SVG source
passes the [SVG checks](#svg-sources). Errors are 400 `rest_invalid_param`
with `data.details.<field>.code` (`marketing_deliverable_kind_invalid`,
`marketing_deliverable_label_invalid`, `marketing_deliverable_format_invalid`,
`marketing_media_*`, `marketing_text_*`, `marketing_publication_*`,
`marketing_revision_content_required`), 404
`rest_event_date_not_found`, `marketing_deliverable_not_found` or
`marketing_alternative_not_found` (an ID of another date included), and 500
`marketing_deliverable_save_failed`.

A deliverable lists its `alternatives` with their `revisions` (number,
text, `media` with each file's availability, `feedback` with comments,
verdicts and counts), `phases` (`production`, `ready_to_publish`),
`members`, `legacy` (`{ source, id }` for a copied asset, else null) and its
active `publication` (text, days, the source revision's media,
`source: { alternative_id, revision_id, number }`, `approved_by`,
`approved_at`, `legacy_import`).

#### Links

`member_ids` (the complete list, at most 50 team profiles of the date),
`publish_member_names` (`true` to confirm that newly linked names become
public) and `schedule_item_id` (an item of the date's schedule, or `null`
to unlink) follow the rules of the asset fields, checked by the same code:
see [Publishing team member names](#publishing-team-member-names) for the
confirmation, and the asset errors for team and schedule problems. Only an
event date can be linked; another owner is 400
`marketing_deliverable_links_unavailable`. A malformed value is
`marketing_deliverable_members_invalid`,
`marketing_deliverable_too_many_members`,
`marketing_deliverable_publish_names_invalid` or
`marketing_deliverable_schedule_item_invalid`. On a copied marketing asset,
the label and links are written to the legacy asset, so the public page and
the Studio API see them.

### Marketing tab (#2733)

The Marketing tab of Manage Event keeps the private
[image brief](#image-brief) on top, then two sections on the workflow API:

- **Production** lists every deliverable with work in progress. **New
  deliverable** asks what is being made (a single image, a text, or both;
  ordered frames; or a video with its stills), its name, optional format
  and alternative name, files from the Media Library (each image with an
  optional SVG source), and the accompanying text, plain or HTML. Each
  alternative shows its latest revision, its feedback and its earlier
  revisions. **New revision** starts from the latest one; **Add
  alternative** starts a different design. Frames and stills can be
  reordered. **Feedback requests** sit below: **Request feedback** offers
  the latest revision of every alternative, named "Poster, revision 2" (or
  "Poster – Bold, revision 1"), and each request lists the revisions it
  covers and its personal links.
- **Move to Ready to publish** picks a revision, the text to publish and
  optional From and To days, and records the approval. **Ready to publish**
  shows each approved version: its fixed files, text and days, who
  approved it and when, the revision it came from and its review history.
  A newer revision is flagged, and **Update from a newer revision** records
  a new approval; **Edit text and dates** changes the active one. An item
  with nothing in Production offers **New revision** and **Add
  alternative** here, which put it in Production as well. Only these
  items are on the public page. Each card says whether this version was
  published; **Record publication** notes a channel, date, person and link,
  and **Publications** lists, corrects and removes them.
- **Edit details** sets the name, format, linked team members (with the
  public names confirmation) and the schedule item. **Delete** is offered
  until a deliverable is published, after a confirmation naming it.

The standalone Production tab is gone; `tab=production` links open the
Marketing tab. A published deliverable can't be deleted; a still can no
longer be added from a marketing version on this tab (the production
asset API still accepts `marketing_asset_id`).

## Revision uploads (#2691)

Event Content Studio and other clients can send every image of one
revision as one unit. Files may arrive in any order and after several
tries, but Production shows the revision only when all of them are there,
so it can be neither reviewed nor approved before that. Uploading never
publishes: the revision waits in Production until an organizer approves it.

### Detecting support

`GET {base}` answers `contract: 2` where this contract is available. While
the bundle is off, or on an earlier version of the plugin, it is a 404
`rest_no_route`: use the [production asset API](#production-assets) for
single stills there. The legacy routes are unchanged.

### Routes

In `fair-events-experimental/v2`, where `{base}` is one destination:

- `/event-dates/{event_date_id}/revision-uploads`
- `/marketing-occasions/{occasion_id}/revision-uploads`

An event date and an occasion with the same number are different
destinations. An upload ID is resolved inside the destination in the URL.
Occasion IDs come from `GET /fair-events/v1/marketing-occasions`.

| Route                                       | Methods | Notes                                                                                                                            |
| ------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `{base}`                                    | GET     | `contract`, `site_url`, `destination`, `can_upload`, `kind`, `max_frames`, `max_revision_number`, `files` limits, `retention_days`. |
| `{base}`                                    | POST    | Start an upload, or find the stored one. 201 new, 200 stored.                                                                    |
| `{base}/{upload_id}`                        | GET     | State of the upload and of each file.                                                                                            |
| `{base}/{upload_id}/files/{position}/{kind}` | POST    | Multipart field `file`. `kind` is `png` or `svg`; `position` starts at 1. A file that already arrived is confirmed, not stored again.      |
| `{base}/{upload_id}/complete`               | POST    | Save the revision. 201 when saved, 200 when it already was.                                                                      |

All of them need an organizer (the [authentication](#authentication) of the
asset routes). Writing also needs `upload_files`.

Start an upload with everything it will hold:

```json
{
	"deliverable": { "uuid": "0d0b…", "label": "Minifesti story" },
	"alternative": { "uuid": "5f1c…", "label": "" },
	"format": "instagram-story",
	"revision_number": 2,
	"frames": [
		{
			"png": { "filename": "minifesti-r02-frame-01.png", "sha256": "…", "bytes": 48213 },
			"svg": { "filename": "minifesti-r02-frame-01.svg", "sha256": "…", "bytes": 9120 }
		}
	]
}
```

- `deliverable` and `alternative` are each `{ "id" }` of a stored record, or
  `{ "uuid", "label" }` with a UUID the client generated and saved before
  sending. The records are created when the upload completes. Later
  requests may keep using the UUID.
- An existing deliverable must be of kind `frames` and of the same format.
  One without a format accepts any.
- `revision_number` is the client's own number, from 1. Numbers may be
  skipped, and an earlier one may arrive after a later one: it is listed at
  its number, and the highest number stays the latest.
- `frames` is in playback order, 1 to 30. Each has a PNG and an optional
  editable SVG, which passes the [SVG checks](#svg-sources). `sha256` and
  `bytes` describe the exact file; another file is refused with 400
  `marketing_revision_file_mismatch`.

The answer lists `missing_files`. Send those, then call `complete`. The
completed upload holds the `deliverable.id`, `alternative.id` and
`revision.id` of Production.

### Retries and conflicts

A revision is identified by its destination, alternative and number, and
its content by the ordered file hashes. Filenames and labels do not count.
After a lost response, repeat the same request:

| Stored upload                  | Same content         | Other content                                                                                                                                                         |
| ------------------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unfinished                     | 200, continue it     | 409 `marketing_revision_upload_unfinished`. Send `replace_unfinished: true` to replace it under a new upload ID. Files that still fit are kept.                        |
| Complete                       | 200 with its receipt | 409 `marketing_revision_conflict`. Revisions never change: use the next number.                                                                                      |
| None, but the number was taken | –                    | 409 `marketing_revision_exists`: an organizer saved that number in WordPress.                                                                                        |

Other answers: 409 `marketing_revision_upload_incomplete` (with
`data.missing`), `marketing_revision_upload_expired` and
`marketing_deliverable_deleted`; 503 `marketing_revision_upload_busy`
(retry); 400 `rest_invalid_param` with `data.details.<field>.code`; 404 for
an unknown destination, deliverable, alternative, upload or file.

### Storage and cleanup

`Models\MarketingRevisionUploadRepository` installs
`fair_events_marketing_revision_uploads` (one row per upload, kept as its
receipt) and `…_revision_upload_files` (one row per expected file), with
their schema version in
`fair_events_experimental_marketing_revision_uploads_db_version`. Nothing
existing is migrated.

Each file becomes a Media Library attachment when it arrives, so anyone
with its direct URL can open it, also while the upload is unfinished (see
[Image visibility](#image-visibility)). A daily job
(`fair_events_experimental_marketing_revision_uploads_cleanup`) expires
uploads left unfinished for 30 days: it deletes their files unless a
revision, publication or asset uses them, and keeps the receipt. Starting
the same upload again after that sends the files again. Deleting the event date or the
occasion deletes its uploads.

### Moving from the production asset API

Earlier stills stay where they are, each as its own deliverable. A client
moves by checking `GET {base}`, then sending whole revisions with their own
numbers. Sending an earlier sequence again creates a new `frames`
deliverable beside the stills; delete the stills when they are no longer
needed.

## Publication records (#2746)

An organizer, or the assignee of a [marketing task](./marketing-tasks.md),
notes where and when an approved version was published by hand. This is a
record only: it sends no messages and publishes nothing.

The `…_publications` table above holds organizer **approvals**. Records have
a table of their own, `fair_events_marketing_publication_records`
(`Models\MarketingPublicationRepository`, schema version in
`fair_events_experimental_marketing_publications_db_version`), so an approval
keeps its meaning. `Services\MarketingPublications` writes them.

### What counts as published

- A record belongs to one approved version: a revision **and** its text. An
  item is published while its current version has a record, on any channel.
  Drafts change nothing; approving another revision, or other text of the
  same revision, makes the item unpublished again. Earlier records stay.
- Approving the same revision and text again with other usage days is the
  same version. `content_id` on the approval row holds the first approval of
  that version, and records and tasks point at it.
- Status and counts are read from the records, so a correction or removal
  applies at once.

### What a record keeps

The channel (`instagram-post`, `instagram-story`, `whatsapp-status`,
`whatsapp-group`, `other`), date (site-local, not in the future), publisher's
name, optional http(s) link, the task it came from, and a snapshot: names of
the item and its event date or occasion, revision number, text, and each
file's role, order, attachment ID and file name. Only the channel, date,
publisher and link can be corrected.

Deleting the item, event date, occasion or a file deletes no record. A
deleted file reads as unavailable in its place, with its file name. The
history is on Marketing → **Publication history**
(`admin.php?page=fair-events-marketing&view=publications`).

### REST

Organizers only, while the bundle is on:

| Route (`/fair-events/v1`)                                                     | Methods            | Notes                                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `…/marketing-deliverables/{deliverable_id}/publication-records` (both owners) | POST               | `approval_id` (a current or earlier publication of the item), `channel`, `published_on`, `published_by`, optional `url`. 201. |
| `/marketing-publications`                                                     | GET                | `page`, `per_page` (1–100). `{ items, total, recording }`, latest first.                                                     |
| `/marketing-publications/{id}`                                                | GET, PATCH, DELETE | PATCH takes `channel`, `published_on`, `published_by`, `url`.                                                                |

Each deliverable also lists its own `publication_records`; `current` marks
those of the approved version.

## Marketing occasions (#2719)

> Since #2745 occasions use Production and Ready to publish; see
> [Occasions on Production and Ready to publish](#occasions-on-production-and-ready-to-publish-2745).
> The asset editor below remains only for an occasion whose import has not
> finished.

The **Occasions** section of the Marketing overview keeps promotional text and
images for **occasions** that are not events, such as a summer promotion or a
website launch. Event assets stay in the Marketing tab of Manage Event, with
their own tables, API and public links; nothing about them changes, and
occasion assets never appear on public event pages or listings.

- **Organizers** create and rename named occasions, assign team members to
  them (Team Members directory), and add, edit, copy, download and delete
  text and image assets. The page shows which assigned profiles have a linked
  WordPress account. Text is `plain` or `html` (sanitized with
  `MarketingAssetHtml`, as for event assets). An asset needs a label and text
  or an image. Drafts stay in the form when saving fails.
- **Team members** open the occasion's private link,
  `?fair_marketing_occasion={id}`, signed in. Their account must be linked to a
  profile (`TeamMemberRepository::find_by_user()`) that is assigned to that
  occasion; then they can read it, copy its text and download its images, and
  nothing else. Signed-out visitors are sent to log in; the page is `noindex`
  and uncached. There are no anonymous links and no public listing.
- **Access is re-checked on every page, API and image request.** Removing an
  assignment, deleting a profile or unlinking its account ends access on the
  next request. Copying an image URL does not keep access: the image route is
  authenticated and answers `Cache-Control: no-store`.
- **Team Members off:** organizers keep full access and stored assignments are
  kept; member access is suspended until the bundle is on again. **Marketing
  Assets off:** the menu, page and routes are unavailable (404); every stored
  occasion, asset and image is kept and returns when it is turned on.

### Data

Three site-scoped tables, installed by `Models\MarketingOccasionRepository`
on `init` while the bundle is on (`fair_events_experimental_marketing_occasions_db_version`):
`fair_events_marketing_occasions`, `fair_events_marketing_occasion_assets` (one
row per asset, with the image bytes in `image_data`, never in list reads) and
`fair_events_marketing_occasion_members` (unique on `(occasion_id, member_id)`).

### Images

Raster images only (JPEG, PNG, GIF, WebP), checked by content, at most
**2 MiB** each. An image is saved in the same statement as the asset's other
fields, so a refused or failed replacement leaves the current image in place.

### REST (`/fair-events/v1/marketing-occasions`)

| Route                                   | Who                                             |
| --------------------------------------- | ----------------------------------------------- |
| `GET`, `POST /`                         | organizers (`manage_options`)                   |
| `GET /{id}`                             | organizers; assigned signed-in members          |
| `PUT`/`PATCH`, `DELETE /{id}`           | organizers; body `name`, `member_ids`           |
| `POST /{id}/assets`                     | organizers; images also need `upload_files`     |
| `GET`, `DELETE /{id}/assets/{asset_id}` | read: as `GET /{id}`; delete: organizers        |
| `POST /{id}/assets/{asset_id}`          | organizers; multipart `image` or `remove_image` |
| `GET /{id}/assets/{asset_id}/image`     | as `GET /{id}`; `download=1` for an attachment  |

Anonymous requests get 401, other users 403, and an asset ID outside the
occasion in the URL is a 404. Updates are `POST` because PHP reads multipart
bodies only on `POST`. Fetch images through `apiFetch` with `parse: false`
and read the blob.

## Occasions on Production and Ready to publish (#2745)

New occasions start on the same workflow as event dates (`workflow = 1` on
the occasion row, occasions DB 2): the occasion page shows the private
image brief, Production, feedback requests and Ready to publish with the
components of the Marketing tab (`owner.js` → `occasionOwner( id )`).
Deliverables are stored with `owner_type = 'occasion'`, `owner_id` = the
occasion ID. Occasions have no schedule items and no member links per
deliverable; the occasion's assignment is the team.

### REST

| Route                                                                                    | Who                                    |
| ---------------------------------------------------------------------------------------- | -------------------------------------- |
| `/fair-events/v1/marketing-occasions/{id}/marketing-deliverables` (and the same subroutes as event dates) | organizers                 |
| `GET …/marketing-deliverables/options`, `POST …/marketing-deliverables/sources`          | organizers (`upload_files` for sources) |
| `GET`, `POST /fair-events-experimental/v1/marketing-occasions/{id}/image-brief`          | organizers: browser session or application password |
| `GET`, `POST /fair-events/v1/marketing-occasions/{id}/marketing-reviews`, `POST …/invitations/{invitation_id}/revoke` | organizers |
| `GET /fair-events/v1/marketing-occasions/{id}/marketing-review`, `POST …/revisions/{revision_id}/comments`, `PUT …/revisions/{revision_id}/verdict` | signed-in members named in an active request |

`PUT …/{deliverable_id}/publication` on an occasion also takes
`{ publication_id, media }` to replace the files of the Ready to publish
item (#2808). `publication_id` is the active publication the edit started
from; `media` follows the rules of a revision, and an image item may drop its
image when its published text is readable. In one transaction the files become
the next revision of the approved alternative, and that revision is published
with the same text, format and usage days, approved by the caller. Like every
approval it settles the revisions saved before it, so pending Production work
on the deliverable moves to the history; earlier revisions, approvals and
feedback are kept. The same files in the same order change nothing (200).
Errors: 400 `marketing_publication_id_invalid` and the media errors above, and
409 `marketing_publication_changed` when another publication is active.
**Edit media** on the Ready to publish card uses it; event dates don't offer
it.

Workflow routes on an occasion that is still on the asset editor answer 409
`marketing_occasion_not_migrated`; legacy asset writes on a switched
occasion answer 409 `marketing_occasion_on_workflow`. The image brief
response is `{ occasion_id, image_brief, max_length }`, `no-store`, with
the same normalizing and errors as an event date's.

### Team page and reviews

- `?fair_marketing_occasion={id}` (`GET /marketing-occasions/{id}` for
  members) returns `items`: the Ready to publish versions only, shaped like
  the public event page's items (Media Library URLs, stills and frames in
  order). Briefs, drafts and review history are never included. The page
  stays signed-in only, `noindex` and uncached.
- Reviews are signed in only, with no personal links. A request names
  revisions of the occasion and assigned members whose profile has a linked
  account (`owner_type = 'occasion'` on `fair_events_marketing_reviews`,
  reviews DB 4; `event_date_id` holds the owner ID). The review page is
  `?fair_marketing_occasion_review={id}`; signed-out visitors are sent to log
  in. Every read and write rechecks the profile, the assignment, the
  request's invitation and that the revision belongs to the request: the
  member sees only the revisions of their active requests. Removing the
  assignment or the request ends access on the next request.
- Event review links and event IDs are unaffected: every event lookup is
  filtered to `owner_type = 'event_date'`, so an occasion and an event date
  with the same ID never share work or requests.

### Migration

`Services\MarketingWorkflow\OccasionMigration` runs on `init` (priority 7)
while the bundle is on, under a MySQL `GET_LOCK`, for each occasion with
`workflow = 0`:

1. Outside a transaction, each legacy image is copied to the Media Library
   (`wp_upload_bits`), its SHA-256 is checked against the stored bytes, and
   the attachment is tagged (`_fair_events_occasion_asset_id`,
   `_fair_events_occasion_image_sha256`). A retry reuses a tagged attachment
   whose file still matches.
2. In one transaction, with the occasion row locked (`FOR UPDATE`, which
   also serializes with legacy asset writes), each asset without a mapped
   deliverable becomes one single-image deliverable (`legacy` source
   `occasion`, legacy ID = asset ID) with revision 1 and a Ready to publish
   item marked as imported without an approval; then `workflow = 1`.
3. Any failure rolls back; the occasion stays on its legacy page and the
   next request retries.

The legacy rows and bytes are kept, so the old image route keeps working
under its access check. **Migrated images become ordinary Media Library
files: anyone with a file's URL can open it**, like other marketing work.
Deleting an occasion deletes its deliverables and review requests and keeps
the Media Library files.

