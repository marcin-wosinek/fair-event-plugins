/**
 * Placement of Manage Event's Event Details sections (#2699).
 *
 * @package FairEventsExperimental
 */

/**
 * `placement` that puts a `fairEvents.manageEvent.detailsSections` section
 * in Event Details' "Organizer and team" card. Must match
 * `ORGANIZER_TEAM_PLACEMENT` in fair-events' ManageEventApp.js; Fair Events
 * builds without the card ignore it and keep the section above Categories.
 */
export const ORGANIZER_TEAM_PLACEMENT = 'organizer-and-team';

/**
 * `placement` that renders a `fairEvents.manageEvent.detailsSections`
 * section in a card of its own on Overview, titled with the descriptor's
 * `title` (#2736). Must match `OWN_CARD_PLACEMENT` in fair-events'
 * ManageEventApp.js; Fair Events builds without it keep the section
 * above Categories.
 */
export const OWN_CARD_PLACEMENT = 'own-card';
