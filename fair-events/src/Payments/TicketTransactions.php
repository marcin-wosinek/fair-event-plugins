<?php
/**
 * Which transactions pay for tickets
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

use FairEvents\Models\EventSignup;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Services\PaymentAttribution;

defined( 'WPINC' ) || die;

/**
 * Tells ticket payments apart from the others in the shared tables, such as
 * Simple Payment blocks and group fees, which only Fair Payments Connector
 * handles (#2739).
 */
class TicketTransactions {

	/**
	 * Checkouts that sell tickets, as their transactions name them. Fair
	 * Audience's are included: a payment started there before the Connector
	 * was deactivated still belongs to a purchase.
	 */
	const SOURCES = array(
		PaymentAttribution::SOURCE_GET_TICKETS,
		PaymentAttribution::SOURCE_AUDIENCE,
		PaymentAttribution::SOURCE_ADDON,
		PaymentAttribution::SOURCE_UPGRADE,
	);

	/**
	 * Whether a transaction pays for tickets: it is linked to a purchase, or
	 * its checkout or a signup says so when the link was never written.
	 *
	 * @param object $transaction Transaction.
	 * @return bool
	 */
	public static function includes( $transaction ) {
		$metadata = json_decode( (string) ( $transaction->metadata ?? '' ), true );
		if ( is_array( $metadata ) && in_array( $metadata['source'] ?? null, self::SOURCES, true ) ) {
			return true;
		}

		return (bool) SignupPaymentLink::get_by_transaction_id( (int) $transaction->id )
			|| (bool) EventSignup::get_all_by_transaction_id( (int) $transaction->id );
	}
}
