# Payment notifications

Fair Payments Connector can announce every paid transaction in a Telegram chat
or channel, or by email. Each notification route sends either immediately or
as an hourly, daily or weekly digest. Useful as a live, mobile-friendly feed of
sales without logging into the WordPress admin.

## Setup

1. **Create a bot** (Telegram routes only). Open Telegram, message
   `@BotFather`, send `/newbot` and follow the prompts. BotFather replies with
   an **HTTP API token** that looks like `123456789:AAH...`. Keep it secret —
   anyone with the token can post as your bot.
2. **Get a chat ID.**
    - For a private DM to yourself: message `@userinfobot` — it replies with
      your numeric user ID.
    - For a group: add the bot to the group, then visit
      `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and look for
      `"chat":{"id":...}` after someone posts.
    - For a public channel: use `@channelname` directly (the bot must be an
      admin in the channel).
3. **Configure the plugin.** WP Admin → Fair Payments Connector →
   Notifications. Paste the bot token, click **Add route**, pick the channel,
   destination (chat ID or email address), frequency and whether to include
   personal information, then click **Save settings**.
4. **Test.** Click **Send test** on a route. The message arrives using sample
   data. If it doesn't, the inline notice reports the failure.

## Message format

The message format is fixed:

```
[TEST] <site domain>
<event title link>
<participant name link>
Group: <group>
Fee: <fee>
Ticket: Regular
Activities: Activity A, Activity B
Discounts: Early bird -10%
Total: 10.00 EUR
```

`[TEST]` appears only for Mollie test-mode transactions. Lines whose value is
empty are left out, so an event signup shows ticket, activity and discount
lines, and a membership fee shows group and fee lines. An hourly or weekly
digest starts with the number of sales and the totals per currency, followed by
each sale.

## Daily reports

A daily route sends the previous day's payments at 08:00 in the site timezone
(**Settings → General**), by email and Telegram alike. Editing a route or
updating the plugin doesn't change the time. A day without payments sends
nothing.

The report must be triggered by the server to arrive on time on a site with few
visitors; see
[DEPLOYMENT.md § Server-triggered WP-Cron](../DEPLOYMENT.md#server-triggered-wp-cron).

**Catch-up.** If a run is missed or sending fails, the payments stay queued and
go out at the next five-minute check. The email subject or Telegram heading then
says it is a catch-up report and which dates it covers. Each overdue day has its
own count and totals, and the regular report follows in its own section. Before
08:00 only the overdue days are sent; yesterday's report keeps its time.

**Long Telegram reports.** Telegram accepts 4,096 characters per message. A
longer report leaves out the individual payments and keeps every day's count and
totals. If that is still too long, it is sent as numbered messages.

### Reports on hold

When a send ends without a clear answer (a timeout, or a server that stopped
midway), the report may or may not have arrived. It is put on hold instead of
being sent twice, and a line is written to the PHP error log. Later reports are
not affected. Check the mailbox or chat, then decide:

```bash
wp fair-payments-connector reports list
wp fair-payments-connector reports retry <report>      # it never arrived
wp fair-payments-connector reports mark-sent <report>  # it did arrive
```

For a report sent as several messages, `message` shows which ones are on hold,
and only those are sent again.

## Personal information

Each route has an **Include PII** toggle, on by default. When it is off, the
participant's name is shortened to first name and surname initial (for
example, `Jane D.`) and the email address is never included — useful if the
channel has wider visibility than the admin team.

## How it works

The plugin subscribes to the `fair_payment_paid` action. Immediate routes are
sent through `wp_schedule_single_event`, so the Mollie webhook returns
immediately and is never blocked by Telegram or mail latency. Digest routes
store each sale in the `fair_payment_notification_queue` table. Recurring WP-Cron
events claim and send them, retrying failed sends on the next run: one each for
hourly and weekly digests, and a five-minute check for daily reports. The
messages of a split report are kept in `fair_payment_notification_parts`.

Other plugins can enrich the message context by hooking the
`fair_payment_notification_context` filter (see fair-audience for an example).

## Moving from Fair Payments Connector Experimental

Notifications used to live in Fair Payments Connector Experimental. Routes, the
bot token and queued digest sales carry over unchanged. While both plugins are
active, only one of them runs notifications: an experimental release from
before the move keeps them until it is updated or deactivated; after that,
Fair Payments Connector takes over. The fixed 08:00 delivery, catch-up reports
and holds start only then: an older experimental release keeps sending daily
digests on its own schedule.
