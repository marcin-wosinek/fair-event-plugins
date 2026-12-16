<?php
/**
 * Fair Events Mollie grant adapter unit tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Mollie;

use FairEvents\Mollie\Grant;
use FairEventsShared\Payments\MollieGrant;
use PHPUnit\Framework\TestCase;

/**
 * Covers what Fair Events adds to the shared grant (#2741): the payment
 * mode the organizer chose is kept, Mollie's mode report is ignored, and
 * outcomes become messages.
 */
class GrantTest extends TestCase {

	/**
	 * Start with no grant.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']              = array();
		$GLOBALS['_fair_test_transients']           = array();
		$GLOBALS['_fair_test_remote_post_requests'] = array();
		$GLOBALS['_fair_test_filters']              = array(
			MollieGrant::LOCK_WAIT_FILTER => static function () {
				return 0;
			},
		);
	}

	/**
	 * Clean up the shared stub state.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_filters'] );
	}

	/**
	 * Redeemed credentials, as the OAuth service hands them over.
	 *
	 * @param array $overrides Values to change.
	 * @return array
	 */
	private function redeemed( array $overrides = array() ) {
		return array_merge(
			array(
				'access_token'    => 'access_new',
				'refresh_token'   => 'refresh_new',
				'expires_in'      => 3600,
				'organization_id' => 'org_new',
				'profile_id'      => 'pfl_new',
				'scope'           => 'payments.read payments.write refunds.read refunds.write',
				'test_mode'       => false,
			),
			$overrides
		);
	}

	/**
	 * A first connection starts in test mode whatever mollie reports.
	 *
	 * @return void
	 */
	public function test_a_first_connection_starts_in_test_mode_whatever_mollie_reports() {
		$this->assertTrue( Grant::store( $this->redeemed() ) );

		$this->assertSame( 'test', Grant::summary()['mode'] );
	}

	/**
	 * A reconnect keeps the chosen mode.
	 *
	 * @return void
	 */
	public function test_a_reconnect_keeps_the_chosen_mode() {
		update_option( MollieGrant::MODE, 'live' );

		$this->assertTrue( Grant::store( $this->redeemed( array( 'test_mode' => true ) ) ) );

		$this->assertSame( 'live', Grant::summary()['mode'] );
	}

	/**
	 * Set mode stores only test or live.
	 *
	 * @return void
	 */
	public function test_set_mode_stores_only_test_or_live() {
		Grant::set_mode( 'live' );
		$this->assertSame( 'live', get_option( MollieGrant::MODE ) );

		Grant::set_mode( 'other' );
		$this->assertSame( 'test', get_option( MollieGrant::MODE ) );
	}

	/**
	 * An authorization without a profile changes nothing.
	 *
	 * @return void
	 */
	public function test_an_authorization_without_a_profile_changes_nothing() {
		$result = Grant::store( $this->redeemed( array( 'profile_id' => '' ) ) );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'mollie_authorization_incomplete', $result->get_error_code() );
		$this->assertSame( array(), $GLOBALS['_fair_test_options'] );
	}

	/**
	 * Summary tells unrecorded scopes from missing ones.
	 *
	 * @return void
	 */
	public function test_summary_tells_unrecorded_scopes_from_missing_ones() {
		Grant::store( $this->redeemed( array( 'scope' => '' ) ) );
		$legacy = Grant::summary();
		$this->assertFalse( $legacy['scopes_recorded'] );
		$this->assertSame( array(), $legacy['missing_scopes'] );

		Grant::store( $this->redeemed( array( 'scope' => 'payments.read payments.write' ) ) );
		$narrow = Grant::summary();
		$this->assertTrue( $narrow['scopes_recorded'] );
		$this->assertSame( array( 'refunds.read', 'refunds.write' ), $narrow['missing_scopes'] );
	}

	/**
	 * Settlement access is requested again on reconnect.
	 *
	 * @return void
	 */
	public function test_settlement_access_is_requested_again_on_reconnect() {
		$this->assertFalse( Grant::wants_settlement_access() );

		Grant::store( $this->redeemed( array( 'scope' => 'payments.read settlements.read' ) ) );

		$this->assertTrue( Grant::wants_settlement_access() );
	}

	/**
	 * A lost grant needs a reconnect without any call.
	 *
	 * @return void
	 */
	public function test_a_lost_grant_needs_a_reconnect_without_any_call() {
		Grant::store( $this->redeemed() );
		update_option( MollieGrant::CONNECTED, false );

		$result = Grant::access_token();

		$this->assertSame( 'mollie_reconnect_required', $result->get_error_code() );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_post_requests'] );
	}
}
