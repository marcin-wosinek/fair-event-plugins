/**
 * Wording and formatting for the Checkout Diagnostics page.
 *
 * @package FairEvents
 */

import { __, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';
import { formatTimingStart, getEventDisplayTitle } from 'fair-events-shared';

/**
 * Reasons in display order, with what each one means for the buyer.
 *
 * @return {Array<{value: string, label: string, description: string}>} Reasons.
 */
export function reasons() {
	return [
		{
			value: 'invalid_nonce',
			label: __( 'Cookie check failed', 'fair-events' ),
			description: __(
				'WordPress refused the security token sent with the checkout, before the checkout itself ran. The buyer saw “Cookie check failed”.',
				'fair-events'
			),
		},
		{
			value: 'spam_trap',
			label: __( 'Spam trap', 'fair-events' ),
			description: __(
				'A form field hidden from people was filled in, as bots do. The buyer saw a confirmation, but nothing was saved.',
				'fair-events'
			),
		},
		{
			value: 'rate_limit_ip',
			label: __( 'Too many attempts from one network', 'fair-events' ),
			description: __(
				'Too many checkout attempts came from the same network address within an hour. The buyer was asked to try again later.',
				'fair-events'
			),
		},
		{
			value: 'rate_limit_email',
			label: __( 'Too many checkouts for one email', 'fair-events' ),
			description: __(
				'Too many checkouts used the same email address within 15 minutes. The buyer was asked to try again later.',
				'fair-events'
			),
		},
	];
}

/**
 * A reason's label; an unknown code is shown as it is.
 *
 * @param {string} value Reason code.
 * @return {string} Label.
 */
export function reasonLabel( value ) {
	const reason = reasons().find( ( item ) => item.value === value );
	return reason ? reason.label : value;
}

/**
 * Where in the checkout a request was stopped.
 *
 * @param {string} stage Stage code.
 * @return {string} Label.
 */
export function stageLabel( stage ) {
	if ( 'authentication' === stage ) {
		return __( 'Before checkout (WordPress)', 'fair-events' );
	}
	if ( 'checkout' === stage ) {
		return __( 'Checkout', 'fair-events' );
	}
	return stage;
}

/**
 * Selectable periods.
 *
 * @return {Array<{value: string, label: string}>} Periods.
 */
export function periods() {
	return [
		{ value: '24h', label: __( 'Last 24 hours', 'fair-events' ) },
		{ value: '7d', label: __( 'Last 7 days', 'fair-events' ) },
		{ value: '30d', label: __( 'Last 30 days', 'fair-events' ) },
		{ value: 'custom', label: __( 'Choose dates', 'fair-events' ) },
	];
}

/**
 * A UTC time in the site's timezone and date format.
 *
 * @param {string} value RFC 3339 UTC time.
 * @return {string} Formatted time.
 */
export function formatTime( value ) {
	return value ? dateI18n( getSettings().formats.datetime, value ) : '—';
}

/**
 * Event title with its start, e.g. "Salsa night, 12 March 2026 20:00".
 *
 * @param {Object} eventDate title, start_date, start_time, all_day.
 * @return {string} Label.
 */
export function eventDateLabel( eventDate ) {
	const title = getEventDisplayTitle( eventDate.title );
	const start = formatTimingStart( eventDate );
	return start
		? sprintf(
				/* translators: 1: event title, 2: event start date and time */
				__( '%1$s, %2$s', 'fair-events' ),
				title,
				start
			)
		: title;
}

/**
 * The event a rejected request named, as the row shows it: the event,
 * with the occurrence's date when it is one date of a series. Falls back
 * to the IDs when the event has since been deleted.
 *
 * @param {Object} item Row from the API.
 * @return {{title: string, meta: string, known: boolean}} Display parts.
 */
export function describeEvent( item ) {
	if ( ! item.event_date_id ) {
		return {
			title: __( 'Unknown', 'fair-events' ),
			meta: '',
			known: false,
		};
	}
	const title = item.event
		? eventDateLabel( item.event )
		: sprintf(
				/* translators: %d: event ID */
				__( 'Deleted event (ID %d)', 'fair-events' ),
				item.event_date_id
			);
	let meta = '';
	if ( item.occurrence_id && item.occurrence_id !== item.event_date_id ) {
		meta = item.occurrence
			? sprintf(
					/* translators: %s: occurrence start date and time */
					__( 'Date: %s', 'fair-events' ),
					formatTimingStart( item.occurrence ) ||
						getEventDisplayTitle( item.occurrence.title )
				)
			: sprintf(
					/* translators: %d: occurrence ID */
					__( 'Deleted date (ID %d)', 'fair-events' ),
					item.occurrence_id
				);
	}
	return { title, meta, known: true };
}
