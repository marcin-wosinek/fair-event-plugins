<?php
/**
 * Participation origin tests (#2927).
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Models;

use FairAudience\Models\EventParticipant;
use PHPUnit\Framework\TestCase;

/**
 * Verifies which role a participation has with and without a registration.
 */
class EventParticipantOriginTest extends TestCase {

	/**
	 * Build a participation.
	 *
	 * @param string      $label  Label.
	 * @param string|null $origin Origin, or null for a row without one.
	 * @return EventParticipant
	 */
	private function participation( $label, $origin ): EventParticipant {
		return new EventParticipant(
			array(
				'id'             => 1,
				'event_date_id'  => 2,
				'participant_id' => 3,
				'label'          => $label,
				'origin'         => $origin,
			)
		);
	}

	/**
	 * Rows without a known origin, or with an unexpected one, stay unknown.
	 */
	public function test_missing_origin_is_unknown(): void {
		$this->assertSame( 'unknown', $this->participation( 'signed_up', null )->origin );
		$this->assertSame( 'unknown', $this->participation( 'signed_up', 'other' )->origin );
	}

	/**
	 * The first independent role is kept through a payment and its
	 * confirmation, and returns with nothing left of the registration.
	 */
	public function test_independent_role_returns_after_registration(): void {
		$participation = $this->participation( 'interested', 'independent' );

		$participation->raise_for_registration( 'pending_payment' );
		$participation->payment_expires_at = '2035-01-01 00:00:00';
		$participation->ticket_type_id     = 9;
		$participation->raise_for_registration( 'signed_up' );
		$this->assertSame( 'signed_up', $participation->label );
		$this->assertSame( 'interested', $participation->independent_label );

		$this->assertTrue( $participation->restore_independent_role() );
		$this->assertSame( 'interested', $participation->label );
		$this->assertNull( $participation->independent_label );
		$this->assertNull( $participation->ticket_type_id );
		$this->assertNull( $participation->payment_expires_at );
	}

	/**
	 * Nothing is remembered or restored for other origins.
	 */
	public function test_other_origins_have_no_role_to_restore(): void {
		foreach ( array( 'registration', 'unknown' ) as $origin ) {
			$participation = $this->participation( 'interested', $origin );
			$participation->raise_for_registration( 'signed_up' );

			$this->assertNull( $participation->independent_label );
			$this->assertFalse( $participation->restore_independent_role() );
			$this->assertSame( 'signed_up', $participation->label );
		}
	}

	/**
	 * A role an organizer changes stands on its own; choosing the same one
	 * again changes nothing.
	 */
	public function test_organizer_role_is_independent(): void {
		$participation = $this->participation( 'signed_up', 'registration' );
		$participation->set_independent_role( 'signed_up' );
		$this->assertSame( 'registration', $participation->origin );

		$participation->set_independent_role( 'collaborator' );
		$this->assertSame( 'independent', $participation->origin );
		$this->assertSame( 'collaborator', $participation->label );
	}

	/**
	 * Interest expressed by someone registered outlives the registration,
	 * and doesn't guess about rows of unknown origin.
	 */
	public function test_interest_of_a_registered_person_is_kept(): void {
		$participation = $this->participation( 'signed_up', 'registration' );
		$this->assertTrue( $participation->establish_independently( 'interested' ) );
		$this->assertSame( 'signed_up', $participation->label );
		$this->assertTrue( $participation->restore_independent_role() );
		$this->assertSame( 'interested', $participation->label );

		$this->assertFalse( $this->participation( 'signed_up', 'unknown' )->establish_independently( 'interested' ) );
	}
}
