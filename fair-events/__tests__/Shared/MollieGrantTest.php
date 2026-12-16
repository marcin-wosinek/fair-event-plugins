<?php
/**
 * MollieGrant unit tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Shared;

use FairEventsShared\Payments\MollieGrant;
use PHPUnit\Framework\TestCase;
use WP_Error;

/**
 * Covers the shared Mollie grant (#2741): replacing a grant, the payment
 * mode, scopes, refresh and rotation, and the lock that keeps a refresh
 * and a replacement from overwriting each other.
 */
class MollieGrantTest extends TestCase {

	private const SERVICE = 'https://oauth.example.test';

	/**
	 * A connected site whose access token is still valid.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']              = array(
			MollieGrant::ACCESS_TOKEN  => 'access_old',
			MollieGrant::REFRESH_TOKEN => 'refresh_old',
			MollieGrant::EXPIRES       => time() + 3600,
			MollieGrant::CONNECTED     => true,
			MollieGrant::ORGANIZATION  => 'org_old',
			MollieGrant::PROFILE       => 'pfl_old',
			MollieGrant::SCOPES        => array( 'payments.read', 'settlements.read' ),
		);
		$GLOBALS['_fair_test_transients']           = array(
			'fair_payment_connection_overview_test' => array( 'cached' ),
		);
		$GLOBALS['_fair_test_remote_post_requests'] = array();
		$GLOBALS['_fair_test_filters']              = array(
			MollieGrant::LOCK_WAIT_FILTER => static function () {
				return 0;
			},
		);
		unset( $GLOBALS['_fair_test_remote_post_response'] );
	}

	/**
	 * Clean up the shared stub state.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_filters'], $GLOBALS['_fair_test_remote_post_response'] );
	}

	/**
	 * Redeemed credentials.
	 *
	 * @param array $overrides Values to change.
	 * @return array
	 */
	private function credentials( array $overrides = array() ) {
		return array_merge(
			array(
				'access_token'    => 'access_new',
				'refresh_token'   => 'refresh_new',
				'expires_in'      => 3600,
				'organization_id' => 'org_new',
				'profile_id'      => 'pfl_new',
				'scope'           => 'payments.read payments.write refunds.read refunds.write',
			),
			$overrides
		);
	}

	/**
	 * Queue the OAuth service's refresh answer.
	 *
	 * @param int   $code HTTP status.
	 * @param mixed $body Decoded body.
	 * @return void
	 */
	private function refresh_answers( $code, $body ) {
		$GLOBALS['_fair_test_remote_post_response'] = array(
			'response' => array( 'code' => $code ),
			'body'     => is_string( $body ) ? $body : wp_json_encode( $body ),
		);
	}

	/**
	 * A successful refresh answer.
	 *
	 * @param array $data Token data.
	 * @return void
	 */
	private function refresh_succeeds( array $data ) {
		$this->refresh_answers(
			200,
			array(
				'success' => true,
				'data'    => array( 'data' => $data ),
			)
		);
	}

	/**
	 * Expire the stored access token.
	 *
	 * @return void
	 */
	private function expire() {
		$GLOBALS['_fair_test_options'][ MollieGrant::EXPIRES ] = time() - 10;
	}

	/**
	 * Another request holds the lock.
	 *
	 * @param int $since When it took the lock.
	 * @return void
	 */
	private function lock_held( $since ) {
		$GLOBALS['_fair_test_options'][ MollieGrant::LOCK ] = $since;
	}

	/**
	 * Replace stores the grant and starts a new site in test mode.
	 *
	 * @return void
	 */
	public function test_replace_stores_the_grant_and_starts_a_new_site_in_test_mode() {
		unset( $GLOBALS['_fair_test_options'][ MollieGrant::MODE ] );

		$this->assertSame( MollieGrant::STORED, MollieGrant::replace( $this->credentials() ) );

		$this->assertSame( 'access_new', get_option( MollieGrant::ACCESS_TOKEN ) );
		$this->assertSame( 'refresh_new', get_option( MollieGrant::REFRESH_TOKEN ) );
		$this->assertSame( 'org_new', get_option( MollieGrant::ORGANIZATION ) );
		$this->assertSame( 'pfl_new', get_option( MollieGrant::PROFILE ) );
		$this->assertTrue( get_option( MollieGrant::CONNECTED ) );
		$this->assertSame( 'test', get_option( MollieGrant::MODE ) );
		$this->assertSame( array( 'payments.read', 'payments.write', 'refunds.read', 'refunds.write' ), MollieGrant::scopes() );
		$this->assertGreaterThan( time() + 3500, get_option( MollieGrant::EXPIRES ) );
		$this->assertFalse( get_transient( 'fair_payment_connection_overview_test' ) );
		$this->assertFalse( get_option( MollieGrant::LOCK ), 'The lock is released.' );
	}

	/**
	 * Replace without a mode keeps the chosen mode.
	 *
	 * @return void
	 */
	public function test_replace_without_a_mode_keeps_the_chosen_mode() {
		$GLOBALS['_fair_test_options'][ MollieGrant::MODE ] = 'live';

		$this->assertSame( MollieGrant::STORED, MollieGrant::replace( $this->credentials() ) );

		$this->assertSame( 'live', get_option( MollieGrant::MODE ) );
	}

	/**
	 * Replace with a mode sets it.
	 *
	 * @return void
	 */
	public function test_replace_with_a_mode_sets_it() {
		$GLOBALS['_fair_test_options'][ MollieGrant::MODE ] = 'live';

		$this->assertSame( MollieGrant::STORED, MollieGrant::replace( $this->credentials(), 'test' ) );

		$this->assertSame( 'test', get_option( MollieGrant::MODE ) );
	}

	/**
	 * Replace without scopes forgets the previous ones.
	 *
	 * @return void
	 */
	public function test_replace_without_scopes_forgets_the_previous_ones() {
		MollieGrant::replace( $this->credentials( array( 'scope' => '' ) ) );

		$this->assertNull( MollieGrant::scopes() );
	}

	/**
	 * Incomplete authorization changes nothing.
	 *
	 * @return void
	 */
	public function test_incomplete_authorization_changes_nothing() {
		$before = $GLOBALS['_fair_test_options'];

		$this->assertSame( MollieGrant::INCOMPLETE, MollieGrant::replace( $this->credentials( array( 'refresh_token' => '' ) ) ) );
		$this->assertSame( MollieGrant::INCOMPLETE, MollieGrant::replace( $this->credentials( array( 'expires_in' => 0 ) ) ) );

		$this->assertSame( $before, $GLOBALS['_fair_test_options'] );
	}

	/**
	 * Replace waits for a refresh in flight and changes nothing.
	 *
	 * @return void
	 */
	public function test_replace_waits_for_a_refresh_in_flight_and_changes_nothing() {
		$this->lock_held( time() );
		$before = $GLOBALS['_fair_test_options'];

		$this->assertSame( MollieGrant::BUSY, MollieGrant::replace( $this->credentials() ) );

		$this->assertSame( $before, $GLOBALS['_fair_test_options'], 'The refreshing request keeps its lock and tokens.' );
	}

	/**
	 * Valid token is used without any call.
	 *
	 * @return void
	 */
	public function test_valid_token_is_used_without_any_call() {
		$result = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::CURRENT, $result['status'] );
		$this->assertSame( 'access_old', $result['token'] );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_post_requests'] );
	}

	/**
	 * Expired token refreshes once and stores the rotated pair.
	 *
	 * @return void
	 */
	public function test_expired_token_refreshes_once_and_stores_the_rotated_pair() {
		$this->expire();
		$this->refresh_succeeds(
			array(
				'access_token'  => 'access_refreshed',
				'refresh_token' => 'refresh_rotated',
				'expires_in'    => 3600,
			)
		);

		$result = MollieGrant::access_token( self::SERVICE . '/' );

		$this->assertSame( MollieGrant::REFRESHED, $result['status'] );
		$this->assertSame( 'access_refreshed', $result['token'] );
		$this->assertCount( 1, $GLOBALS['_fair_test_remote_post_requests'] );
		$this->assertSame( self::SERVICE . '/oauth/refresh', $GLOBALS['_fair_test_remote_post_requests'][0]['url'] );
		$this->assertSame( 'refresh_old', $GLOBALS['_fair_test_remote_post_requests'][0]['args']['body']['refresh_token'] );
		$this->assertSame( 'refresh_rotated', get_option( MollieGrant::REFRESH_TOKEN ) );
		$this->assertGreaterThan( time() + 3500, get_option( MollieGrant::EXPIRES ) );
		$this->assertSame( array( 'payments.read', 'settlements.read' ), MollieGrant::scopes(), 'A refresh without scopes keeps the recorded ones.' );
		$this->assertFalse( get_option( MollieGrant::LOCK ), 'The lock is released.' );
	}

	/**
	 * Refresh reporting scopes records them.
	 *
	 * @return void
	 */
	public function test_refresh_reporting_scopes_records_them() {
		$this->expire();
		$this->refresh_succeeds(
			array(
				'access_token' => 'access_refreshed',
				'expires_in'   => 3600,
				'scope'        => 'payments.read refunds.read',
			)
		);

		MollieGrant::access_token( self::SERVICE );

		$this->assertSame( 'refresh_old', get_option( MollieGrant::REFRESH_TOKEN ), 'An unrotated refresh token is kept.' );
		$this->assertSame( array( 'payments.read', 'refunds.read' ), MollieGrant::scopes() );
	}

	/**
	 * A refresh in another request makes this one wait without calling.
	 *
	 * @return void
	 */
	public function test_a_refresh_in_another_request_makes_this_one_wait_without_calling() {
		$this->expire();
		$this->lock_held( time() );

		$result = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::BUSY, $result['status'] );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_post_requests'] );
		$this->assertSame( 'refresh_old', get_option( MollieGrant::REFRESH_TOKEN ) );
	}

	/**
	 * A token refreshed while waiting is used instead of refreshing again.
	 *
	 * @return void
	 */
	public function test_a_token_refreshed_while_waiting_is_used_instead_of_refreshing_again() {
		$this->expire();
		$this->lock_held( time() );
		// The other request finishes while this one waits for the lock.
		$GLOBALS['_fair_test_filters'][ MollieGrant::LOCK_WAIT_FILTER ] = static function () {
			$GLOBALS['_fair_test_options'][ MollieGrant::ACCESS_TOKEN ]  = 'access_by_other';
			$GLOBALS['_fair_test_options'][ MollieGrant::REFRESH_TOKEN ] = 'refresh_by_other';
			$GLOBALS['_fair_test_options'][ MollieGrant::EXPIRES ]       = time() + 3600;
			unset( $GLOBALS['_fair_test_options'][ MollieGrant::LOCK ] );
			return 1;
		};

		$result = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::CURRENT, $result['status'] );
		$this->assertSame( 'access_by_other', $result['token'] );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_post_requests'], 'The newer refresh token is not spent again.' );
		$this->assertSame( 'refresh_by_other', get_option( MollieGrant::REFRESH_TOKEN ) );
	}

	/**
	 * An abandoned lock is replaced.
	 *
	 * @return void
	 */
	public function test_an_abandoned_lock_is_replaced() {
		$this->expire();
		$this->lock_held( time() - MollieGrant::LOCK_TTL - 5 );
		$this->refresh_succeeds(
			array(
				'access_token' => 'access_refreshed',
				'expires_in'   => 3600,
			)
		);

		$this->assertSame( MollieGrant::REFRESHED, MollieGrant::access_token( self::SERVICE )['status'] );
		$this->assertFalse( get_option( MollieGrant::LOCK ) );
	}

	/**
	 * Rejected refresh marks the grant lost once.
	 *
	 * @return void
	 */
	public function test_rejected_refresh_marks_the_grant_lost_once() {
		$this->expire();
		$this->refresh_answers( 400, array( 'success' => false ) );

		$first = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::LOST, $first['status'] );
		$this->assertSame( MollieGrant::LOST_REJECTED, $first['reason'] );
		$this->assertTrue( $first['was_connected'] );
		$this->assertFalse( get_option( MollieGrant::CONNECTED ) );
		$this->assertSame( 'refresh_old', get_option( MollieGrant::REFRESH_TOKEN ), 'The grant stays stored for diagnosis.' );

		$second = MollieGrant::access_token( self::SERVICE );
		$this->assertFalse( $second['was_connected'], 'An already lost grant is not reported again.' );
	}

	/**
	 * Malformed refresh answer marks the grant lost.
	 *
	 * @return void
	 */
	public function test_malformed_refresh_answer_marks_the_grant_lost() {
		$this->expire();
		$this->refresh_succeeds( array( 'access_token' => 'access_refreshed' ) );

		$result = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::LOST, $result['status'] );
		$this->assertSame( MollieGrant::LOST_MALFORMED, $result['reason'] );
	}

	/**
	 * Missing refresh token marks the grant lost without a call.
	 *
	 * @return void
	 */
	public function test_missing_refresh_token_marks_the_grant_lost_without_a_call() {
		$this->expire();
		unset( $GLOBALS['_fair_test_options'][ MollieGrant::REFRESH_TOKEN ] );

		$result = MollieGrant::access_token( self::SERVICE );

		$this->assertSame( MollieGrant::LOST_NO_REFRESH_TOKEN, $result['reason'] );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_post_requests'] );
	}

	/**
	 * Service errors keep the grant for a retry.
	 *
	 * @return void
	 */
	public function test_service_errors_keep_the_grant_for_a_retry() {
		$this->expire();
		$before = $GLOBALS['_fair_test_options'];

		$this->refresh_answers( 503, array( 'success' => false ) );
		$this->assertSame( MollieGrant::UNREACHABLE, MollieGrant::access_token( self::SERVICE )['status'] );

		$GLOBALS['_fair_test_remote_post_response'] = new WP_Error( 'http_request_failed', 'timeout' );
		$this->assertSame( MollieGrant::UNREACHABLE, MollieGrant::access_token( self::SERVICE )['status'] );

		$this->refresh_answers( 200, 'not json' );
		$this->assertSame( MollieGrant::UNREACHABLE, MollieGrant::access_token( self::SERVICE )['status'] );

		$this->assertSame( $before, $GLOBALS['_fair_test_options'] );
	}
}
