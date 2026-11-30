/**
 * Audience copy lists.
 *
 * The four plain-text lists the Audience tab's "Copy lists" buttons copy, and
 * the rules deciding when each is available. Fair Events' List tab offers the
 * same lists from its Summary dialog, so both read them from here and copy
 * the same text for the same participants.
 *
 * @package
 */

import { __, _n, sprintf } from '@wordpress/i18n';

export const LABEL_ORDER = { collaborator: 0, signed_up: 1, interested: 2 };

// payment_expires_at is stored as UTC via PHP gmdate() in the form
// "YYYY-MM-DD HH:MM:SS" (no timezone suffix). new Date() parses that shape as
// *local* time on most engines, which on non-UTC servers shifts the expiry by
// the local offset and falsely flags in-progress holds as expired. Normalize
// to ISO-8601 with a trailing "Z" so it is interpreted as UTC.
export const parsePaymentExpiresAt = ( iso ) => {
	if ( ! iso ) {
		return Number.NaN;
	}
	const normalized =
		typeof iso === 'string' && ! /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test( iso )
			? iso.replace( ' ', 'T' ) + 'Z'
			: iso;
	return new Date( normalized ).getTime();
};

// A pending_payment row is "stale" once its hold has lapsed: capacity counters
// stop including it (matching the registration block) and the row needs admin
// triage — confirm (cash payment etc.) or cancel.
export const isStalePendingPayment = ( p ) => {
	if ( ! p || p.label !== 'pending_payment' ) {
		return false;
	}
	if ( ! p.payment_expires_at ) {
		return true;
	}
	return parsePaymentExpiresAt( p.payment_expires_at ) <= Date.now();
};

// Whether a participant currently occupies a seat for capacity purposes.
// Mirrors EventParticipantRepository::count_signups_for_ticket_option in PHP.
export const occupiesSeat = ( p ) => {
	if ( ! p ) {
		return false;
	}
	if ( p.label === 'signed_up' ) {
		return true;
	}
	if ( p.label === 'pending_payment' ) {
		return ! isStalePendingPayment( p );
	}
	return false;
};

// Whether a participant's activities and check-in live on individual
// tickets. Participants without tickets (signups made through fair-audience's
// own form, or history not tied to a ticket) keep them at participant level.
export const hasTickets = ( p ) =>
	Array.isArray( p.tickets ) && p.tickets.length > 0;

// Participant-level activities only: never the ones stored on tickets.
export const participantScopeIds = ( p ) =>
	Array.isArray( p.participant_ticket_option_ids )
		? p.participant_ticket_option_ids
		: p.ticket_option_ids || [];
export const participantScopeNames = ( p ) =>
	Array.isArray( p.participant_ticket_option_names )
		? p.participant_ticket_option_names
		: p.ticket_option_names || [];

export const holdsOption = ( ids, names, opt ) =>
	( ids || [] ).includes( opt.id ) || ( names || [] ).includes( opt.name );

// Whether a participant holds an activity, on any ticket or at participant
// level.
const participantHasOption = ( p, opt ) =>
	holdsOption( p.ticket_option_ids, p.ticket_option_names, opt );

const nameOf = ( p ) => p.participant_name || '—';

/**
 * Participants in the Audience table's order.
 *
 * @param {Array}  participants Participants of the date.
 * @param {string} sortBy       'role', 'ticket_type' or 'name'.
 * @param {string} sortOrder    'asc' or 'desc'.
 * @return {Array} Sorted copy
 */
export function sortParticipants(
	participants,
	sortBy = 'role',
	sortOrder = 'asc'
) {
	return [ ...participants ].sort( ( a, b ) => {
		let cmp = 0;
		if ( sortBy === 'role' ) {
			cmp =
				( LABEL_ORDER[ a.label ] ?? 3 ) -
				( LABEL_ORDER[ b.label ] ?? 3 );
			if ( cmp === 0 ) {
				cmp = ( a.participant_name || '' ).localeCompare(
					b.participant_name || ''
				);
			}
		} else if ( sortBy === 'ticket_type' ) {
			const ttA = a.ticket_type_name || '';
			const ttB = b.ticket_type_name || '';
			if ( ttA === '' && ttB !== '' ) {
				cmp = 1; // empty values sort to the end
			} else if ( ttA !== '' && ttB === '' ) {
				cmp = -1;
			} else {
				cmp = ttA.localeCompare( ttB );
			}
			if ( cmp === 0 ) {
				cmp = ( a.participant_name || '' ).localeCompare(
					b.participant_name || ''
				);
			}
		} else {
			cmp = ( a.participant_name || '' ).localeCompare(
				b.participant_name || ''
			);
			if ( cmp === 0 ) {
				cmp =
					( LABEL_ORDER[ a.label ] ?? 3 ) -
					( LABEL_ORDER[ b.label ] ?? 3 );
			}
		}
		return sortOrder === 'desc' ? -cmp : cmp;
	} );
}

/**
 * Eligible tickets one participant holds for an activity: those counted in
 * the activity's ticket total. Participant-level selections never count, and
 * a participant not occupying a seat holds none.
 *
 * @param {Object} p   Participant, with the tickets left by active filters.
 * @param {Object} opt Activity.
 * @return {number} Ticket count
 */
export function participantActivityTickets( p, opt ) {
	if ( ! occupiesSeat( p ) ) {
		return 0;
	}
	return ( p.tickets || [] ).filter( ( t ) =>
		holdsOption( t.activity_ids, t.activity_names, opt )
	).length;
}

/**
 * Activity totals for the given participants. Each ticket counts on its own,
 * so a purchaser whose two tickets include an activity adds two. Only
 * participants occupying a seat count, including a non-stale pending payment.
 * Participant-level activities (signups without tickets, and history not
 * attributed to a ticket) are totalled separately, never as tickets.
 *
 * @param {Array} ticketOptions Activities of the date, in order.
 * @param {Array} participants  Participants to count.
 * @return {{byTicket: Object, byParticipant: Object, showTickets: boolean, showParticipantLevel: boolean}} Totals by activity ID
 */
export function activityTotalsFor( ticketOptions, participants ) {
	const byTicket = {};
	const byParticipant = {};
	ticketOptions.forEach( ( opt ) => {
		byTicket[ opt.id ] = 0;
		byParticipant[ opt.id ] = 0;
		participants.forEach( ( p ) => {
			if ( ! occupiesSeat( p ) ) {
				return;
			}
			byTicket[ opt.id ] += participantActivityTickets( p, opt );
			if (
				holdsOption(
					participantScopeIds( p ),
					participantScopeNames( p ),
					opt
				)
			) {
				byParticipant[ opt.id ]++;
			}
		} );
	} );
	const hasParticipantLevel = Object.values( byParticipant ).some(
		( n ) => n > 0
	);
	return {
		byTicket,
		byParticipant,
		showTickets: ! hasParticipantLevel || participants.some( hasTickets ),
		showParticipantLevel: hasParticipantLevel,
	};
}

/**
 * Which copy lists can be copied for these participants.
 *
 * @param {Array} participants  Participants shown.
 * @param {Array} ticketOptions Activities of the date.
 * @return {{ticketType: boolean, activity: boolean, activitySummary: boolean, participant: boolean}} Availability by list
 */
export function copyListAvailability( participants, ticketOptions ) {
	const withActivities = participants.length > 0 && ticketOptions.length > 0;
	return {
		ticketType: participants.length > 0,
		activity: withActivities,
		activitySummary: withActivities,
		participant: participants.some( ( p ) => p.label === 'signed_up' ),
	};
}

/**
 * Names grouped by ticket type, groups and names alphabetical.
 *
 * @param {Array} participants Participants shown.
 * @return {string} List text
 */
export function buildCopyByTicketType( participants ) {
	const groups = new Map();
	participants.forEach( ( p ) => {
		const key =
			p.ticket_type_name || __( 'No ticket type', 'fair-audience' );
		if ( ! groups.has( key ) ) {
			groups.set( key, [] );
		}
		groups.get( key ).push( nameOf( p ) );
	} );
	const sortedKeys = Array.from( groups.keys() ).sort( ( a, b ) =>
		a.localeCompare( b )
	);
	return sortedKeys
		.map( ( key ) => {
			const names = groups
				.get( key )
				.sort( ( a, b ) => a.localeCompare( b ) );
			return `*${ key }* (${ names.length })\n${ names
				.map( ( n ) => `- ${ n }` )
				.join( '\n' ) }`;
		} )
		.join( '\n\n' );
}

// A roster name, with the participant's ticket count when they hold several
// eligible tickets for the activity.
const rosterLine = ( p, opt ) => {
	const tickets = participantActivityTickets( p, opt );
	if ( tickets < 2 ) {
		return nameOf( p );
	}
	return sprintf(
		/* translators: 1: participant name, 2: number of tickets (two or more) */
		_n(
			'%1$s (%2$d ticket)',
			'%1$s (%2$d tickets)',
			tickets,
			'fair-audience'
		),
		nameOf( p ),
		tickets
	);
};

/**
 * Registered names under each activity, with the activity's ticket count and,
 * for participants holding several of its tickets, their own count.
 *
 * @param {Array} participants  Participants shown.
 * @param {Array} ticketOptions Activities of the date, in order.
 * @return {string} List text
 */
export function buildCopyByActivity( participants, ticketOptions ) {
	if ( ticketOptions.length === 0 ) {
		return '';
	}
	const totals = activityTotalsFor( ticketOptions, participants );
	return ticketOptions
		.map( ( opt ) => {
			const names = participants
				.filter(
					( p ) =>
						( p.label === 'signed_up' ||
							p.label === 'collaborator' ) &&
						participantHasOption( p, opt )
				)
				.sort( ( a, b ) => nameOf( a ).localeCompare( nameOf( b ) ) )
				.map( ( p ) => rosterLine( p, opt ) );
			const tickets = totals.byTicket[ opt.id ] || 0;
			const heading = sprintf(
				/* translators: 1: activity name, 2: number of tickets */
				_n(
					'*%1$s* (%2$d ticket)',
					'*%1$s* (%2$d tickets)',
					tickets,
					'fair-audience'
				),
				opt.name,
				tickets
			);
			return `${ heading }\n${
				names.length > 0
					? names.map( ( n ) => `- ${ n }` ).join( '\n' )
					: `- ${ __( '(none)', 'fair-audience' ) }`
			}`;
		} )
		.join( '\n\n' );
}

/**
 * Ticket count of each activity, by its short name.
 *
 * @param {Array} participants  Participants shown.
 * @param {Array} ticketOptions Activities of the date, in order.
 * @return {string} List text
 */
export function buildActivitySummary( participants, ticketOptions ) {
	if ( ticketOptions.length === 0 ) {
		return '';
	}
	const totals = activityTotalsFor( ticketOptions, participants );
	return ticketOptions
		.map( ( opt ) => {
			const count = totals.byTicket[ opt.id ] || 0;
			return `- ${ opt.short_name || opt.name }: ${ count }`;
		} )
		.join( '\n' );
}

/**
 * Each signed-up participant with their ticket type and activities, and their
 * ticket count when they hold two or more tickets.
 *
 * @param {Array} participants  Participants shown.
 * @param {Array} ticketOptions Activities of the date, in order.
 * @return {string} List text
 */
export function buildCopyByParticipant( participants, ticketOptions ) {
	return participants
		.filter( ( p ) => p.label === 'signed_up' )
		.sort( ( a, b ) =>
			( a.participant_name || '' ).localeCompare(
				b.participant_name || ''
			)
		)
		.map( ( p ) => {
			// Tickets shown for the participant across all activities; a
			// search can narrow them. Participant-level activities are not
			// tickets, and a single ticket needs no count.
			const tickets = ( p.tickets || [] ).length;
			const heading =
				tickets >= 2
					? sprintf(
							/* translators: 1: participant name, 2: number of tickets */
							_n(
								'*%1$s* (%2$d ticket)',
								'*%1$s* (%2$d tickets)',
								tickets,
								'fair-audience'
							),
							nameOf( p ),
							tickets
						)
					: `*${ nameOf( p ) }*`;
			const lines = [ heading ];
			if ( p.ticket_type_name ) {
				lines.push( p.ticket_type_name );
			}
			const activities = ticketOptions
				.filter( ( opt ) => participantHasOption( p, opt ) )
				.map( ( opt ) => `- ${ opt.name }` );
			if ( activities.length > 0 ) {
				lines.push( ...activities );
			}
			return lines.join( '\n' );
		} )
		.join( '\n\n' );
}

/**
 * The four copy lists, in the Audience toolbar's order.
 *
 * @return {Array<{key: string, label: string, success: string, build: Function}>} Lists
 */
export function copyLists() {
	return [
		{
			key: 'ticketType',
			label: __( 'Ticket type', 'fair-audience' ),
			success: __( 'Copied list by ticket type', 'fair-audience' ),
			build: ( participants ) => buildCopyByTicketType( participants ),
		},
		{
			key: 'activity',
			label: __( 'Activity', 'fair-audience' ),
			success: __( 'Copied list by activity', 'fair-audience' ),
			build: buildCopyByActivity,
		},
		{
			key: 'activitySummary',
			label: __( 'Activity summary', 'fair-audience' ),
			success: __( 'Copied activity summary', 'fair-audience' ),
			build: buildActivitySummary,
		},
		{
			key: 'participant',
			label: __( 'Participant', 'fair-audience' ),
			success: __( 'Copied list by participant', 'fair-audience' ),
			build: buildCopyByParticipant,
		},
	];
}
