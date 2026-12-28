<?php
/**
 * MailingRequestUpgrade tests.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Database;

use FairAudience\Database\MailingRequestUpgrade;
use PHPUnit\Framework\TestCase;

/**
 * What each kind of pending profile becomes. Writing it is covered by
 * MailingRequestUpgrade.api.spec.js.
 */
class MailingRequestUpgradeTest extends TestCase {

	/**
	 * Plan a pending profile last changed two days ago.
	 *
	 * @param array $row Fields that differ from an unconfirmed marketing signup.
	 * @return array
	 */
	private function plan( array $row ): array {
		return MailingRequestUpgrade::plan(
			$row + array(
				'id'                  => 7,
				'email_profile'       => 'marketing',
				'updated_at'          => '2026-06-08 10:00:00',
				'token_id'            => null,
				'token_expires_at'    => null,
				'pending_preferences' => null,
				'consent_source'      => null,
			),
			strtotime( '2026-06-10 10:00:00 UTC' )
		);
	}

	/** No profile keeps or gains marketing permission. */
	public function test_nothing_is_granted() {
		foreach ( array( 'marketing', 'minimal', 'declined' ) as $profile ) {
			foreach ( array( null, 'csv_import', 'verbal_admin' ) as $source ) {
				$plan = $this->plan(
					array(
						'email_profile'  => $profile,
						'consent_source' => $source,
					)
				);
				$this->assertSame( 'declined' === $profile ? 'declined' : 'minimal', $plan['email_profile'] );
			}
		}
	}

	/** An unconfirmed signup keeps the rest of its week. */
	public function test_marketing_signup_keeps_its_deadline() {
		$plan = $this->plan( array() );

		$this->assertSame( 'confirmed', $plan['status'] );
		$this->assertSame( '2026-06-15 10:00:00', $plan['request']['expires_at'] );
		$this->assertFalse( $plan['request']['import_protected'] );
		$this->assertFalse( $plan['keeps_link'] );
	}

	/** A valid link keeps working for its whole time, with its choices. */
	public function test_valid_link_is_carried_over() {
		$plan = $this->plan(
			array(
				'updated_at'          => '2026-06-04 10:00:00',
				'token_id'            => 3,
				'token_expires_at'    => '2026-06-12 09:00:00',
				'pending_preferences' => '{"feed_ids":[2]}',
			)
		);

		$this->assertTrue( $plan['keeps_link'] );
		$this->assertSame( '2026-06-12 09:00:00', $plan['request']['expires_at'] );
		$this->assertSame( array( 'feed_ids' => array( 2 ) ), $plan['request']['preferences'] );
	}

	/** An imported preference stays protected, and its profile unconfirmed. */
	public function test_imported_marketing_never_expires() {
		$plan = $this->plan( array( 'consent_source' => 'csv_import' ) );

		$this->assertSame( 'pending', $plan['status'] );
		$this->assertTrue( $plan['request']['import_protected'] );
		$this->assertNull( $plan['request']['expires_at'] );
	}

	/** An import without a marketing preference asked for nothing. */
	public function test_imported_minimal_has_no_request() {
		$plan = $this->plan(
			array(
				'email_profile'  => 'minimal',
				'consent_source' => 'csv_import',
			)
		);

		$this->assertNull( $plan['request'] );
		$this->assertSame( 'pending', $plan['status'] );
	}

	/** Form requests had no deadline and get a week, with or without a link. */
	public function test_form_requests_get_a_week() {
		foreach ( array( null, '2026-06-11 10:00:00', '2026-06-09 10:00:00' ) as $link ) {
			$plan = $this->plan(
				array(
					'email_profile'    => 'declined',
					'token_id'         => $link ? 3 : null,
					'token_expires_at' => $link,
				)
			);

			$this->assertSame( '2026-06-17 10:00:00', $plan['request']['expires_at'] );
			$this->assertSame( '2026-06-11 10:00:00' === $link, $plan['keeps_link'] );
			$this->assertSame( 'confirmed', $plan['status'] );
		}
	}

	/** A weekly-only link is not a mailing request and is not turned into one. */
	public function test_weekly_only_link_is_no_request() {
		$weekly = array(
			'token_id'            => 3,
			'token_expires_at'    => '2026-06-11 10:00:00',
			'pending_preferences' => '{"feed_ids":[2],"marketing":false}',
		);

		$this->assertNull( $this->plan( $weekly + array( 'email_profile' => 'minimal' ) )['request'] );

		// The profile's own marketing request is separate from that link.
		$plan = $this->plan( $weekly );
		$this->assertNotNull( $plan['request'] );
		$this->assertFalse( $plan['keeps_link'] );
		$this->assertSame( array(), $plan['request']['preferences'] );
	}
}
