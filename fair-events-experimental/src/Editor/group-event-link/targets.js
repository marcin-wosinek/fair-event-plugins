/**
 * Link targets offered for the edited article's event, and how a Group's
 * link reads against them (#2507).
 */

import { __ } from '@wordpress/i18n';

import { TYPE_SCHEDULE, TYPE_TEAM, linkKey } from './claims.js';

/**
 * Targets from the editor configuration, each with its claim key.
 *
 * @param {Object} config Editor configuration from PHP.
 * @return {{schedule: Object[], team: Object[], byKey: Map<string, Object>}} Targets.
 */
export function buildTargets( config ) {
	const make = ( type, fallback ) => ( entry ) => {
		const target = {
			type,
			id: Number( entry.id ),
			label: String( entry.label || '' ).trim() || fallback,
		};
		target.key = linkKey( { eventId: config.eventId, ...target } );
		target.value = `${ type }:${ target.id }`;
		return target;
	};

	const schedule = ( config.schedule || [] ).map(
		make(
			TYPE_SCHEDULE,
			__( '(untitled schedule entry)', 'fair-events-experimental' )
		)
	);
	const team = ( config.teamAvailable ? config.team || [] : [] ).map(
		make(
			TYPE_TEAM,
			__( '(unnamed team member)', 'fair-events-experimental' )
		)
	);
	const byKey = new Map(
		[ ...schedule, ...team ].map( ( target ) => [ target.key, target ] )
	);

	return { schedule, team, byKey };
}

/**
 * How a Group's link reads now.
 *
 * - `linked`: the target belongs to the event and this Group claims it.
 * - `duplicate`: another Group of the article claims the same target.
 * - `unavailable`: the target was removed from the event (or belongs to
 *   another event, or team management is off), so it can only be cleared
 *   or replaced.
 *
 * @param {Object|null} link     Normalized link.
 * @param {Object}      targets  Targets from buildTargets().
 * @param {string|null} claimant Client ID claiming the link's target.
 * @param {string}      clientId This Group's client ID.
 * @return {{state: string, target: Object|null}|null} Status, or null without a link.
 */
export function linkStatus( link, targets, claimant, clientId ) {
	if ( ! link ) {
		return null;
	}
	const target = targets.byKey.get( linkKey( link ) ) || null;
	if ( ! target ) {
		return { state: 'unavailable', target: null };
	}
	if ( claimant && claimant !== clientId ) {
		return { state: 'duplicate', target };
	}
	return { state: 'linked', target };
}
