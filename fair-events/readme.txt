=== Fair Events ===
Contributors: marcinwosinek
Tags: events, calendar, recurring events, tickets, gutenberg
Requires at least: 7.0
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 2.7.0
License: GPLv3 or later
License URI: https://www.gnu.org/licenses/gpl-3.0.html
Text Domain: fair-events
Domain Path: /languages

Recurring events, venues, calendars, ticket configuration and signup, with paid ticket checkout through Mollie.

== Description ==

Fair Events provides event publishing, calendars, ticket configuration and signup for WordPress. Create events with real start and end dates, repeat them weekly or on hand-picked dates, show them in a responsive monthly calendar, and let visitors sign up or buy tickets — all with native Gutenberg blocks that inherit your theme's styling.

**Fair pricing, no subscription:** The plugin is free to install and every feature is included — there is no premium version. Publishing events and taking free signups costs nothing, ever. When you sell paid tickets, whether Fair Events or [Fair Payments Connector](https://wordpress.org/plugins/fair-payments-connector/) handles the payment, a flat 2% integration fee is collected automatically in the payment flow, with no monthly cap. The integration fee is waived through 28 February 2027, and the 2% rate starts on 1 March 2027. After the waiver: sell nothing, pay €0; sell €200 in tickets, pay €4. Mollie's processing fees apply separately. See [fair-event-plugins.com](https://fair-event-plugins.com/) for details.

**Key Features:**

* **Real Event Dates:** Start, end, and all-day events, always displayed in your site's date and time format
* **Recurring Events:** Weekly rules or manually picked dates, with per-occurrence edits and cancellations that don't break the series
* **Ticket Configuration and Signup:** Ticket types, sale periods, scheduled prices, pay-what-you-can pricing, ticket and activity capacity, and activity options. Free signup is included; paid checkout and refunds run through Mollie (see "Payments with and without Fair Payments Connector")
* **Signup Administration:** Manage signups, edit tickets and answers, allocate activities, and export signup data
* **Venues and Event Copies:** Reuse venues with addresses, coordinates and map links; copy events with adjusted dates and ticket configuration
* **Weekly Event Notifications:** Post the week's events to Telegram chats and channels, email them to one address of your choice and, with Fair Audience, to your subscribers — each channel on its own schedule, with previews, test sends and delivery status
* **Suite Integrations:** Event statistics require Fair Audience; event budgets require Fair Finance; multilingual event links and activity options integrate with Polylang
* **Responsive Calendar:** Monthly grid with category filtering that collapses gracefully on mobile
* **Add to Calendar & iCal:** Visitors save events to Google, Apple, or Outlook; your site exposes an iCal feed
* **Organizer Dashboard:** An admin calendar, a filterable list of all events, and a Manage Event page that gathers details, dates, and tickets in one place
* **Theme-Friendly:** Events use your theme's templates; blocks are server-rendered and SEO-friendly
* **Fair Pricing Model:** No premium tiers or hidden features - everything is included

**Available Blocks:**

* 📅 **Events Calendar** - Monthly grid with category filtering
* 📋 **Events List** - Filterable list of upcoming or past events
* 🗓 **Events Week** - Seven-day overview of the current week
* ℹ️ **Event Info** - Date, time, and venue of a single event
* 🔁 **Other Sessions** - Upcoming sessions of a recurring event, each linking to its own page
* ⏰ **Event Dates** - Start and end times in your site's format
* 💶 **Event Prices** - Display configured ticket prices
* ➕ **Add to Calendar** - A core Button variation for saving events to personal calendars; the separate Fair Calendar Button plugin provides a standalone block
* 🎟 **Event Signup** - Signup and ticket purchase for an event date

The legacy Get Tickets block remains compatible with saved content and renders through Event Signup. The Event Proposal form is currently unavailable, including with Fair Events Experimental active.

**Perfect For:**

* Community groups publishing a shared calendar
* Venues and clubs with weekly recurring events
* Conference and workshop organizers selling tickets
* Nonprofits and associations running free signups
* Any site builder who needs events without a subscription

Fair Events works on its own and grows with the rest of the suite: add [Fair Payments Connector](https://wordpress.org/plugins/fair-payments-connector/) to connect Mollie and for payments beyond tickets, Fair Audience for attendee management and mailing subscriptions, Fair Audience Experimental for scheduled event mailings, Fair Finance for event budgets, and [Fair Timetable](https://wordpress.org/plugins/fair-timetable/) for multi-track schedules.

= Payments with and without Fair Payments Connector =

Paid tickets are paid through Mollie. Whenever Fair Payments Connector is active, it handles every Mollie payment on the site, ticket payments included, and Fair Events confirms each purchase once it is paid. While the Connector is not active, Fair Events takes ticket payments itself with the Mollie connection stored on the site: one made earlier through the Connector or, with the Mollie connection feature switched on, one made in Settings → Payments. Both plugins use the same Mollie connection and the same payment records, so switching the Connector off or on keeps every payment, and the Connector finishes payments Fair Events started.

Work without Fair Payments Connector:

* Event ticket checkout and refunds
* Event statistics, revenue, purchase history and sales summaries
* Fair Finance budgets, financial entries and event budgets

Require Fair Payments Connector:

* The Simple Payment block
* Online group fee payments (Fair Audience Experimental)
* Payment reconciliation in Fair Finance: matching Mollie payments to financial entries
* Fair Payments Connector Experimental features, such as connected-site transaction imports

= Event notifications =

Fair Events → Event notifications is the one place to manage weekly event notifications. Each channel has its own on/off switch, choice of events, weekday, time, choice of week, save button, preview, test and delivery status, so one channel never changes or blocks another.

* **Telegram** posts the week's events to the chats and channels you list. It needs only Fair Events and a bot token. A test posts to the saved chats.
* **Bulk email** sends the week's events to your subscribers. It needs Fair Audience, which decides who receives it (participants who agreed to marketing emails and did not opt out of the weekly summary), adds each recipient's unsubscribe link and sends the email. A test goes to your own address only.
* **Individual email** sends the week's events to one email address you type in, such as your own inbox or a shared mailbox. It needs only Fair Events: no Fair Audience, no Fair Events Experimental and no event source.

Telegram and bulk email list the events of an event source. Event sources are created with Fair Events Experimental; existing sources keep working without it. Individual email can also list all published local events, with no event source at all.

**Individual email setup.**

1. Open Fair Events → Event notifications. Under Individual email enter the address in "Send to". Exactly one address is accepted; it does not have to belong to a WordPress user or a participant, and a list of addresses is refused rather than shortened.
2. Choose the events to include — "All published local events" or one of your event sources — and the weekday, time and week. Weeks run from Monday to Sunday, in the site's timezone. Drafts and private events are never included.
3. Optionally edit the subject (`{week_start}` and `{week_end}` insert the week's dates) and the text above and below the list of events.
4. Save, then use "Preview next email" and "Send test email". Both use the saved settings and name the address they are for. The test goes to that address only, works while the weekly email is off, does not count as the week's send and does not move the next one.
5. Turn on "Email the weekly summary to this address" and save. The channel starts off and cannot be turned on without a valid address.

*What the email looks like.* The email has the same layout and content as Fair Audience's weekly email to subscribers: the site name as a header, your text above the events, the events grouped by day with their time (or "All day") and a link to their page, your text below, a sign-off and the site name in the footer. Events from other websites say where they come from, for example "(by example.com)". Because the email goes to an address rather than a participant, it has no greeting by name and no link to manage subscription preferences. The layout narrows to fit phone screens.

*Empty weeks.* By default no email is sent for a week without events, and the delivery status says so. Turn off "Skip the email when the week has no events" to receive an email that says no events are scheduled.

*Delivery status.* The section lists the next send and the recent ones, each with its week, address and outcome. "Handed over for delivery" means the site's mail system accepted the email; it does not confirm that it reached the inbox. A failed send is shown as failed and is not repeated automatically: at most one email is sent per week, also when the address or schedule changes afterwards. If the selected event source is deleted or disabled, nothing is sent and the section reports it instead of falling back to other events.

**Telegram setup.** Requires WordPress 7.0 or newer for the Connectors screen.

1. Create a bot with [@BotFather](https://core.telegram.org/bots/features#botfather) and copy its bot token.
2. Open Settings → Connectors, choose "Set up" on the Telegram connector, paste the token as the API key and save. A value that is not a bot token is refused and the saved token stays in place.
3. Add the bot to each chat or channel it should post to, with permission to post.
4. Open Fair Events → Event notifications. Under Telegram choose the event source, heading page, schedule and the chats or channels, then save.
5. Choose "Send test to the saved chats". Connectors only stores the token; the test is what confirms that Telegram accepts it and that the bot can post to each chat.

The token can also be supplied outside the database, as an environment variable or a PHP constant, both named `FAIR_EVENTS_EXPERIMENTAL_TELEGRAM_BOT_TOKEN` (the name is kept from Fair Events Experimental so existing configuration keeps working). The environment variable is used first, then the constant, then the token saved in Connectors. The page says which one is in use and never shows the token.

**Telegram ticket sales.** Each organizer can receive one Telegram message for each paid ticket purchase of its events, as soon as the payment is confirmed, or a daily or weekly digest of them. It uses the same bot token as the Telegram summaries (see Telegram setup). Every organizer starts switched off, so nothing is sent until you turn an organizer on.

1. Add the bot to a private chat or channel for each organizer, with permission to post.
2. Open the organizer's settings: Fair Events → Organizers and "Edit" the organizer when Fair Events Experimental's organizer management is on, otherwise Fair Events → Settings → Organizer for the sitewide organizer.
3. Under "Telegram ticket sales", enter the organizer's chat ID (such as `-1001234567890`) or `@channelname` and choose "Send test message". The test posts a labelled sample, with no sale or buyer, to the chat or channel in the field, even before it is saved and while the organizer is switched off; the result shows next to the field. One chat or channel per organizer. Only administrators can see or change these settings.
4. Turn on "Send this organizer's sales", choose how often, and save Telegram ticket sales. This switch is the only one: it turns both the organizer's immediate messages and its digests on or off.

Fair Events → Event notifications keeps "Recent ticket sale alerts", with each sale's outcome, and links to where the organizers are set up.

*Upgrading.* Sites that saved ticket sale alerts before the organizer switch became the only one keep sending as before. When the former sitewide "Send ticket sale alerts to Telegram" switch was off, every organizer is switched off, keeping its chat or channel and schedule; when it was on, each organizer keeps its own switch.

*Who receives a sale.* An event with no organizer of its own, and every date of such a series, goes to the sitewide organizer's chat. An event assigned to another organizer (with Fair Events Experimental's organizer management) goes only to that organizer's chat. When that organizer cannot be found — organizer management is off or the organizer was removed — the sale is skipped and shown as such; it is never sent to the sitewide organizer's chat instead.

*What is sent.* The event, its dates, each ticket type with its quantity, and the total paid with its currency. The buyer is never named. A series purchase is sent once, after every date of it is confirmed. Only paid Get Tickets purchases are sent; pending, failed, cancelled and free bookings, manual allocations and refunds are not. A replayed payment notification never sends the same sale twice.

*How often.* Each organizer's "How often" setting is "Immediately, one message per sale" (the default, also for organizers set up before this setting existed), "Daily digest" or "Weekly digest". A digest is one message at the organizer's delivery time (and weekday, for a weekly digest) in the site's timezone. It lists each event with its dates, the tickets sold per type, its number of sales and their total, then the overall total. Days or weeks without sales send nothing. The organizer's Telegram ticket sales settings show when its next digest is sent and how many sales are waiting for it. A changed time or cadence applies from the next digest, and the sales already waiting go into it; switching an organizer back to "Immediately" sends what is waiting as one final digest. Sales wait, and are not lost, while the organizer is switched off or the bot token has a problem. A digest Telegram refused is retried with the next one; one whose outcome is unknown is not resent. Only Telegram ticket sale alerts follow this setting: organizer emails and the Telegram payment notifications keep sending as before.

*Skipped and failed alerts.* "Recent ticket sale alerts" on Fair Events → Event notifications lists the latest sales with their outcome: sent, not sent and why (the organizer is switched off or has no chat or channel, the organizer could not be found, no valid bot token), failed when Telegram refused the message, or "outcome unknown" when the connection broke after Telegram may have posted it. An unknown outcome is not resent automatically, so a sale is never posted twice. The page also warns when the bot token is missing or an organizer has no chat or channel. A checkout never waits for Telegram and never fails because of it.

**When a plugin is inactive.** Deactivating Fair Audience pauses the bulk email only: its settings are kept, Telegram and individual email keep running, and sending resumes at the next scheduled time after Fair Audience is active again. Deactivating Fair Events pauses every channel until it is active again. A send that was missed in the meantime is not sent later.

**Upgrading from Fair Events Experimental and Fair Audience.** Telegram summaries used to be set up in Fair Events → Settings → Experimental and the weekly email in Fair Audience → Weekly Digest. Fair Events takes both over the first time it runs next to versions of those plugins that hand them over (or while they are inactive): the settings, schedules, event sources, email wording, chats, the bot token and the delivery history are kept, each channel with its own schedule. Nothing is sent during the takeover and no channel is turned on by it; a channel that was not being sent arrives turned off. The former settings screens now lead to Event notifications. Update all three plugins together. While an older Fair Events Experimental or Fair Audience is still active, its channel keeps running from its old screen and Event notifications asks you to update it; the other channel is not affected. With an updated companion and an older Fair Events, that channel is paused until Fair Events is updated.

When Telegram posting is turned on, the plugin sends the week's event summary to Telegram (Telegram Messenger Inc.) through the Telegram Bot API at `api.telegram.org`, at the day and time the administrator schedules, and whenever an administrator requests a test. Each request carries the administrator-supplied bot token and chat or channel identifier, and the summary text: the title and link of the public page the administrator selects, the date range, and each public event's weekday, start time, title and link. No visitor or attendee data is sent. When Telegram ticket sale alerts are turned on, each paid ticket purchase also sends one request to the same API for an organizer that is switched on, or is included in the organizer's daily or weekly digest request, with the bot token, the organizer's chat or channel identifier, and the event's title and dates, the ticket types and quantities and the amount paid; the buyer's name, email and other personal data are not sent. A test of an organizer's chat or channel sends the bot token, that identifier and a sample message naming the site. Telegram's [Terms of Service](https://telegram.org/tos), [Bot Platform terms](https://telegram.org/tos/bot-developers) and [Privacy Policy](https://telegram.org/privacy) apply.

== Installation ==

1. Upload the plugin files to the `/wp-content/plugins/fair-events` directory, or install the plugin through the WordPress plugins screen directly.
2. Activate the plugin through the 'Plugins' screen in WordPress.
3. Navigate to "Events" in the WordPress admin menu to create your first event.
4. Fill in the event details including start time, end time, and content.
5. Publish your event and add the Events Calendar or Events List block to any page to display it.

= Upgrading a site with earlier payment history =

Versions after 2.2.0 no longer include the payment history migration. A site that already sold tickets, or registered participants through Fair Audience alone, must finish it on Fair Events 2.2.0 (with Fair Payments Connector 2.8.0 and Fair Audience 2.0.0) before updating; otherwise Fair Events pauses and tells administrators what to do. New installations need nothing, and neither does an existing site whose records show no payments or registrations to move: Fair Events checks this itself, with or without Fair Payments Connector. Follow the [upgrade guide](https://github.com/marcin-wosinek/fair-event-plugins/blob/main/DEPLOYMENT.md#upgrade-notes-supported-upgrade-path-after-the-payment-history-migration-2255).

= Updating a site that uses Fair Payments Connector =

From this version, Fair Events can sell and refund tickets without Fair Payments Connector. To update a site that already takes payments through the Connector:

1. Back up the database, then update Fair Events and Fair Payments Connector, in either order. Keep the Connector active. Nothing changes for buyers: the Connector keeps handling every payment, including checkouts started before the update.
2. Check that past payments and refunds still appear in Manage Event and in the Connector's transactions, and that the Connector still shows Mollie as connected.
3. Decide whether you still need the Connector (see "Payments with and without Fair Payments Connector"). Keep it if you use the Simple Payment block, online group fee payments, payment reconciliation in Fair Finance or Connector Experimental features. If you only sell event tickets, you can deactivate it.
4. Once it is deactivated, Fair Events takes over the same Mollie connection. Payments that were still open are confirmed once they are paid, and tickets bought earlier can be refunded. You don't need to connect Mollie again: Fair Events renews the stored connection itself. To view the connection, add `define( 'FAIR_EVENTS_FEATURE_MOLLIE_CONNECTION', true );` to `wp-config.php` and open Fair Events → Settings → Payments.
5. To switch back, reactivate the Connector. It handles every payment again, completes payments Fair Events started, and keeps their numbers.

Deactivating or deleting either plugin keeps the Mollie connection and every payment record.

Fair Events 2.7.0 and earlier can't take payments without the Connector. If you return to one of those versions while the Connector is inactive, paid tickets can't be bought until you reactivate the Connector or update Fair Events again. Payment records are kept. This version also upgrades the event schedule tables, and earlier versions can't read the upgraded tables. To return to an earlier Fair Events version, restore the backup you made before updating.

== Development ==

* GitHub Repository: [marcin-wosinek/fair-event-plugins](https://github.com/marcin-wosinek/fair-event-plugins)
* Report Issues: [Issues](https://github.com/marcin-wosinek/fair-event-plugins/issues)
* Contribute: [Pull Requests](https://github.com/marcin-wosinek/fair-event-plugins/pulls)

== Frequently Asked Questions ==

= How do I create an event? =

After activating the plugin, you'll see "Events" in your WordPress admin menu. Click "Add New" to create an event just like you would create a post.

= Can I create recurring events? =

Yes. Set a weekly rule or pick dates by hand. Each occurrence can be edited or cancelled individually without affecting the rest of the series.

= Can I sell tickets? =

Yes. Define ticket types with sale periods, capacity limits, and optional pay-what-you-can pricing, then place the Event Signup block. Free signups work out of the box. Paid tickets check out through Mollie: install Fair Payments Connector to connect your Mollie account. If you later deactivate the Connector, Fair Events keeps selling and refunding tickets with the stored connection. See "Payments with and without Fair Payments Connector" for what needs the Connector.

= How do I display a calendar of events? =

Use the "Events Calendar" block in the block editor. You can filter by categories, choose the start day of the week (Monday/Sunday), and select how events are displayed. The calendar is responsive and shows only event days on mobile devices.

= Will events work with my theme? =

Yes! Events use WordPress's template hierarchy and will automatically use your theme's single post template. Event metadata (times) is automatically added to the content.

= How are event times formatted? =

Event times are automatically formatted using your site's date and time format settings from Settings → General in WordPress admin.

= Can I use categories and tags with events? =

Yes! Events support standard WordPress categories and tags. You can organize your events using these taxonomies just like regular posts.

= How can site tools and AI assistants discover this plugin's blocks? =

Every release ships `block-docs/index.json` in the plugin folder. It lists each block the plugin supplies and the "Add to Calendar" variation of the core Button block, with its block.json, a usage guide, and serialized examples that match this release. To check which blocks are registered on a particular site, use the authenticated WordPress endpoint `/wp-json/wp/v2/block-types` (it requires the `edit_posts` capability). `block-docs/README.md` explains the difference between shipped, registered, and insertable blocks.

== Screenshots ==

1. Events Calendar admin page with seeded events across the month
2. All Events admin list with linked posts and link types
3. Manage Event admin page (Details, Recurrence, Link Options cards)
4. Events Calendar block on a public page
5. Event Info block on an event page (date and venue address)
6. Add to Calendar block on an event page

== Changelog ==

The full changelog is maintained on GitHub:
[CHANGELOG.md](https://github.com/marcin-wosinek/fair-event-plugins/blob/main/fair-events/CHANGELOG.md)

== Developer Notes ==

The plugin is open source and contributions are welcome on [GitHub](https://github.com/marcin-wosinek/fair-event-plugins).

= Campaign facts API =

External tools can read the facts of one event occurrence (title, dates and times, venue, linked article text and, with Fair Events Experimental, the programme, booking options, team and images) through read-only REST routes under `/wp-json/fair-events/v1/event-dates/{id}/`:

* `campaign-facts`: for users who can edit posts, authenticated with an Application Password.
* `public-campaign-facts`: anonymous, for published occurrences.
* `campaign-facts/complete`: one coherent snapshot for users who can also edit the event's page.

Start with the [quickstart](https://github.com/marcin-wosinek/fair-event-plugins/blob/main/fair-events/docs/campaign-facts/quickstart.md). The versioned OpenAPI 3.1 contract is [openapi.v1.json](https://github.com/marcin-wosinek/fair-event-plugins/blob/main/fair-events/docs/campaign-facts/openapi.v1.json), also shipped in the plugin's `docs/campaign-facts/` folder. Pin it to the Git tag of your installed release, `fair-events@<version>`.

= Checkout total for conversion tracking =

The Event Signup form shows one total directly above its submit button. Site-level tracking (for example a Meta event configured in a tag manager) can read the current payable amount from it:

* Selector: `.fair-events-signup-checkout-total`
* `data-amount`: the total as a dot-separated decimal with two places (e.g. `42.50`), independent of the site language's number format. It is `0.00` for free signups or before a payable choice is made.
* `data-currency`: the ISO currency code (e.g. `EUR`).

Both attributes update whenever the visitor changes a ticket type, quantity, date, or activity, and always match the visible amount. Core Fair Events sends no tracking events. Fair Events Experimental can optionally send consented Meta conversions when configured. This selector and its attributes are a stable interface and will not be renamed.
