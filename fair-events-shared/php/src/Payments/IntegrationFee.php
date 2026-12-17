<?php
/**
 * The integration fee on online payments.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared\Payments;

defined( 'WPINC' ) || die;

/**
 * One fee policy for every plugin that creates Mollie payments (#2739), so
 * a ticket costs the organizer the same whichever plugin handles it.
 *
 * The fee is decided when a transaction is created and stored with it. A
 * payment started or confirmed later keeps the stored fee.
 */
class IntegrationFee {

	/**
	 * Site-local datetime at which the launch fee waiver ends. Transactions
	 * created from this moment on, in the WordPress site timezone, pay the
	 * integration fee.
	 */
	const WAIVER_END = '2027-03-01 00:00:00';

	/**
	 * Integration fee rate applied after the waiver, with no monthly cap.
	 */
	const RATE = 0.02;

	/**
	 * Calculate the integration fee for a new transaction.
	 *
	 * Returns 0.0 during the launch waiver and 2% of the amount afterwards.
	 * The cutoff is midnight in the site timezone.
	 *
	 * @param float                   $amount   Transaction amount.
	 * @param \DateTimeInterface|null $now      Moment the transaction is created; defaults to now.
	 * @param \DateTimeZone|null      $timezone Timezone of the cutoff; defaults to the site timezone.
	 * @return float|null Fee, or null when the amount is not positive.
	 */
	public static function calculate( $amount, ?\DateTimeInterface $now = null, ?\DateTimeZone $timezone = null ): ?float {
		if ( $amount <= 0 ) {
			return null;
		}

		$timezone = $timezone ?? wp_timezone();
		$now      = $now ?? new \DateTimeImmutable( 'now', $timezone );
		$cutoff   = new \DateTimeImmutable( self::WAIVER_END, $timezone );

		if ( $now < $cutoff ) {
			return 0.0;
		}

		return round( $amount * self::RATE, 2 );
	}
}
