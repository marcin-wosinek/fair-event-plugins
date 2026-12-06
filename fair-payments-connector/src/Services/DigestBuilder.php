<?php
/**
 * Digest summary builder
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Services;

use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * Assembles a digest message from a batch of queued notification rows.
 *
 * The summary line lists the transaction count and per-currency totals
 * (e.g. "5 sales · 250.00 EUR, 10.00 USD"), followed by the individual
 * per-transaction bodies separated by blank lines.
 */
class DigestBuilder {

	/**
	 * Build the full digest text from an array of queue row objects.
	 *
	 * Each row must have `rendered_text`, `amount`, and `currency` properties.
	 *
	 * @param object[] $rows Queue rows (objects with rendered_text/amount/currency).
	 * @return string Combined digest message.
	 */
	public function build( array $rows ): string {
		$count  = count( $rows );
		$totals = array();

		foreach ( $rows as $row ) {
			$currency = isset( $row->currency ) ? trim( (string) $row->currency ) : '';
			$amount   = isset( $row->amount ) ? (float) $row->amount : 0.0;

			if ( '' !== $currency ) {
				if ( ! isset( $totals[ $currency ] ) ) {
					$totals[ $currency ] = 0.0;
				}
				$totals[ $currency ] += $amount;
			}
		}

		$summary_parts = array();
		foreach ( $totals as $currency => $total ) {
			$summary_parts[] = Money::format_display( $total, $currency );
		}

		$summary = $count . ' ' . ( 1 === $count ? 'sale' : 'sales' );
		if ( ! empty( $summary_parts ) ) {
			$summary .= ' · ' . implode( ', ', $summary_parts );
		}

		$bodies = array();
		foreach ( $rows as $row ) {
			if ( isset( $row->rendered_text ) && '' !== (string) $row->rendered_text ) {
				$bodies[] = (string) $row->rendered_text;
			}
		}

		if ( empty( $bodies ) ) {
			return $summary;
		}

		return $summary . "\n\n" . implode( "\n\n---\n\n", $bodies );
	}

	/**
	 * Build a daily email digest split by the site-local date each payment
	 * was recorded.
	 *
	 * The reporting day runs from $day_start (inclusive) to $day_end
	 * (exclusive), both midnights in the site timezone. Its payments come
	 * first with their count and per-currency totals; that section is always
	 * present, with a zero count when the email holds only other days'
	 * payments. Payments recorded before the day are grouped under "Late
	 * deliveries", each with its recorded date. Payments recorded after it
	 * get a section per recorded date. Neither counts toward the day's total.
	 *
	 * Rows need `created_at` (UTC, as queued) besides `rendered_text`,
	 * `amount` and `currency`.
	 *
	 * @param object[]           $rows      Queue rows, oldest first.
	 * @param \DateTimeImmutable $day_start Start of the reporting day, site-local midnight.
	 * @param \DateTimeImmutable $day_end   Start of the following day, site-local midnight.
	 * @return string Combined digest message (HTML-safe text).
	 */
	public function build_daily( array $rows, \DateTimeImmutable $day_start, \DateTimeImmutable $day_end ): string {
		$start = $day_start->getTimestamp();
		$end   = $day_end->getTimestamp();

		$day   = array();
		$late  = array();
		$later = array();

		foreach ( $rows as $row ) {
			$recorded = self::recorded_timestamp( $row );

			if ( null === $recorded || $recorded < $start ) {
				$late[] = array( $row, $recorded );
			} elseif ( $recorded < $end ) {
				$day[] = $row;
			} else {
				$later[ wp_date( 'Y-m-d', $recorded ) ][] = array( $row, $recorded );
			}
		}

		$day_label = self::date_label( $start );

		$sections = array(
			self::section(
				/* translators: %s: date the payments were recorded, e.g. "December 1, 2026" */
				sprintf( __( 'Payments recorded on %s', 'fair-payments-connector' ), $day_label ),
				self::count_line( $day ),
				self::bodies( $day )
			),
		);

		if ( ! empty( $late ) ) {
			$late_rows = array_column( $late, 0 );
			$bodies    = array();
			foreach ( $late as $entry ) {
				$body = isset( $entry[0]->rendered_text ) ? (string) $entry[0]->rendered_text : '';
				$date = null === $entry[1]
					? __( 'Recorded on an unknown date', 'fair-payments-connector' )
					/* translators: %s: date the payment was recorded, e.g. "November 29, 2026" */
					: sprintf( __( 'Recorded on %s', 'fair-payments-connector' ), self::date_label( $entry[1] ) );

				$bodies[] = esc_html( $date ) . ( '' !== $body ? "\n" . $body : '' );
			}

			$sections[] = self::section(
				__( 'Late deliveries', 'fair-payments-connector' ),
				self::count_line( $late_rows ) . ' ' . esc_html(
					sprintf(
						/* translators: %s: the digest's reporting date, e.g. "December 1, 2026" */
						__( 'Recorded before %1$s and delivered late. Not included in the %1$s total.', 'fair-payments-connector' ),
						$day_label
					)
				),
				$bodies
			);
		}

		foreach ( $later as $entries ) {
			$later_rows = array_column( $entries, 0 );
			$sections[] = self::section(
				/* translators: %s: date the payments were recorded, e.g. "December 2, 2026" */
				sprintf( __( 'Payments recorded on %s', 'fair-payments-connector' ), self::date_label( $entries[0][1] ) ),
				self::count_line( $later_rows ) . ' ' . esc_html(
					sprintf(
						/* translators: %s: the digest's reporting date, e.g. "December 1, 2026" */
						__( 'Not included in the %s total.', 'fair-payments-connector' ),
						$day_label
					)
				),
				self::bodies( $later_rows )
			);
		}

		return implode( "\n\n", $sections );
	}

	/**
	 * When a queue row was recorded, from its UTC `created_at`.
	 *
	 * @param object $row Queue row.
	 * @return int|null Unix timestamp, or null when missing or unreadable.
	 */
	private static function recorded_timestamp( $row ) {
		$created = isset( $row->created_at ) ? trim( (string) $row->created_at ) : '';
		if ( '' === $created ) {
			return null;
		}

		$date = \DateTimeImmutable::createFromFormat( '!Y-m-d H:i:s', $created, new \DateTimeZone( 'UTC' ) );

		return false === $date ? null : $date->getTimestamp();
	}

	/**
	 * A date as the site shows dates, in the site timezone.
	 *
	 * @param int $timestamp Unix timestamp.
	 * @return string Plain text.
	 */
	private static function date_label( int $timestamp ): string {
		return (string) wp_date( (string) get_option( 'date_format', 'Y-m-d' ), $timestamp );
	}

	/**
	 * Count and per-currency totals of some rows, as one escaped sentence.
	 *
	 * @param object[] $rows Queue rows.
	 * @return string HTML-safe text.
	 */
	private static function count_line( array $rows ): string {
		$count  = count( $rows );
		$totals = array();

		foreach ( $rows as $row ) {
			$currency = isset( $row->currency ) ? trim( (string) $row->currency ) : '';
			if ( '' === $currency ) {
				continue;
			}
			if ( ! isset( $totals[ $currency ] ) ) {
				$totals[ $currency ] = 0.0;
			}
			$totals[ $currency ] += isset( $row->amount ) ? (float) $row->amount : 0.0;
		}

		if ( empty( $totals ) ) {
			return esc_html(
				sprintf(
					/* translators: %s: number of payments */
					_n( '%s payment.', '%s payments.', $count, 'fair-payments-connector' ),
					number_format_i18n( $count )
				)
			);
		}

		$amounts = array();
		foreach ( $totals as $currency => $total ) {
			$amounts[] = Money::format_display( $total, $currency );
		}

		return esc_html(
			sprintf(
				/* translators: 1: number of payments, 2: comma-separated totals per currency, e.g. "40.00 EUR, 20.00 USD" */
				_n( '%1$s payment, totalling %2$s.', '%1$s payments, totalling %2$s.', $count, 'fair-payments-connector' ),
				number_format_i18n( $count ),
				implode( ', ', $amounts )
			)
		);
	}

	/**
	 * The rendered bodies of some rows.
	 *
	 * @param object[] $rows Queue rows.
	 * @return string[]
	 */
	private static function bodies( array $rows ): array {
		$bodies = array();
		foreach ( $rows as $row ) {
			if ( isset( $row->rendered_text ) && '' !== (string) $row->rendered_text ) {
				$bodies[] = (string) $row->rendered_text;
			}
		}
		return $bodies;
	}

	/**
	 * One digest section: a bold heading, its count line, then its payments.
	 *
	 * @param string   $heading Plain-text heading.
	 * @param string   $summary HTML-safe summary line.
	 * @param string[] $bodies  HTML-safe payment bodies.
	 * @return string
	 */
	private static function section( string $heading, string $summary, array $bodies ): string {
		$text = '<b>' . esc_html( $heading ) . '</b>' . "\n" . $summary;

		if ( empty( $bodies ) ) {
			return $text;
		}

		return $text . "\n\n" . implode( "\n\n---\n\n", $bodies );
	}
}
