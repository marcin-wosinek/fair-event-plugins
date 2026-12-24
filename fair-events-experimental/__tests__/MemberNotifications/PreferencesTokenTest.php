<?php
/**
 * Tests for the tokens of private preferences links (#2608).
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\MemberNotifications;

use FairEventsExperimental\MemberNotifications\PreferencesToken;
use FairEventsShared\Security\SignedLinkToken;
use PHPUnit\Framework\TestCase;

/**
 * Tests PreferencesToken.
 */
class PreferencesTokenTest extends TestCase {

	/**
	 * A token gives back its member and generation until it expires.
	 */
	public function test_round_trip_and_expiry() {
		$token = PreferencesToken::encode( 7, 'abc123', 2000 );
		$this->assertSame(
			array(
				'member_id'  => 7,
				'generation' => 'abc123',
			),
			PreferencesToken::decode( $token, 1999 )
		);
		$this->assertNull( PreferencesToken::decode( $token, 2000 ) );
	}

	/**
	 * Tokens of other features, members or with other fields are refused.
	 */
	public function test_refuses_foreign_tokens() {
		$this->assertNull( PreferencesToken::decode( '', 1 ) );
		$this->assertNull( PreferencesToken::decode( 'nonsense', 1 ) );
		$this->assertNull( PreferencesToken::decode( SignedLinkToken::encode( 'fair_audience_subscription_', array( 7, 'abc123', 2000 ) ), 1 ) );
		$this->assertNull( PreferencesToken::decode( SignedLinkToken::encode( PreferencesToken::CONTEXT, array( 0, 'abc123', 2000 ) ), 1 ) );
		$this->assertNull( PreferencesToken::decode( SignedLinkToken::encode( PreferencesToken::CONTEXT, array( 7, 'abc123' ) ), 1 ) );
	}
}
