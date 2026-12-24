<?php
/**
 * Tokens of the private notification preferences links.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsShared\Security\SignedLinkToken;

defined( 'WPINC' ) || die;

/**
 * A signed token naming the member, the link's revocable generation and
 * when it expires. The signature alone grants nothing: the generation must
 * still be the member's current one, which {@see Preferences::for_token()}
 * checks on every read and write.
 */
class PreferencesToken {
	public const CONTEXT       = 'fair_events_member_notifications_';
	public const LIFETIME_DAYS = 90;

	/**
	 * Create a token.
	 *
	 * @param int    $member_id  Team member ID.
	 * @param string $generation Link generation.
	 * @param int    $expires    Unix time the link stops working.
	 * @return string
	 */
	public static function encode( $member_id, $generation, $expires ) {
		return SignedLinkToken::encode( self::CONTEXT, array( (int) $member_id, (string) $generation, (int) $expires ) );
	}

	/**
	 * Read a token with a valid signature that has not expired.
	 *
	 * @param string   $token Token.
	 * @param int|null $now   Unix time, for tests.
	 * @return array{member_id: int, generation: string}|null
	 */
	public static function decode( $token, $now = null ) {
		$fields = SignedLinkToken::decode( self::CONTEXT, (string) $token, 3 );
		if ( null === $fields ) {
			return null;
		}
		$member_id = SignedLinkToken::parse_id( $fields[0] );
		$expires   = SignedLinkToken::parse_id( $fields[2] );
		if ( null === $member_id || null === $expires || $expires <= ( null === $now ? time() : (int) $now ) ) {
			return null;
		}
		return array(
			'member_id'  => $member_id,
			'generation' => $fields[1],
		);
	}
}
