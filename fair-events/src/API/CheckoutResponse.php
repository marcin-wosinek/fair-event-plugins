<?php
/**
 * Checkout Response Formatter
 *
 * @package FairEvents
 */

namespace FairEvents\API;

defined( 'WPINC' ) || die;

/**
 * Builds the success payloads of a get-tickets checkout from values the
 * caller already resolved, the same for a new and a repeated request. Calls
 * no WordPress function; the controller wraps the payload in a REST response.
 */
class CheckoutResponse {

	/**
	 * A purchase that is complete: free, or already paid.
	 *
	 * @param string $message Translated message for the buyer.
	 * @return array{status: string, message: string}
	 */
	public static function confirmed( $message ) {
		return array(
			'status'  => 'confirmed',
			'message' => $message,
		);
	}

	/**
	 * A purchase waiting for its buyer to pay.
	 *
	 * @param string    $checkout_url   Sanitized URL of the open payment.
	 * @param int       $transaction_id Transaction paying for the purchase.
	 * @param float|int $amount         Total to pay.
	 * @param string    $currency       Currency code.
	 * @return array{status: string, checkout_url: string, transaction_id: int, amount: float|int, currency: string}
	 */
	public static function payment_required( $checkout_url, $transaction_id, $amount, $currency ) {
		return array(
			'status'         => 'payment_required',
			'checkout_url'   => $checkout_url,
			'transaction_id' => $transaction_id,
			'amount'         => $amount,
			'currency'       => $currency,
		);
	}
}
