<?php
/**
 * TicketOperations compatibility tests.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Services;

use FairAudience\Services\TicketOperations;
use PHPUnit\Framework\TestCase;

/**
 * Creating, moving, assigning, cancelling and deleting a ticket, and changing
 * its activities, without Fair Events. All of them with it, and with an
 * outdated one, are covered against a real database by
 * TicketOperations.api.spec.js.
 */
class TicketOperationsTest extends TestCase {

	/**
	 * Without Fair Events' move service nothing is attempted, and the
	 * organizer is told what to install.
	 */
	public function test_move_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );

		$result = ( new TicketOperations() )->move(
			array(
				'ticket_id'          => 7,
				'from_event_date_id' => 1,
				'to_event_date_id'   => 2,
				'reason'             => null,
				'request_id'         => '',
				'user_id'            => 1,
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
		$this->assertStringContainsString( 'install or update Fair Events', $result->get_error_message() );
	}

	/**
	 * Without Fair Events' creation service the relationship is never
	 * written, and the organizer is told what to install.
	 */
	public function test_creation_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );
		$request         = array(
			'event_date_id'  => 1,
			'participant_id' => 2,
			'request_id'     => 'any-request-id-1234',
			'user_id'        => 1,
		);
		$saved           = false;

		$operations = new TicketOperations();
		$results    = array(
			$operations->replay_creation( $request ),
			$operations->create(
				$request,
				static function () use ( &$saved ) {
					$saved = true;
					return 5;
				}
			),
		);

		foreach ( $results as $result ) {
			$this->assertInstanceOf( \WP_Error::class, $result );
			$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
			$this->assertStringContainsString( 'install or update Fair Events', $result->get_error_message() );
		}
		$this->assertFalse( $saved );
	}

	/**
	 * Without Fair Events' revocation service nothing is attempted either.
	 */
	public function test_cancellation_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );

		$result = ( new TicketOperations() )->cancel( 7, 1 );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
		$this->assertSame( 'To cancel tickets, install or update Fair Events. Nothing was changed.', $result->get_error_message() );
	}

	/**
	 * Nor is anything deleted, or even read, without its deletion service.
	 */
	public function test_deletion_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );

		$result = ( new TicketOperations() )->delete( 1, 7 );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
		$this->assertStringContainsString( 'install or update Fair Events', $result->get_error_message() );
	}

	/**
	 * Only roles that came from a registration end with its last ticket.
	 *
	 * @param string      $origin            Stored origin.
	 * @param string|null $independent_label Role from before a registration.
	 * @param bool        $expected          Whether the role ends with the tickets.
	 */
	#[\PHPUnit\Framework\Attributes\DataProvider( 'provide_origins' )]
	public function test_which_roles_rest_on_a_registration( string $origin, ?string $independent_label, bool $expected ): void {
		$relationship = new \FairAudience\Models\EventParticipant(
			array(
				'label'             => 'signed_up',
				'origin'            => $origin,
				'independent_label' => $independent_label,
			)
		);

		$this->assertSame( $expected, $relationship->rests_on_registration() );
	}

	/**
	 * Origins and former roles.
	 *
	 * @return array<string, array{string, string|null, bool}>
	 */
	public static function provide_origins(): array {
		return array(
			'registration'       => array( 'registration', null, true ),
			'raised independent' => array( 'independent', 'interested', true ),
			'independent'        => array( 'independent', null, false ),
			'unknown'            => array( 'unknown', null, false ),
		);
	}

	/**
	 * Without Fair Events' assignment service no participant is looked up or
	 * created.
	 */
	public function test_assignment_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );
		$resolved        = false;

		$result = ( new TicketOperations() )->assign(
			array(
				'ticket_id'     => 7,
				'event_date_id' => 1,
				'request_id'    => 'any-request-id-1234',
				'user_id'       => 1,
			),
			static function () use ( &$resolved ) {
				$resolved = true;

				return 3;
			}
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
		$this->assertFalse( $resolved );
	}

	/**
	 * Without Fair Events' activity change service nothing is attempted, and
	 * the organizer is told what to do.
	 */
	public function test_activity_change_is_refused_without_fair_events(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake: any query would be an error.
		$GLOBALS['wpdb'] = (object) array( 'prefix' => 'wp_' );

		$result = ( new TicketOperations() )->change_activities(
			array(
				'ticket_id'     => 7,
				'event_date_id' => 1,
				'option_ids'    => array( 3 ),
			)
		);

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'fair_events_unavailable', $result->get_error_code() );
		$this->assertStringContainsString( 'activate or update Fair Events', $result->get_error_message() );
	}
}
