<?php
/**
 * Individual email notification settings.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

use FairEvents\Services\WeeklyEventsProvider;

defined( 'WPINC' ) || die;

/**
 * Stores the recipient, schedule, event selection and wording of the weekly
 * email sent to one explicitly configured address.
 *
 * The address is typed in by an administrator. It is not tied to a WordPress
 * user or a Fair Audience participant.
 */
class IndividualEmailSettings extends WeeklyEmailSettings {
	// Where the single configuration was saved before configurations had IDs.
	// Read only when migrating it.
	public const OPTION = 'fair_events_notification_individual_email';

	/**
	 * Event selection meaning every published event of this site.
	 *
	 * Any other selection is an event source slug. Slugs never contain '@',
	 * so the two cannot be confused.
	 */
	public const LOCAL_EVENTS = WeeklyEventsProvider::LOCAL_EVENTS;

	private const MAX_RECIPIENT_LENGTH = 254;

	/**
	 * No recipient, listing every local event, by default.
	 *
	 * @return array
	 */
	protected static function mode_defaults() {
		return array(
			'recipient'       => '',
			'event_selection' => self::LOCAL_EVENTS,
		);
	}

	/**
	 * Normalize the recipient and the event selection. An invalid recipient
	 * or selection falls back to its default.
	 *
	 * @param array $value    Raw settings.
	 * @param array $defaults Defaults.
	 * @return array
	 */
	protected static function sanitize_mode( array $value, array $defaults ) {
		$recipient = self::parse_recipient( $value['recipient'] ?? '' );
		$selection = $value['event_selection'] ?? null;

		return array(
			'recipient'       => null === $recipient ? $defaults['recipient'] : $recipient,
			'event_selection' => self::valid_selection( $selection ) ? $selection : $defaults['event_selection'],
		);
	}

	/**
	 * Read one email address from input.
	 *
	 * Anything that is not exactly one address is refused, never repaired:
	 * lists, display names, and line breaks or other control characters that
	 * could add mail headers.
	 *
	 * @param mixed $value Raw recipient.
	 * @return string|null The address, '' when none was given, or null when invalid.
	 */
	public static function parse_recipient( $value ) {
		if ( ! is_string( $value ) || preg_match( '/[\x00-\x1F\x7F]/', $value ) ) {
			return null;
		}

		$value = trim( $value, ' ' );
		if ( '' === $value ) {
			return '';
		}

		if ( strlen( $value ) > self::MAX_RECIPIENT_LENGTH
			|| preg_match( '/[\s,;<>()"\'\\\\]/u', $value )
			|| 1 !== substr_count( $value, '@' )
			|| ! is_email( $value )
			|| sanitize_email( $value ) !== $value
		) {
			return null;
		}

		return $value;
	}

	/**
	 * Whether a value names an event selection: every local event, or the slug
	 * of an event source.
	 *
	 * @param mixed $value Raw selection.
	 * @return bool
	 */
	public static function valid_selection( $value ) {
		return is_string( $value )
			&& ( self::LOCAL_EVENTS === $value || ( '' !== $value && sanitize_title( $value ) === $value ) );
	}
}
