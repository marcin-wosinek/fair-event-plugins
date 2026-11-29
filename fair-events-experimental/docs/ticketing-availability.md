# Ticketing availability

Base ticketing in Fair Events is always on. Fair Events Experimental's
`ticketing` setting controls only the extensions Experimental adds on top:

-   **Base ticket configuration** (Fair Events core): ticket types, sale
    periods, prices, the Prices, List, and Messages tabs, and the workshop
    schedule. There is no setting for it. Each event still follows its own
    ticket and sale-period configuration, and the existing event eligibility
    rules (for example, link-only events and generated occurrences) still
    apply on Manage Event.
-   **Experimental → Ticketing extensions** (option
    `fair_events_experimental_features`, constant
    `FAIR_EVENTS_EXPERIMENTAL_FEATURE_TICKETING`) controls group pricing rules
    and group permission rules. The stored key stays `ticketing`; only its
    label changed.

## Matrix

| Experimental ticketing | Base configuration | Group-rule extensions\* |
| ---------------------- | ------------------ | ----------------------- |
| Off                    | Available          | Unavailable             |
| On                     | Available          | Available               |

\*Also requires Fair Audience to be active. The Groups tab on Manage Event
additionally requires Fair Audience Experimental with its `groups` and
`manage-event-ext` bundles.

The rule lives in
`FairEventsExperimental\Core\Plugin::ticketing_extensions_available()`. It
gates registration of the `group-pricing-rules` and `group-permission-rules`
routes and is published to the Manage Event page as
`enabledFeatures.ticketingExtensions`. Experimental never writes core's
`enabledFeatures.ticketing`.

The workshop schedule follows its event setting and its own prerequisites
only; the Experimental setting does not affect it.

## Upgrading a site that turned core ticketing off

Fair Events used to have a Ticketing switch under Settings → General, with the
`FAIR_EVENTS_FEATURE_TICKETING` constant and the `fair_events_feature_enabled`
filter as overrides. Since #2549 none of them disables base ticketing:

-   A stored `fair_events_features.ticketing = false` is ignored. It is left
    in place until the next save of that option drops it; there is no
    migration.
-   `define( 'FAIR_EVENTS_FEATURE_TICKETING', false );` in `wp-config.php` and
    a filter returning `false` for `ticketing` have no effect.

Fair Events keeps `ticketing` registered as an always-on entry, so
`\FairEvents\Core\Features::is_enabled( 'ticketing' )` and
`enabledFeatures.ticketing` stay `true` for Experimental versions that still
check them.

## Stored data

Turning the Experimental setting off never deletes anything. Ticket types,
prices, options, sale periods, booking confirmation messages, signups, and
group pricing and permission rules stay in the database, and sites that had
core ticketing off find them all again after upgrading.
