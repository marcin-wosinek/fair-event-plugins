<?php
/**
 * Tests for the purchases a payment notification describes.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Services;

use FairAudience\Services\TransactionPurchases;
use PHPUnit\Framework\TestCase;

/**
 * Covers TransactionPurchases (#2250, #2251).
 */
class TransactionPurchasesTest extends TestCase {

	/**
	 * Transaction IDs the payment-link lookup was called with.
	 *
	 * @var int[]
	 */
	private $linked_calls = array();

	/**
	 * A resolver whose payment-link lookup records its calls.
	 *
	 * @param bool     $readers_active Whether Fair Events' readers answer.
	 * @param object[] $linked         Purchases the payment links name.
	 * @return TransactionPurchases
	 */
	private function resolver( $readers_active, array $linked ) {
		$this->linked_calls = array();

		return new TransactionPurchases(
			$readers_active,
			function ( $transaction_id ) use ( $linked ) {
				$this->linked_calls[] = $transaction_id;
				return $linked;
			}
		);
	}

	/**
	 * A purchase row.
	 *
	 * @param int    $ticket_type_id Ticket type ID.
	 * @param int    $participant_id Purchaser.
	 * @param int    $event_id       Event post ID.
	 * @param int    $quantity       Tickets bought; 0 when unknown.
	 * @param string $role           Payment role.
	 * @return object
	 */
	private static function purchase( $ticket_type_id, $participant_id = 19, $event_id = 71, $quantity = 1, $role = 'charge' ) {
		return (object) array(
			'event_id'       => $event_id,
			'event_date_id'  => 1,
			'participant_id' => $participant_id,
			'ticket_type_id' => $ticket_type_id,
			'quantity'       => $quantity,
			'role'           => $role,
			'activity_rows'  => array(),
		);
	}

	/**
	 * The ticket line of a set of purchases.
	 *
	 * @param object[] $purchases Purchases.
	 * @param array    $names     Ticket type ID => name.
	 * @return string[]
	 */
	private static function labels( array $purchases, array $names = array( 20 => 'Entrada completa | Full pass' ) ) {
		return TransactionPurchases::ticket_labels( TransactionPurchases::summary( $purchases ), $names );
	}

	/**
	 * One purchase of two tickets is prefixed with its quantity; one of a
	 * single ticket keeps the bare name.
	 *
	 * @return void
	 */
	public function test_purchase_quantity_prefixes_the_ticket_name() {
		$this->assertSame( array( '2 x Entrada completa | Full pass' ), self::labels( array( self::purchase( 20, 19, 71, 2 ) ) ) );
		$this->assertSame( array( 'Entrada completa | Full pass' ), self::labels( array( self::purchase( 20 ) ) ) );
	}

	/**
	 * Linked purchases of the same type add up.
	 *
	 * @return void
	 */
	public function test_purchases_of_one_type_add_up() {
		$this->assertSame(
			array( '3 x Entrada completa | Full pass' ),
			self::labels( array( self::purchase( 20 ), self::purchase( 20, 19, 71, 2 ) ) )
		);
	}

	/**
	 * Mixed types keep their order and are counted by ID, so types that
	 * share a display name are counted independently.
	 *
	 * @return void
	 */
	public function test_mixed_types_are_counted_by_id() {
		$purchases = array( self::purchase( 20, 19, 71, 2 ), self::purchase( 21 ), self::purchase( 22, 19, 71, 3 ) );

		$this->assertSame(
			array( '2 x Full pass', 'Student', '3 x Full pass' ),
			self::labels(
				$purchases,
				array(
					20 => 'Full pass',
					21 => 'Student',
					22 => 'Full pass',
				)
			)
		);
		$this->assertSame(
			array(
				20 => 2,
				21 => 1,
				22 => 3,
			),
			TransactionPurchases::summary( $purchases )['ticket_quantities']
		);
	}

	/**
	 * Upgrade and add-on payments, and purchases without a known quantity,
	 * keep the bare name.
	 *
	 * @return void
	 */
	public function test_unknown_or_non_charge_quantity_keeps_the_name() {
		foreach ( array( 'upgrade', 'additional_charge' ) as $role ) {
			$this->assertSame( array( 'Entrada completa | Full pass' ), self::labels( array( self::purchase( 20, 19, 71, 2, $role ) ) ), $role );
		}
		$this->assertSame( array( 'Entrada completa | Full pass' ), self::labels( array( self::purchase( 20, 19, 71, 0 ) ) ) );
		$this->assertSame(
			array( 'Entrada completa | Full pass' ),
			self::labels( array( self::purchase( 20, 19, 71, 2 ), self::purchase( 20, 19, 71, 2, 'upgrade' ) ) )
		);
	}

	/**
	 * Types without a name add no label.
	 *
	 * @return void
	 */
	public function test_unnamed_type_adds_no_label() {
		$this->assertSame( array(), self::labels( array( self::purchase( 21, 19, 71, 2 ) ) ) );
	}

	/**
	 * The payment links name the purchases a transaction paid for.
	 *
	 * @return void
	 */
	public function test_payment_links_name_the_purchases() {
		$linked = array( self::purchase( 20 ) );

		$this->assertSame( $linked, $this->resolver( true, $linked )->for_transaction( 80 ) );
		$this->assertSame( array( 80 ), $this->linked_calls );
	}

	/**
	 * A transaction without payment links names no purchase.
	 *
	 * @return void
	 */
	public function test_transaction_without_links_resolves_nothing() {
		$this->assertSame( array(), $this->resolver( true, array() )->for_transaction( 80 ) );
	}

	/**
	 * Without Fair Events' readers nothing is named, and nothing is looked up.
	 *
	 * @return void
	 */
	public function test_unavailable_readers_resolve_nothing() {
		$purchases = $this->resolver( false, array( self::purchase( 20 ) ) )->for_transaction( 80 );

		$this->assertSame( array(), $purchases );
		$this->assertSame( array(), $this->linked_calls );
	}

	/**
	 * A shared checkout names every purchase; each ticket type is listed once.
	 *
	 * @return void
	 */
	public function test_shared_checkout_lists_every_purchase() {
		$purchases = $this->resolver(
			true,
			array(
				self::purchase( 20 ),
				self::purchase( 21 ),
				self::purchase( 20 ),
			)
		)->for_transaction( 81 );

		$summary = TransactionPurchases::summary( $purchases );
		$this->assertSame( array( 20, 21 ), $summary['ticket_type_ids'] );
		$this->assertSame( 71, $summary['event_id'] );
		$this->assertSame( 19, $summary['participant_id'] );
	}

	/**
	 * The event and purchaser are named only when every purchase agrees;
	 * purchases without a ticket type add no label.
	 *
	 * @return void
	 */
	public function test_summary_names_only_what_every_purchase_shares() {
		$summary = TransactionPurchases::summary(
			array(
				self::purchase( 20, 19, 71 ),
				self::purchase( 0, 61, 72 ),
			)
		);

		$this->assertSame(
			array(
				'event_id'          => 0,
				'participant_id'    => 0,
				'ticket_type_ids'   => array( 20 ),
				'ticket_quantities' => array( 20 => 1 ),
			),
			$summary
		);

		$this->assertSame(
			array(
				'event_id'          => 0,
				'participant_id'    => 0,
				'ticket_type_ids'   => array(),
				'ticket_quantities' => array(),
			),
			TransactionPurchases::summary( array() )
		);
	}
}
