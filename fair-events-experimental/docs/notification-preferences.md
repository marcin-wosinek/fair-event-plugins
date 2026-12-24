# Team member notification preferences

Part of the `team-members` bundle (#2608). A team member chooses, through a
private link and without a WordPress account, on which channels and in which
hour they are reminded to share a feed's events. Administrators plan the
reminders on a date in Event notifications. Everything is off until the
member turns it on; adding a profile sends nothing.

## The private link

Fair Events → Team members → a member (`&member_id={ID}`) → **Notifications**
creates, copies, shares and replaces it. The address is
`/?fair_notification_preferences=link#{token}`. The token is in the fragment,
so it never reaches server logs or referrers; the page sends it in the
`X-Fair-Notification-Preferences-Token` header.

The token is a `SignedLinkToken` of the member ID, the link's random
generation and its expiry, 90 days after creation. Replacing the link changes
the generation, so the old one stops at once, also in a form that is already
open. Every read and save checks the token and takes the member from it.
Missing, invalid, expired and replaced links all get the same 403. Answers are
never cached.

## Channels

| Channel  | Ready when                                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email    | the profile has a valid address                                                                                                                             |
| WhatsApp | the connection is validated, the member agreed to messages at their current number from the current sender, and the reminder's template opens the feed's link |
| Telegram | a bot is connected and the member confirmed their account                                                                                                   |

Changing the phone number or the WhatsApp sender removes the consent, as does
answering STOP (see [WHATSAPP.md](../WHATSAPP.md#incoming-messages)).

### Telegram

An administrator connects a bot under the list in Team members. Use a bot
only for this: a bot has one webhook. The token is stored encrypted and never
returned. The site must be reachable by HTTPS for members to connect;
**Check connection** reads the state from Telegram.

A member's **Connect Telegram** link works once, for 15 minutes, and only a
digest of its challenge is stored. After they press Start in a private chat,
the page shows the account and they confirm it. Another bot drops every
connected account.

## Reminders on a date

One waiting reminder per event feed, edited under the feed in Event
notifications; WhatsApp can be off. `DatedReminderDispatcher` runs every five
minutes on the `fair_events_experimental_dated_reminders` event:

- It is sent in the member's hour (site time zone) on or after its date. With
  09:00, a run at 09:30 still sends and one at 10:00 waits for the next day.
  The hour is read at every run, so a changed hour applies at once.
- An hour skipped by a clock change moves to the next one that exists, and of
  a repeated hour only the first counts.
- Each channel is claimed in the database before it is contacted, and the
  reminder, preferences and consent are read again after that.
- Only a confirmed, temporary refusal is tried again, on that channel only,
  up to 24 times. An accepted, unconfirmed or interrupted send is never
  repeated.
- It ends when every ready channel has a final result. While none is ready it
  waits. Finished reminders are kept for 90 days.

Saving one for a feed with an enabled weekly reminder asks to replace it: the
weekly one is turned off, and a week it already covered is refused.

Timely delivery needs a server cron job; see
[DEPLOYMENT.md § Server-triggered WP-Cron](../../DEPLOYMENT.md#server-triggered-wp-cron).

## Data

Tables `fair_events_member_notifications` (preferences and link),
`fair_events_dated_reminders` and `fair_events_dated_reminder_sends` (one row
per reminder and channel), installed by `MemberNotifications\Storage`.
Deleting a member deletes their preferences and cancels their waiting
reminders. Turning the bundle off or deactivating the plugin keeps the data.
