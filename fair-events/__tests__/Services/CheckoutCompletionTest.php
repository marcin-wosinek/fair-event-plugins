<?php
/**
 * Checkout completion tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\CheckoutCompletion;
use PHPUnit\Framework\TestCase;

/**
 * Which hooks a checkout fires, with what, and when it reads the answers from
 * the request. Saving answers needs Fair Form and a database, so
 * GetTicketsIdempotency.api.spec.js covers it.
 */
class CheckoutCompletionTest extends TestCase {

	/**
	 * Database double of the test.
	 *
	 * @var \Fair_Test_WPDB
	 */
	private $db;

	/**
	 * The bootstrap's $wpdb and recorded actions, restored after each test.
	 *
	 * @var array
	 */
	private $previous;

	/**
	 * Start with a fresh database double and no recorded actions.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$this->previous                = array( $GLOBALS['wpdb'] ?? null, $GLOBALS['_fair_test_actions'] ?? array() );
		$this->db                      = new \Fair_Test_WPDB();
		$GLOBALS['wpdb']               = $this->db; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		$GLOBALS['_fair_test_actions'] = array();
	}

	/**
	 * Put the bootstrap's globals back.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb']               = $this->previous[0]; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		$GLOBALS['_fair_test_actions'] = $this->previous[1];
	}

	/**
	 * Complete a checkout of two signups.
	 *
	 * @param array    $checkout        Checkout values to override.
	 * @param int|null $transaction_id  Transaction, or null when free.
	 * @param mixed    $request_answers What reading the request's answers gives.
	 * @return int How often the answers were read from the request.
	 */
	private function complete( array $checkout = array(), $transaction_id = null, $request_answers = array() ) {
		$reads   = 0;
		$signups = array();
		foreach ( array( 11, 12 ) as $id ) {
			$signups[] = (object) array(
				'id'            => (string) $id,
				'event_date_id' => (string) ( $id + 10 ),
				'name'          => 'Ada',
				'surname'       => 11 === $id ? 'Lovelace' : null,
				'email'         => 'ada@example.test',
			);
		}

		CheckoutCompletion::complete(
			$checkout + array(
				'id'          => 5,
				'hooks_fired' => false,
				'context'     => array(
					'ticket_selection' => array( 'quantity' => 1 ),
					'answers'          => array(),
				),
			),
			$signups,
			$transaction_id,
			'token',
			array( 'register_another_person' => true ),
			static function () use ( &$reads, $request_answers ) {
				++$reads;
				return $request_answers;
			}
		);

		return $reads;
	}

	/**
	 * Each signup's hook gets its own row's values and surname, and the
	 * checkout is marked so its hooks never run again.
	 */
	public function test_free_checkout_fires_one_hook_per_signup() {
		$this->complete();

		$this->assertSame(
			array(
				'fair_events_signup_created' => array(
					array(
						11,
						21,
						'Ada',
						'ada@example.test',
						array( 'quantity' => 1 ),
						null,
						'token',
						array(
							'register_another_person' => true,
							'surname'                 => 'Lovelace',
						),
					),
					array(
						12,
						22,
						'Ada',
						'ada@example.test',
						array( 'quantity' => 1 ),
						null,
						'token',
						array(
							'register_another_person' => true,
							'surname'                 => '',
						),
					),
				),
			),
			$GLOBALS['_fair_test_actions']
		);
		$this->assertSame( array( 'hooks_fired' => 1 ), $this->db->last_update['data'] );
		$this->assertSame( array( 'id' => 5 ), $this->db->last_update['where'] );
	}

	/**
	 * A paid checkout ends with one transaction hook for all its signups.
	 */
	public function test_paid_checkout_fires_the_transaction_hook_last() {
		$this->complete( array(), 7 );

		$this->assertSame(
			array( 'fair_events_signup_created', 'fair_events_signup_transaction_created' ),
			array_keys( $GLOBALS['_fair_test_actions'] )
		);
		$this->assertSame( array( 7, 7 ), array_column( $GLOBALS['_fair_test_actions']['fair_events_signup_created'], 5 ) );
		$this->assertSame(
			array( array( 7, array( 11, 12 ) ) ),
			$GLOBALS['_fair_test_actions']['fair_events_signup_transaction_created']
		);
	}

	/**
	 * A checkout whose hooks ran does nothing more.
	 */
	public function test_completed_checkout_is_left_alone() {
		$reads = $this->complete( array( 'hooks_fired' => true ), 7 );

		$this->assertSame( 0, $reads );
		$this->assertSame( array(), $GLOBALS['_fair_test_actions'] );
		$this->assertNull( $this->db->last_update );
	}

	/**
	 * Without an idempotency key there is no record to mark.
	 */
	public function test_checkout_without_a_key_marks_nothing() {
		$this->complete( array( 'id' => 0 ) );

		$this->assertCount( 2, $GLOBALS['_fair_test_actions']['fair_events_signup_created'] );
		$this->assertNull( $this->db->last_update );
	}

	/**
	 * The request's answers are read only for a checkout saved without them,
	 * and refused answers don't stop it from completing.
	 */
	public function test_request_answers_are_only_a_fallback() {
		$this->assertSame( 0, $this->complete() );

		$reads = $this->complete( array( 'context' => array() ), null, new \WP_Error( 'invalid_phone', 'Invalid' ) );

		$this->assertSame( 1, $reads );
		$this->assertCount( 4, $GLOBALS['_fair_test_actions']['fair_events_signup_created'] );
		$this->assertSame( array( 'hooks_fired' => 1 ), $this->db->last_update['data'] );
	}
}
