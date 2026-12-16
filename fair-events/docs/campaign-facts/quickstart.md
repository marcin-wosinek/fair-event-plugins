# Campaign facts API quickstart

Fair Events answers read-only requests for the facts of one event
occurrence: its title, dates and times, venue and linked article text, and,
in the complete variant, its programme, booking options, team and images.
Campaign tools such as Event Content Studio use these facts to prepare
promotion material.

The contract is [`openapi.v1.json`](./openapi.v1.json) (OpenAPI 3.1), next
to this file. This guide gets you from a site URL and an account to a first
successful request.

## Pin the contract to the installed release

The contract ships with the plugin and changes with it. Read the version of
Fair Events in **Plugins** on the site, then load the contract from the Git
tag of that release:

```text
https://raw.githubusercontent.com/marcin-wosinek/fair-event-plugins/fair-events@<version>/fair-events/docs/campaign-facts/openapi.v1.json
```

It is also inside the installed plugin, at
`wp-content/plugins/fair-events/docs/campaign-facts/openapi.v1.json`.
`info.version` is the contract version; it changes only when the contract
does, independently of the plugin version.

## 1. Create an Application Password

Use a WordPress account that can **edit posts** (Contributor or above). For
the complete variant, the account must also be able to edit the event's
page: an Editor or Administrator, or the page's author.

1. Sign in as that user and open **Users → Profile**.
2. Under **Application Passwords**, enter a name such as
   `Campaign tool` and select **Add New Application Password**.
3. Copy the password. WordPress shows it once. It has spaces, which are
   part of it; keep them or remove them, both work.

WordPress offers Application Passwords only on HTTPS sites (or with
`WP_ENVIRONMENT_TYPE` set to `local`). Never send one over plain HTTP. To
revoke access later, revoke the password on the same screen; the account's
own password keeps working.

## 2. Find the REST API root

Every route lives under the site's REST API root. Ask the site for it:

```bash
curl -sI https://example.org/ | grep -i 'rel="https://api.w.org/"'
```

```text
link: <https://example.org/wp-json/>; rel="https://api.w.org/"
```

- **Pretty permalinks:** `https://example.org/wp-json/`.
- **WordPress in a subdirectory:** the subdirectory is part of the root,
  for example `https://example.org/events/wp-json/`.
- **Plain permalinks** (Settings → Permalinks → Plain): the header says
  `https://example.org/?rest_route=/`. Append the route to `rest_route`,
  as in `https://example.org/?rest_route=/fair-events/v1/event-dates/140/campaign-facts`.

The examples below set the root once:

```bash
WP_API='https://example.org/wp-json'
WP_USER='campaign-bot'
WP_APP_PASSWORD='abcd efgh ijkl mnop qrst uvwx'
```

## 3. Make the first request

```bash
curl -s --fail-with-body \
  -u "${WP_USER}:${WP_APP_PASSWORD}" \
  "$WP_API/fair-events/v1/event-dates/140/campaign-facts"
```

A 200 returns the occurrence's facts, as in the contract's
`getCampaignFacts` example. A 401 means WordPress didn't accept the
credentials: check the user name, that you send the Application Password
(the account's own login password is refused), and that the request uses
HTTPS. Some hosts strip the `Authorization` header; WordPress's
[authentication guide](https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/)
covers that case. A 403 means the account can't edit posts.

Without credentials, read the public facts of a published occurrence:

```bash
curl -s "$WP_API/fair-events/v1/event-dates/140/public-campaign-facts"
```

## 4. Select an occurrence

Every route takes an **occurrence ID**, the `id` of an event date. Find it
with the event-date API, which needs the same account:

```bash
# Single events and series whose title contains "Rock".
curl -s -u "${WP_USER}:${WP_APP_PASSWORD}" \
  "$WP_API/fair-events/v1/event-dates?search=Rock&per_page=20" \
  | jq '.[] | {id, title, occurrence_type, start_date, event_id}'
```

`occurrence_type` is `single` for a one-off event and `master` for a
series. A series' later dates are **generated occurrences** with their own
IDs. List them by the event's WordPress post ID (`event_id` above) and pick
the date you want:

```bash
curl -s -u "${WP_USER}:${WP_APP_PASSWORD}" \
  "$WP_API/fair-events/v1/event-dates?event_id=812" \
  | jq '.[] | select(.start_date == "2037-03-11") | .id'
```

The same event has several IDs. Use the right one in each place:

| ID                   | Where you see it                                                   | What it is                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Occurrence ID        | `id` in the event-date list; `eventDateId` in every response       | One date of the event. The path parameter of every campaign-facts route.                                                                                         |
| WordPress post ID    | `event_id` in the event-date list; `linkedSections[].sourcePostId` | The event's page or an article about it. Never a campaign-facts path parameter.                                                                                  |
| Schedule owner ID    | `scheduleEventDateId`; `booking.configEventDateId`                 | The event date that owns the programme, team and ticket configuration: the series' master date for a generated occurrence, otherwise the occurrence itself. |
| Record `sourceId`s   | `venues[]`, `schedule.items[]`, `team.members[]`, `media[]`         | The site's own record IDs. Cross-references use the prefixed `id` (`venue:7`, `schedule-item:41`, `team-member:9`, `media:52`).                                 |

## 5. Choose a variant

| Variant                                    | Access                                                                    | Use it for                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `…/event-dates/{id}/campaign-facts`        | `edit_posts`                                                              | Title, timing, status, venue and the linked article sections the account may read, including drafts.         |
| `…/event-dates/{id}/public-campaign-facts` | Anonymous; published occurrences only                                     | Facts you may show publicly. A draft answers 404, exactly like a missing ID.                                  |
| `…/event-dates/{id}/campaign-facts/complete` | `edit_posts` and `edit_post` on the event page; Fair Events Experimental | One coherent snapshot with the programme, booking options, team, images and the private image brief.          |

The complete variant needs Fair Events Experimental with **Team members**
and **Event images** turned on (Fair Events → Settings → Experimental).
While either is off, it answers 409
`fair_events_campaign_facts_features_unavailable` and lists the missing
features. Turned on but empty is a 200 with empty lists. Its responses
carry `Cache-Control: no-store`; don't cache them.

```bash
curl -s --fail-with-body -u "${WP_USER}:${WP_APP_PASSWORD}" \
  "$WP_API/fair-events/v1/event-dates/815/campaign-facts/complete"
```

## Reading the data

### Dates, times and time zones

- `event.timing` holds local calendar dates (`YYYY-MM-DD`, inclusive) and
  wall-clock times (`HH:MM:SS`) in `event.timing.timezone`, the site time
  zone from Settings → General. It is an IANA name such as
  `Europe/Madrid`, or a fixed offset such as `+02:00` when the site is set
  to a UTC offset. A fixed offset never changes for daylight saving.
- **All-day** occurrences have `allDay: true` and both times `null`.
- **Undated** records have every date and time `null` and
  `allDay: false`. An end time may be `null` while the start time is set.
- Programme times (`startsAtLocal`, `endsAtLocal`) and sale windows are
  naive `YYYY-MM-DDTHH:MM:SS` values, already moved to the selected
  occurrence's date. Resolve programme times in `event.timing.timezone` and
  sale windows in `booking.salesTimezone`. A local time that falls in a
  daylight-saving gap or overlap has no single instant: report it rather
  than guess an offset.
- Sale windows are half-open: `endsAtLocal` is the first moment off sale.

### Missing values

- Every documented field is always present. A field without a value is
  `null`; an empty list is `[]`; focal regions without entries are `{}`.
- `event.contentLanguage`, `event.urls.booking` and programme `languages`
  are reserved and always `null`. Programme `description` and `location`
  were retired and are always `null`; programme copy comes from linked
  article sections instead.
- A price of `0` is free. A price of `null` is not on sale in that period,
  never free.
- Data that exists but can't be used (a missing title, an inconsistent
  date, a broken reference) is an error response, never a `null` or empty
  value. Missing optional data is `null`.

### What controls the returned data

| Setting or permission                                     | Effect                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Event publication status                                   | Drafts, including generated occurrences of a draft series, are 404 on the public variant.                                                    |
| Event page visibility                                      | On the public variant, `event.urls.event` is `null` unless the page is published, publicly viewable and has no password.                     |
| Article status and the account's `edit_post`               | Authenticated variants read published public articles plus drafts and private or protected articles the account can edit. The public variant reads published, public articles only. |
| **Show this link in public campaign facts** (Group block)   | Team-member sections appear on the public variant only when the article's Group allows it.                                                   |
| Programme enabled (Manage Event → Schedule)                 | The public variant links sections only to programme items while the programme is enabled. Authenticated variants always do.                  |
| Team members (Fair Events Experimental)                     | Needed for team-member sections and for the complete variant.                                                                                 |
| Event images (Fair Events Experimental)                     | Needed for the complete variant's `mediaIds`, `focalRegions` and `media`.                                                                     |
| Payment currency (Fair Payments Connector settings)         | `booking.currency`, `EUR` by default.                                                                                                         |

Online joining links, the external display URL and the occurrence's
free-text address are never returned. Team contact details and the
private image brief stay out of the base and public variants.

### Images and marketing assets

The complete variant's images are the event's and programme items'
**Event images** lists, in the organizer's order, with their focal regions.
Marketing work (Production items and Ready to publish revisions in the
event's **Marketing** tab) is a separate API and never appears in campaign
facts; see Fair Events Experimental's `docs/marketing-assets.md`.

## Errors and retries

Errors use WordPress's REST format. Branch on `code`; `message` is
translated into the site language.

```json
{
	"code": "rest_event_date_not_found",
	"message": "Event date not found.",
	"data": { "status": 404 }
}
```

| Status | Retry?                    | Meaning                                                                                                                                   |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 401    | After fixing credentials  | Not signed in.                                                                                                                            |
| 403    | No                        | The account lacks the required capability.                                                                                                |
| 404    | No                        | No such occurrence, or not published on the public variant.                                                                               |
| 409    | Only if `data.retryable`  | `…_inconsistent`: the event changed during the read, retry. `…_features_unavailable`: turn on the features listed in `data.features`.     |
| 422    | No                        | The event's data is unusable (for example no title); fix it in WordPress.                                                                 |
| 500    | Yes, a few times          | A failed query or a broken reference. If it persists, the event's data needs fixing.                                                      |
| 503    | Only if `data.retryable`  | The complete snapshot couldn't be read consistently. `data.reason` says why.                                                             |

The contract lists each code per variant.
