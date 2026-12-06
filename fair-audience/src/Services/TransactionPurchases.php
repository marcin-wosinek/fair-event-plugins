<?php
/**
 * The purchases a payment notification describes
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

defined( 'WPINC' ) || die;

/**
 * Decides which purchases a Connector transaction paid for, so a payment
 * notification names their ticket types, event, purchaser, activities and
 * discounts and nothing from the participant's other purchases (#2250).
 *
 * They come from the transaction's Fair Events payment links
 * (PAYMENT_HISTORY_MIGRATION.md §8.15). When Fair Events can't answer, or
 * the transaction has no links, it names no purchase: never the Audience
 * ledger, the transaction metadata or the latest-attempt pointer (#2251).
 */
class TransactionPurchases {

	/**
	 * Whether Fair Events' payment readers answer.
	 *
	 * @var bool
	 */
	private $readers_active;

	/**
	 * Transaction ID => purchases from payment links.
	 *
	 * @var callable
	 */
	private $linked_purchases;

	/**
	 * Constructor.
	 *
	 * @param bool     $readers_active   Whether Fair Events' readers answer.
	 * @param callable $linked_purchases fn( int $transaction_id ): object[].
	 */
	public function __construct( $readers_active, callable $linked_purchases ) {
		$this->readers_active   = (bool) $readers_active;
		$this->linked_purchases = $linked_purchases;
	}

	/**
	 * The resolver wired to this site's plugins.
	 *
	 * @return self
	 */
	public static function create() {
		return new self(
			EventsPaymentReaders::active(),
			array( EventsPaymentReaders::class, 'transaction_purchases' )
		);
	}

	/**
	 * The purchases a transaction paid for.
	 *
	 * @param int $transaction_id Connector transaction ID.
	 * @return object[] Each with event_id, event_date_id, participant_id and
	 *                  ticket_type_id; empty when unresolved.
	 */
	public function for_transaction( $transaction_id ) {
		if ( ! $this->readers_active ) {
			return array();
		}

		return array_values( (array) call_user_func( $this->linked_purchases, (int) $transaction_id ) );
	}

	/**
	 * What the purchases share, for the notification fields that name one
	 * thing: the event and the purchaser only when every purchase agrees.
	 *
	 * Ticket quantities count only initial charges (#2650): an upgrade or
	 * add-on payment can reference a multi-ticket purchase without buying
	 * its tickets. A type is left out when any of its purchases is not a
	 * charge or has no known quantity.
	 *
	 * @param object[] $purchases Resolved purchases.
	 * @return array{event_id: int, participant_id: int, ticket_type_ids: int[], ticket_quantities: array<int, int>}
	 *               event_id and participant_id are 0 unless shared;
	 *               ticket_type_ids are the distinct types, in order;
	 *               ticket_quantities maps a type ID to the tickets of it
	 *               the transaction bought, when known.
	 */
	public static function summary( array $purchases ) {
		$event_ids       = array();
		$participant_ids = array();
		$ticket_type_ids = array();
		$quantities      = array();

		foreach ( $purchases as $purchase ) {
			$event_ids[]       = (int) ( $purchase->event_id ?? 0 );
			$participant_ids[] = (int) ( $purchase->participant_id ?? 0 );
			$ticket_type_id    = (int) ( $purchase->ticket_type_id ?? 0 );
			if ( $ticket_type_id > 0 ) {
				$ticket_type_ids[ $ticket_type_id ] = $ticket_type_id;
				$quantities[ $ticket_type_id ]      = self::add_quantity( $quantities[ $ticket_type_id ] ?? 0, $purchase );
			}
		}

		return array(
			'event_id'          => self::shared_id( $event_ids ),
			'participant_id'    => self::shared_id( $participant_ids ),
			'ticket_type_ids'   => array_values( $ticket_type_ids ),
			'ticket_quantities' => array_filter(
				$quantities,
				function ( $quantity ) {
					return $quantity > 0;
				}
			),
		);
	}

	/**
	 * The ticket labels of a summary, in its order: each type's name,
	 * prefixed with its quantity when more than one (`2 x Full pass`).
	 * Types without a name are skipped; identical labels are listed once.
	 *
	 * @param array              $summary Result of summary().
	 * @param array<int, string> $names  Ticket type ID => name.
	 * @return string[]
	 */
	public static function ticket_labels( array $summary, array $names ) {
		$labels = array();
		foreach ( $summary['ticket_type_ids'] as $ticket_type_id ) {
			$name = (string) ( $names[ $ticket_type_id ] ?? '' );
			if ( '' === $name ) {
				continue;
			}
			$quantity = (int) ( $summary['ticket_quantities'][ $ticket_type_id ] ?? 0 );
			$labels[] = $quantity > 1 ? $quantity . ' x ' . $name : $name;
		}

		return array_values( array_unique( $labels ) );
	}

	/**
	 * A type's running quantity with one more purchase of it; -1 once
	 * any purchase leaves it unknown.
	 *
	 * @param int    $total    Quantity so far; -1 when unknown.
	 * @param object $purchase Resolved purchase.
	 * @return int
	 */
	private static function add_quantity( $total, $purchase ) {
		$quantity = (int) ( $purchase->quantity ?? 0 );
		if ( $total < 0 || 'charge' !== ( $purchase->role ?? '' ) || $quantity <= 0 ) {
			return -1;
		}

		return $total + $quantity;
	}

	/**
	 * The one positive ID every entry has, else 0.
	 *
	 * @param int[] $ids IDs.
	 * @return int
	 */
	private static function shared_id( array $ids ) {
		$unique = array_unique( $ids );

		return 1 === count( $unique ) && reset( $unique ) > 0 ? (int) reset( $unique ) : 0;
	}
}
