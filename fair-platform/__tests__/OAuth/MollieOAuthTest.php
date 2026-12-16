<?php
/**
 * MollieOAuth tests: requested permissions, refresh payload, and where an
 * authorization error may be returned (#1693).
 *
 * @package FairPlatform
 */

namespace FairPlatform\Tests\OAuth;

use PHPUnit\Framework\TestCase;
use FairPlatform\OAuth\MollieOAuth;

/**
 * Unit tests for the side-effect-free parts of the Mollie OAuth flow.
 */
class MollieOAuthTest extends TestCase {

	/** A site that does not ask for settlement access gets today's permissions. */
	public function test_default_scope_is_the_existing_permission_set() {
		$this->assertSame(
			'payments.read payments.write refunds.read refunds.write organizations.read profiles.read profiles.write balances.read',
			MollieOAuth::authorization_scope( false )
		);
	}

	/** Settlement access adds exactly one permission to the existing set. */
	public function test_settlement_access_appends_only_settlements_read() {
		$this->assertSame(
			MollieOAuth::authorization_scope( false ) . ' settlements.read',
			MollieOAuth::authorization_scope( true )
		);
	}

	/** Only the literal flag requests settlement access; no scope list is accepted. */
	public function test_settlement_access_flag_is_bounded() {
		$this->assertTrue( MollieOAuth::is_settlement_access_requested( '1' ) );

		foreach ( array( '', '0', 'true', 'settlements.read', 'payments.read settlements.read', 1, true, null ) as $value ) {
			$this->assertFalse( MollieOAuth::is_settlement_access_requested( $value ) );
		}
	}

	/** A refresh response without scope metadata does not invent any. */
	public function test_refresh_data_omits_scope_and_refresh_token_when_mollie_omits_them() {
		$data = MollieOAuth::refresh_response_data(
			array(
				'access_token' => 'access_new',
				'expires_in'   => 1800,
			)
		);

		$this->assertSame(
			array(
				'access_token' => 'access_new',
				'expires_in'   => 1800,
			),
			$data
		);
	}

	/** Scope and a rotated refresh token are passed through as Mollie returned them. */
	public function test_refresh_data_passes_scope_and_rotated_refresh_token_through() {
		$data = MollieOAuth::refresh_response_data(
			array(
				'access_token'  => 'access_new',
				'refresh_token' => 'refresh_new',
				'scope'         => 'payments.read settlements.read',
			)
		);

		$this->assertSame( 'access_new', $data['access_token'] );
		$this->assertSame( 3600, $data['expires_in'] );
		$this->assertSame( 'payments.read settlements.read', $data['scope'] );
		$this->assertSame( 'refresh_new', $data['refresh_token'] );
	}

	/** Empty or non-string values are treated as absent. */
	public function test_refresh_data_ignores_empty_scope_and_refresh_token() {
		$data = MollieOAuth::refresh_response_data(
			array(
				'access_token'  => 'access_new',
				'refresh_token' => '',
				'scope'         => array( 'settlements.read' ),
			)
		);

		$this->assertArrayNotHasKey( 'scope', $data );
		$this->assertArrayNotHasKey( 'refresh_token', $data );
	}

	/** A cancellation with valid stored state goes back to that site, with its own state. */
	public function test_error_is_returned_to_the_site_named_by_stored_state() {
		$url = MollieOAuth::error_return_url(
			array(
				'return_url'   => 'https://site.test/wp-admin/admin.php?page=fair-payments-connector-settings',
				'client_state' => 'client-state-1',
			),
			'access_denied',
			'The user cancelled & left'
		);

		$this->assertSame(
			'https://site.test/wp-admin/admin.php?page=fair-payments-connector-settings&error=access_denied&error_description=The%20user%20cancelled%20%26%20left&state=client-state-1',
			$url
		);
	}

	/** Without stored state there is no site to return the error to. */
	public function test_error_is_not_returned_anywhere_without_valid_stored_state() {
		$this->assertSame( '', MollieOAuth::error_return_url( false, 'access_denied', 'Cancelled' ) );
		$this->assertSame( '', MollieOAuth::error_return_url( array(), 'access_denied', 'Cancelled' ) );
		$this->assertSame(
			'',
			MollieOAuth::error_return_url( array( 'client_state' => 'x' ), 'access_denied', 'Cancelled' )
		);
	}

	/** The fingerprint is keyed and stable, and never contains the token. */
	public function test_refresh_token_fingerprint_is_keyed_and_hides_the_token() {
		$fingerprint = MollieOAuth::refresh_token_fingerprint( 'refresh_abc', 'key-1' );

		$this->assertMatchesRegularExpression( '/^[0-9a-f]{64}$/', $fingerprint );
		$this->assertSame( $fingerprint, MollieOAuth::refresh_token_fingerprint( 'refresh_abc', 'key-1' ) );
		$this->assertNotSame( $fingerprint, MollieOAuth::refresh_token_fingerprint( 'refresh_abc', 'key-2' ) );
		$this->assertNotSame( $fingerprint, MollieOAuth::refresh_token_fingerprint( 'refresh_abd', 'key-1' ) );
		$this->assertNotSame( hash( 'sha256', 'refresh_abc' ), $fingerprint );
		$this->assertStringNotContainsString( 'refresh_abc', $fingerprint );
	}

	/** Without a token or a key there is nothing to bind. */
	public function test_refresh_token_fingerprint_needs_a_token_and_a_key() {
		$this->assertNull( MollieOAuth::refresh_token_fingerprint( '', 'key-1' ) );
		$this->assertNull( MollieOAuth::refresh_token_fingerprint( null, 'key-1' ) );
		$this->assertNull( MollieOAuth::refresh_token_fingerprint( array( 'x' ), 'key-1' ) );
		$this->assertNull( MollieOAuth::refresh_token_fingerprint( 'refresh_abc', '' ) );
	}

	/** Only a different, non-empty rotated token moves the binding. */
	public function test_rotated_fingerprint_only_for_a_new_refresh_token() {
		$body = array( 'access_token' => 'access_new' );

		$this->assertNull( MollieOAuth::rotated_refresh_token_fingerprint( $body, 'refresh_old', 'key-1' ) );
		$this->assertNull(
			MollieOAuth::rotated_refresh_token_fingerprint( $body + array( 'refresh_token' => '' ), 'refresh_old', 'key-1' )
		);
		$this->assertNull(
			MollieOAuth::rotated_refresh_token_fingerprint( $body + array( 'refresh_token' => 'refresh_old' ), 'refresh_old', 'key-1' )
		);
		$this->assertSame(
			MollieOAuth::refresh_token_fingerprint( 'refresh_new', 'key-1' ),
			MollieOAuth::rotated_refresh_token_fingerprint( $body + array( 'refresh_token' => 'refresh_new' ), 'refresh_old', 'key-1' )
		);
	}

	/**
	 * Valid handoff authorize request parameters (#2741).
	 *
	 * @return array<string,string>
	 */
	private function handoff_params() {
		return array(
			'protocol'       => '2',
			'site_url'       => 'https://example.org/',
			'return_url'     => 'https://example.org/wp-admin/admin.php?page=fair-events-settings&tab=payments',
			'code_challenge' => str_repeat( 'a', 43 ),
			'state'          => str_repeat( 'b', 32 ),
		);
	}

	/** A request without the protocol keeps the token return URL. */
	public function test_request_without_protocol_is_legacy() {
		$params = $this->handoff_params();
		unset( $params['protocol'] );

		$this->assertNull( MollieOAuth::handoff_request( $params ) );
	}

	/** A valid handoff request names the site and its challenge. */
	public function test_valid_handoff_request() {
		$this->assertSame(
			array(
				'site_url'       => 'https://example.org',
				'code_challenge' => str_repeat( 'a', 43 ),
			),
			MollieOAuth::handoff_request( $this->handoff_params() )
		);
	}

	/** A handoff request with any invalid part is refused, not downgraded. */
	public function test_invalid_handoff_requests_are_refused() {
		$cases = array(
			array( 'protocol' => '1' ),
			array( 'code_challenge' => 'short' ),
			array( 'state' => 'bad state' ),
			array( 'return_url' => 'http://example.org/wp-admin/admin.php?page=fair-events-settings&tab=payments' ),
			array( 'return_url' => 'https://example.org/wp-admin/admin.php?page=fair-payments-connector-settings' ),
			array( 'return_url' => 'https://example.org/wp-admin/admin.php?page=fair-events-settings&tab=payments&x=1' ),
			array( 'return_url' => 'https://evil.example/wp-admin/admin.php?page=fair-events-settings&tab=payments' ),
		);

		foreach ( $cases as $override ) {
			$this->assertFalse( MollieOAuth::handoff_request( array_merge( $this->handoff_params(), $override ) ), wp_json_encode( $override ) );
		}
	}

	/** Only the handoff code and the site's state go back in the return URL. */
	public function test_handoff_return_url_carries_no_tokens() {
		$url = MollieOAuth::handoff_return_url(
			array(
				'return_url'   => 'https://example.org/wp-admin/admin.php?page=fair-events-settings&tab=payments',
				'client_state' => 'state_1234567890abcdef',
			),
			'handoff-code'
		);

		$this->assertSame( 'https://example.org/wp-admin/admin.php?page=fair-events-settings&tab=payments&mollie_handoff=handoff-code&state=state_1234567890abcdef', $url );
	}

	/**
	 * A stored handoff payload for a verifier.
	 *
	 * @param string $verifier Verifier.
	 * @return array
	 */
	private function handoff_payload( $verifier ) {
		return MollieOAuth::handoff_payload(
			array(
				'access_token'    => 'access_1',
				'refresh_token'   => 'refresh_1',
				'expires_in'      => 3600,
				'scope'           => 'payments.read',
				'organization_id' => 'org_1',
				'testmode'        => 1,
				'site_data'       => array(
					'handoff_site_url' => 'https://example.org',
					'code_challenge'   => \FairPlatform\OAuth\InstagramUnifiedLogin::code_challenge( $verifier ),
				),
			),
			'pfl_1'
		);
	}

	/** The right verifier and site redeem the tokens, without the binding data. */
	public function test_redemption_returns_credentials() {
		$verifier = str_repeat( 'v', 64 );

		$this->assertSame(
			array(
				'access_token'    => 'access_1',
				'refresh_token'   => 'refresh_1',
				'expires_in'      => 3600,
				'scope'           => 'payments.read',
				'organization_id' => 'org_1',
				'profile_id'      => 'pfl_1',
				'test_mode'       => true,
			),
			MollieOAuth::redemption( $this->handoff_payload( $verifier ), $verifier, 'https://example.org/' )
		);
	}

	/** A wrong verifier, another site, or a used code redeems nothing. */
	public function test_redemption_is_refused() {
		$verifier = str_repeat( 'v', 64 );
		$payload  = $this->handoff_payload( $verifier );

		$this->assertNull( MollieOAuth::redemption( $payload, str_repeat( 'w', 64 ), 'https://example.org' ) );
		$this->assertNull( MollieOAuth::redemption( $payload, $verifier, 'https://other.example' ) );
		$this->assertNull( MollieOAuth::redemption( null, $verifier, 'https://example.org' ) );
	}
}
