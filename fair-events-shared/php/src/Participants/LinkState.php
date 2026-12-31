<?php
/**
 * Why a record does or doesn't name a participant.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared\Participants;

defined( 'WPINC' ) || die;

/**
 * States of a nullable participant link (#2943).
 *
 * An empty link alone doesn't say whether a participant was never linked or
 * was removed on purpose, so each link column has a state column beside it.
 * Automatic matching may fill an empty link only in the NEVER_LINKED state,
 * which is written only when a record is created without a participant.
 * Links that were empty before the state existed stay UNKNOWN.
 *
 * No state keeps who the former participant was.
 */
class LinkState {

	/**
	 * Empty for a reason nobody recorded. Never filled automatically.
	 */
	const UNKNOWN = 'unknown';

	/**
	 * Created without a participant. Automatic matching may fill it.
	 */
	const NEVER_LINKED = 'never_linked';

	/**
	 * Names a participant.
	 */
	const LINKED = 'linked';

	/**
	 * The participant was removed on purpose. Never filled automatically.
	 */
	const CLEARED = 'cleared';

	/**
	 * State of a record being created.
	 *
	 * @param int|null    $participant_id Participant the record names, if any.
	 * @param string|null $inherited      State of the record this one derives
	 *                                    from; null when it derives from none.
	 * @return string
	 */
	public static function for_new( $participant_id, $inherited = null ) {
		if ( (int) $participant_id > 0 ) {
			return self::LINKED;
		}

		return null === $inherited ? self::NEVER_LINKED : self::for_empty( $inherited );
	}

	/**
	 * State an empty link takes over from another record's link. Anything but
	 * a proven never-linked or cleared origin stays unknown.
	 *
	 * @param string|null $state State of the other link.
	 * @return string
	 */
	public static function for_empty( $state ) {
		return in_array( $state, array( self::NEVER_LINKED, self::CLEARED ), true ) ? $state : self::UNKNOWN;
	}

	/**
	 * Whether automatic matching may fill this link.
	 *
	 * @param int|null    $participant_id Participant the record names, if any.
	 * @param string|null $state          Link state; null when it can't be read.
	 * @return bool
	 */
	public static function can_fill( $participant_id, $state ) {
		return (int) $participant_id <= 0 && self::NEVER_LINKED === $state;
	}
}
