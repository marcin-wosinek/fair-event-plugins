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
 * Creating, moving and cancelling a ticket without Fair Events. Both with it,
 * and with an outdated one, are covered against a real database by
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
}
