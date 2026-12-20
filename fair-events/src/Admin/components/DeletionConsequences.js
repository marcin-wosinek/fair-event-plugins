/**
 * Wording of the dialog that confirms deleting an event, a series or one
 * date of a series, shared by All Events and Manage Event (#2794).
 *
 * @package FairEvents
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { formatTimingStart, getEventDisplayTitle } from 'fair-events-shared';

function seriesWording( title, dateCount ) {
	return {
		title: sprintf(
			/* translators: 1: title of the series, 2: number of dates in the series */
			_n(
				'Delete series — %1$s (%2$d date)',
				'Delete series — %1$s (%2$d dates)',
				dateCount,
				'fair-events'
			),
			title,
			dateCount
		),
		question: sprintf(
			/* translators: 1: title of the series, 2: number of dates in the series, cancelled ones included */
			_n(
				'Delete the series %1$s with its %2$d date? This cannot be undone.',
				'Delete the series %1$s with all its %2$d dates, including cancelled ones? This cannot be undone.',
				dateCount,
				'fair-events'
			),
			title,
			dateCount
		),
		consequences: [
			__(
				'The schedule, ticket setup and other details saved for these dates are deleted too. Linked pages are kept.',
				'fair-events'
			),
			__(
				'A series with registrations, tickets or payments cannot be deleted.',
				'fair-events'
			),
		],
		confirmLabel: __( 'Delete series', 'fair-events' ),
		busyLabel: __( 'Deleting series…', 'fair-events' ),
		/* translators: %s: title of the deleted series */
		success: sprintf( __( 'Series %s deleted.', 'fair-events' ), title ),
	};
}

function occurrenceWording( title, date ) {
	return {
		title: sprintf(
			/* translators: 1: event title, 2: date and time of one date of the series */
			__( 'Delete occurrence — %1$s, %2$s', 'fair-events' ),
			title,
			date
		),
		question: sprintf(
			/* translators: 1: event title, 2: date and time of one date of the series */
			__(
				'Delete %1$s on %2$s? This cannot be undone.',
				'fair-events'
			),
			title,
			date
		),
		consequences: [
			__(
				'Only this date and the details saved for it alone are deleted. The series, its other dates and linked pages are kept.',
				'fair-events'
			),
			__(
				'Later changes to the series do not bring this date back. To be able to restore it, cancel the date instead.',
				'fair-events'
			),
			__(
				'A date with registrations, tickets or payments cannot be deleted.',
				'fair-events'
			),
		],
		confirmLabel: __( 'Delete occurrence', 'fair-events' ),
		busyLabel: __( 'Deleting occurrence…', 'fair-events' ),
		success: sprintf(
			/* translators: 1: event title, 2: date and time of the deleted date */
			__( '%1$s on %2$s deleted.', 'fair-events' ),
			title,
			date
		),
	};
}

function eventWording( title, date ) {
	return {
		title: date
			? sprintf(
					/* translators: 1: event title, 2: event date and time */
					__( 'Delete event — %1$s, %2$s', 'fair-events' ),
					title,
					date
				)
			: sprintf(
					/* translators: %s: title of an event without a date */
					__( 'Delete event — %s', 'fair-events' ),
					title
				),
		question: date
			? sprintf(
					/* translators: 1: event title, 2: event date */
					__(
						'Delete %1$s on %2$s? This cannot be undone.',
						'fair-events'
					),
					title,
					date
				)
			: sprintf(
					/* translators: %s: title of an event without a date */
					__( 'Delete %s? This cannot be undone.', 'fair-events' ),
					title
				),
		consequences: [
			__(
				'The schedule, ticket setup and other details saved for this event are deleted too. Linked pages are kept.',
				'fair-events'
			),
			__(
				'An event with registrations, tickets or payments cannot be deleted.',
				'fair-events'
			),
		],
		confirmLabel: __( 'Delete event', 'fair-events' ),
		busyLabel: __( 'Deleting event…', 'fair-events' ),
		/* translators: %s: title of the deleted event */
		success: sprintf( __( 'Event %s deleted.', 'fair-events' ), title ),
	};
}

/**
 * Texts for deleting an event date.
 *
 * @param {Object} eventDate Event date with its timing fields and `occurrence_type`.
 * @param {string} title     Stored title, inherited from the series when the date has none.
 * @param {number} dateCount Number of dates of a series, its first one and cancelled ones included.
 * @return {{title: string, question: string, consequences: string[], confirmLabel: string, busyLabel: string, success: string}} Texts.
 */
export function getDeletionWording( eventDate, title, dateCount ) {
	const displayTitle = getEventDisplayTitle( title );

	if ( eventDate.occurrence_type === 'master' ) {
		return seriesWording( displayTitle, dateCount );
	}

	const date = formatTimingStart( eventDate );
	return eventDate.occurrence_type === 'generated'
		? occurrenceWording( displayTitle, date )
		: eventWording( displayTitle, date );
}

/**
 * Message for a failed deletion: the server's reason, or a general one.
 *
 * @param {Object|undefined} error Rejected apiFetch error.
 * @return {string} Message.
 */
export function getDeletionError( error ) {
	return (
		error?.message ||
		__( 'The event could not be deleted. Try again.', 'fair-events' )
	);
}

/**
 * Body of the confirmation dialog: the question, then what else is deleted,
 * what stays and what prevents the deletion.
 *
 * @param {Object} props         Component props.
 * @param {Object} props.wording Result of getDeletionWording().
 * @return {JSX.Element} Dialog body.
 */
export default function DeletionConsequences( { wording } ) {
	return (
		<>
			<p style={ { margin: 0 } }>{ wording.question }</p>
			{ wording.consequences.map( ( text ) => (
				<p key={ text } style={ { margin: 0 } }>
					{ text }
				</p>
			) ) }
		</>
	);
}
