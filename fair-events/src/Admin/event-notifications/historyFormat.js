/**
 * WordPress dependencies
 */
import { __, _n, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';

/**
 * Internal dependencies
 */
import { TYPE_LABELS } from './shared.js';

/**
 * Wording of the notification history, shared by the list, both history
 * views and the execution details so they never disagree.
 *
 * "Accepted" means the mail system or the Telegram API took the message
 * over. Neither confirms that anyone received it, so no label says
 * "delivered".
 */
export const OUTCOME_LABELS = {
	success: __( 'Accepted', 'fair-events' ),
	partial: __( 'Partly accepted', 'fair-events' ),
	failure: __( 'Failed', 'fair-events' ),
	skipped: __( 'Skipped', 'fair-events' ),
	unknown: __( 'Outcome unknown', 'fair-events' ),
};

export const DELIVERY_OUTCOME_LABELS = {
	accepted: __( 'Accepted by the provider', 'fair-events' ),
	failed: __( 'Failed', 'fair-events' ),
	skipped: __( 'Skipped', 'fair-events' ),
	unknown: __( 'Outcome unknown', 'fair-events' ),
};

// Colors of StatusText, by execution or delivery outcome.
export const OUTCOME_STATES = {
	success: 'sent',
	accepted: 'sent',
	partial: 'partial',
	unknown: 'uncertain',
	failure: 'failed',
	failed: 'failed',
};

export const ORIGIN_LABELS = {
	scheduled: __( 'Scheduled', 'fair-events' ),
	test: __( 'Test', 'fair-events' ),
};

export const LIFECYCLE_LABELS = {
	running: __( 'Running', 'fair-events' ),
	completed: __( 'Finished', 'fair-events' ),
	abandoned: __( 'Stopped before it finished', 'fair-events' ),
};

export const REASON_LABELS = {
	no_events: __( 'There were no events that week.', 'fair-events' ),
	schedule_too_long: __(
		'The full schedule could not fit readably in one Story frame, so no Story was published.',
		'fair-events'
	),
	instagram_format_changed: __(
		'The publishing format was changed before the post was ready. Nothing was published.',
		'fair-events'
	),
	instagram_story_failed: __(
		'Instagram did not accept the Story. Check that the account is an Instagram business account that can publish Stories. Nothing was published.',
		'fair-events'
	),
	no_sales: __( 'There were no sales in the period.', 'fair-events' ),
	expired: __( 'The week ended before it could be sent.', 'fair-events' ),
	suspended: __( 'The notification was paused.', 'fair-events' ),
	organizers_unavailable: __(
		'Paused while organizer management is off.',
		'fair-events'
	),
	configuration_error: __(
		'The settings could not be used, for example a missing event feed or bot token.',
		'fair-events'
	),
	no_recipients: __( 'Nobody was eligible to receive it.', 'fair-events' ),
	interrupted: __(
		'Sending stopped before the outcome was recorded.',
		'fair-events'
	),
	internal_error: __(
		'An error on this site stopped the send.',
		'fair-events'
	),
	send_failed: __( 'The mail system refused the message.', 'fair-events' ),
	not_sendable: __( 'The address could not be sent to.', 'fair-events' ),
	not_eligible: __(
		'Not eligible, for example an unconfirmed address or a paused weekly summary.',
		'fair-events'
	),
	previous_part_not_sent: __(
		'An earlier part of the message was not sent.',
		'fair-events'
	),
	already_claimed: __(
		'Another run was already handling this week.',
		'fair-events'
	),
	instagram_unavailable: __(
		'Instagram posting was unavailable: Fair Events Experimental or its Instagram feature is off. Turn it on; the next scheduled week is posted.',
		'fair-events'
	),
	instagram_not_connected: __(
		'Instagram was not connected or the connection could not be used. Connect again in Fair Events → Instagram.',
		'fair-events'
	),
	instagram_list_too_long: __(
		'The events did not fit readably in one image. Nothing was published. Choose an event feed with fewer events.',
		'fair-events'
	),
	instagram_caption_too_long: __(
		'The caption was longer than Instagram allows. Nothing was published. Choose an event feed with fewer events.',
		'fair-events'
	),
	instagram_caption_hashtags: __(
		'The event names had more hashtags than Instagram allows. Nothing was published.',
		'fair-events'
	),
	instagram_caption_mentions: __(
		'The event names had more @mentions than Instagram allows. Nothing was published.',
		'fair-events'
	),
	instagram_image_unsupported: __(
		'This server cannot draw the image (GD with FreeType is missing). Nothing was published.',
		'fair-events'
	),
	instagram_image_failed: __(
		'The image could not be drawn. Nothing was published.',
		'fair-events'
	),
	instagram_render_failed: __(
		'The post could not be prepared. Nothing was published.',
		'fair-events'
	),
	instagram_asset_failed: __(
		'The image could not be stored for Instagram to download. Check that the uploads folder is writable. Nothing was published.',
		'fair-events'
	),
	instagram_asset_not_public: __(
		'Instagram downloads the image from this site, which needs an HTTPS address. Nothing was published.',
		'fair-events'
	),
	instagram_container_failed: __(
		'Instagram did not accept the image and caption. Nothing was published.',
		'fair-events'
	),
	instagram_processing_failed: __(
		'Instagram could not process the image. Nothing was published.',
		'fair-events'
	),
	instagram_processing_timeout: __(
		'Instagram did not finish processing the image in time. Nothing was published.',
		'fair-events'
	),
	instagram_notification_deleted: __(
		'The notification was deleted before the post was ready. Nothing was published.',
		'fair-events'
	),
	instagram_turned_off: __(
		'The notification was turned off before the post was ready. Nothing was published.',
		'fair-events'
	),
	instagram_account_changed: __(
		'A different Instagram account was connected after the post was prepared. Nothing was published.',
		'fair-events'
	),
	instagram_publish_failed: __(
		'Instagram refused to publish the post. Nothing was published.',
		'fair-events'
	),
	instagram_not_published: __(
		'Instagram reports the post was not published. It is not retried automatically.',
		'fair-events'
	),
	instagram_publish_uncertain: __(
		'Instagram did not confirm whether the post was published. Check the account; it is never posted twice automatically.',
		'fair-events'
	),
	legacy_unmatched: __(
		'Recorded before this history existed; the details were not kept.',
		'fair-events'
	),
};

/**
 * A reason code as a sentence. An unknown code is shown as it is, so it
 * can still be looked up.
 *
 * @param {string} code Safe reason code.
 * @return {string} Reason, or an empty string without one.
 */
export function reasonLabel( code ) {
	if ( ! code ) {
		return '';
	}
	return (
		REASON_LABELS[ code ] ||
		sprintf(
			/* translators: %s: reason code recorded with a notification send */
			__( 'Reason code: %s', 'fair-events' ),
			code
		)
	);
}

/**
 * An execution's outcome; a running one has none yet.
 *
 * @param {Object} execution Execution payload.
 * @return {string} Label.
 */
export function outcomeLabel( execution ) {
	if ( ! execution.outcome ) {
		return LIFECYCLE_LABELS[ execution.lifecycle ] || execution.lifecycle;
	}
	return OUTCOME_LABELS[ execution.outcome ] || execution.outcome;
}

/**
 * Delivery counts in the unit they were counted in. A count that was not
 * recorded stays unknown instead of becoming zero.
 *
 * @param {Object} counts Execution `counts`.
 * @return {string} Sentence.
 */
export function countsText( counts ) {
	const values = [ 'accepted', 'failed', 'skipped', 'unknown' ];
	if ( values.every( ( key ) => null === counts[ key ] ) ) {
		return __( 'The number of messages was not recorded.', 'fair-events' );
	}
	const shown = ( key ) =>
		null === counts[ key ]
			? __( 'not recorded', 'fair-events' )
			: counts[ key ];
	const [ accepted, failed, skipped, unknown ] = values.map( shown );

	switch ( counts.unit ) {
		case 'message_parts':
			return sprintf(
				/* translators: 1: accepted count, 2: failed count, 3: skipped count, 4: unknown count */
				__(
					'Message parts: %1$s accepted, %2$s failed, %3$s skipped, %4$s unknown.',
					'fair-events'
				),
				accepted,
				failed,
				skipped,
				unknown
			);
		case 'posts':
			return sprintf(
				/* translators: 1: accepted count, 2: failed count, 3: skipped count, 4: unknown count */
				__(
					'Posts: %1$s published, %2$s failed, %3$s skipped, %4$s unknown.',
					'fair-events'
				),
				accepted,
				failed,
				skipped,
				unknown
			);
		case 'recipients':
			return sprintf(
				/* translators: 1: accepted count, 2: failed count, 3: skipped count, 4: unknown count */
				__(
					'Recipients: %1$s accepted, %2$s failed, %3$s skipped, %4$s unknown.',
					'fair-events'
				),
				accepted,
				failed,
				skipped,
				unknown
			);
		case 'destinations':
			return sprintf(
				/* translators: 1: accepted count, 2: failed count, 3: skipped count, 4: unknown count */
				__(
					'Chats: %1$s accepted, %2$s failed, %3$s skipped, %4$s unknown.',
					'fair-events'
				),
				accepted,
				failed,
				skipped,
				unknown
			);
		default:
			return sprintf(
				/* translators: 1: accepted count, 2: failed count, 3: skipped count, 4: unknown count */
				__(
					'%1$s accepted, %2$s failed, %3$s skipped, %4$s unknown.',
					'fair-events'
				),
				accepted,
				failed,
				skipped,
				unknown
			);
	}
}

/**
 * The number of executions as a sentence.
 *
 * @param {number} total Matching executions.
 * @return {string} Sentence.
 */
export function totalText( total ) {
	return sprintf(
		/* translators: %d: number of notification sends and tests */
		_n( '%d entry.', '%d entries.', total, 'fair-events' ),
		total
	);
}

/**
 * A UTC time from the history in the site's timezone and format.
 *
 * @param {string|null} value RFC 3339 UTC time.
 * @return {string} Formatted time, or a dash without one.
 */
export function formatTime( value ) {
	if ( ! value ) {
		return '—';
	}
	return dateI18n( getSettings().formats.datetime, value );
}

/**
 * Offset of a timezone from UTC at a moment, in milliseconds.
 *
 * @param {number} time     Unix time in milliseconds.
 * @param {string} timeZone IANA timezone.
 * @return {number} Offset.
 */
function zoneOffset( time, timeZone ) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat( 'en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric',
		} )
			.formatToParts( new Date( time ) )
			.map( ( part ) => [ part.type, part.value ] )
	);
	const wall = Date.UTC(
		parts.year,
		parts.month - 1,
		parts.day,
		parts.hour,
		parts.minute,
		parts.second
	);
	return wall - Math.floor( time / 1000 ) * 1000;
}

/**
 * The UTC instant a site-local day starts, for a history date filter.
 *
 * The site's offset is taken on that day, so a filter around a daylight
 * saving change still starts at local midnight. A site set to a fixed UTC
 * offset instead of a city uses that offset.
 *
 * @param {string} day      Local date, 'YYYY-MM-DD'.
 * @param {Object} timezone `timezone` of the site's date settings.
 * @param {number} addDays  Days to move forward, e.g. 1 for the end of `day`.
 * @return {string|null} RFC 3339 UTC time, or null for an invalid date.
 */
export function dayStartUtc( day, timezone, addDays = 0 ) {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec( day || '' );
	if ( ! match ) {
		return null;
	}
	const wall = Date.UTC(
		Number( match[ 1 ] ),
		Number( match[ 2 ] ) - 1,
		Number( match[ 3 ] ) + addDays
	);
	let time = wall - Number( timezone?.offset || 0 ) * 3600000;
	if ( timezone?.string ) {
		try {
			// Twice: the offset at the first guess may differ from the
			// offset at local midnight across a change.
			time = wall - zoneOffset( time, timezone.string );
			time = wall - zoneOffset( time, timezone.string );
		} catch {
			// An unknown timezone name keeps the numeric offset.
		}
	}
	return new Date( time ).toISOString().replace( /\.\d{3}Z$/, 'Z' );
}

/**
 * The name an execution is shown by: its name when it ran, else the
 * notification's current name, else its kind.
 *
 * @param {Object} execution      Execution payload.
 * @param {Array}  configurations Configurations shown on the page.
 * @return {string} Name.
 */
export function executionName( execution, configurations ) {
	const current = configurations.find(
		( shown ) => shown.id === execution.configuration.id
	);
	return (
		execution.configuration.name ||
		current?.name ||
		TYPE_LABELS[ execution.channel ] ||
		execution.channel
	);
}
