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
	 * Build a daily report, dated by when each payment was recorded.
	 *
	 * Payments from before the reporting day are overdue: they come first, in
	 * a catch-up section with one dated group per day that has payments. The
	 * reporting day's own payments follow in a separate section, left out when
	 * there are none. Every group has its own count and per-currency totals.
	 *
	 * With a length limit, a report that does not fit drops the individual
	 * payments, and one that still does not fit is split into numbered
	 * messages that together keep every count and total.
	 *
	 * Rows need `created_at` (UTC, as queued) besides `rendered_text`,
	 * `amount` and `currency`, and must all be from before the day's end.
	 *
	 * @param object[]           $rows      Queue rows, oldest first.
	 * @param \DateTimeImmutable $day_start Start of the reporting day, site-local midnight.
	 * @param int                $limit     Longest message in parsed characters; 0 for no limit.
	 * @return array{messages: string[], catch_up: string} The HTML-safe messages in order, and the
	 *                                                     plain-text dates being caught up ('' when none are).
	 */
	public function build_report( array $rows, \DateTimeImmutable $day_start, int $limit = 0 ): array {
		$start   = $day_start->getTimestamp();
		$day     = array();
		$unknown = array();
		$overdue = array();

		foreach ( $rows as $row ) {
			$recorded = self::recorded_timestamp( $row );

			if ( null === $recorded ) {
				$unknown[] = $row;
			} elseif ( $recorded < $start ) {
				$overdue[ wp_date( 'Y-m-d', $recorded ) ][] = $row;
			} else {
				$day[] = $row;
			}
		}
		ksort( $overdue );

		$groups = array();
		if ( ! empty( $unknown ) ) {
			$groups[] = array( __( 'Recorded on an unknown date', 'fair-payments-connector' ), $unknown );
		}
		$labels = array();
		foreach ( $overdue as $group_rows ) {
			$label    = self::date_label( (int) self::recorded_timestamp( $group_rows[0] ) );
			$labels[] = $label;
			/* translators: %s: date the payment was recorded, e.g. "November 29, 2026" */
			$groups[] = array( sprintf( __( 'Recorded on %s', 'fair-payments-connector' ), $label ), $group_rows );
		}

		$catch_up = '';
		$title    = __( 'Daily payment report', 'fair-payments-connector' );
		$intro    = '';
		if ( ! empty( $groups ) ) {
			$catch_up = self::range_label( $labels );
			/* translators: %s: date or date range the payments were recorded, e.g. "December 14, 2026" */
			$title = sprintf( __( 'Catch-up report for %s', 'fair-payments-connector' ), $catch_up );
			$intro = '<b>' . esc_html( $title ) . "</b>\n"
				. esc_html__( 'These payments were not reported on time.', 'fair-payments-connector' );
		}

		if ( ! empty( $day ) ) {
			$heading = '' === $catch_up
				/* translators: %s: date the payments were recorded, e.g. "December 1, 2026" */
				? __( 'Payments recorded on %s', 'fair-payments-connector' )
				/* translators: %s: date the payments were recorded, e.g. "December 16, 2026" */
				: __( 'Regular daily report: payments recorded on %s', 'fair-payments-connector' );

			$groups[] = array( sprintf( $heading, self::date_label( $start ) ), $day );
		}

		$full    = array( $intro );
		$compact = array(
			$intro,
			esc_html__( 'Individual payments are left out to fit the message length.', 'fair-payments-connector' ),
		);
		foreach ( $groups as list( $heading, $group_rows ) ) {
			$summary   = self::count_line( $group_rows );
			$full[]    = self::section( $heading, $summary, self::bodies( $group_rows ) );
			$compact[] = self::section( $heading, $summary, array() );
		}

		foreach ( array( $full, $compact ) as $sections ) {
			$message = implode( "\n\n", array_filter( $sections, 'strlen' ) );
			if ( $limit <= 0 || self::parsed_length( $message ) <= $limit ) {
				return array(
					'messages' => array( $message ),
					'catch_up' => $catch_up,
				);
			}
		}

		return array(
			'messages' => self::split( $title, $groups, $limit ),
			'catch_up' => $catch_up,
		);
	}

	/**
	 * Length of an HTML message as Telegram counts it: tags removed, entities
	 * decoded.
	 *
	 * Counts UTF-16 units, so an emoji counts as two. That is never less than
	 * the number of characters.
	 *
	 * @param string $html HTML message.
	 * @return int
	 */
	public static function parsed_length( string $html ): int {
		$text = (string) preg_replace( '/<[^>]*>/', '', $html );
		$text = (string) preg_replace( '/&(?:lt|gt|amp|quot);/', '.', $text );
		$text = (string) preg_replace( '/&#(?:\d+|x[0-9a-f]+);/i', '..', $text );

		return mb_strlen( $text, 'UTF-8' ) + (int) preg_match_all( '/[\x{10000}-\x{10FFFF}]/u', $text );
	}

	/**
	 * Spread the groups' counts and totals over numbered messages.
	 *
	 * @param string $title  Plain-text title repeated on every message.
	 * @param array  $groups Pairs of plain-text heading and queue rows.
	 * @param int    $limit  Longest message in parsed characters.
	 * @return string[] HTML-safe messages.
	 */
	private static function split( string $title, array $groups, int $limit ): array {
		// Room for the largest numbering, before the number of messages is known.
		$room = $limit - self::parsed_length( self::part_heading( $title, 99999, 99999 ) ) - 2;

		$parts   = array();
		$current = '';
		foreach ( $groups as list( $heading, $rows ) ) {
			foreach ( self::compact_sections( $heading, $rows, $room ) as $section ) {
				$candidate = '' === $current ? $section : $current . "\n\n" . $section;
				if ( '' !== $current && self::parsed_length( $candidate ) > $room ) {
					$parts[]   = $current;
					$candidate = $section;
				}
				$current = $candidate;
			}
		}
		$parts[] = $current;

		$total = count( $parts );
		foreach ( $parts as $index => $part ) {
			$parts[ $index ] = self::part_heading( $title, $index + 1, $total ) . "\n\n" . $part;
		}
		return $parts;
	}

	/**
	 * Heading of one message of a split report.
	 *
	 * @param string $title  Plain-text title.
	 * @param int    $number Message number, from 1.
	 * @param int    $total  Number of messages.
	 * @return string HTML-safe text.
	 */
	private static function part_heading( string $title, int $number, int $total ): string {
		/* translators: 1: report title, 2: message number, 3: number of messages */
		return '<b>' . esc_html( sprintf( __( '%1$s (%2$d of %3$d)', 'fair-payments-connector' ), $title, $number, $total ) ) . '</b>';
	}

	/**
	 * One group's count and totals, in as many sections as the room requires.
	 *
	 * More than one is needed only when a single day has an extreme number of
	 * currencies.
	 *
	 * @param string   $heading Plain-text heading.
	 * @param object[] $rows    Queue rows.
	 * @param int      $room    Longest section in parsed characters.
	 * @return string[] HTML-safe sections.
	 */
	private static function compact_sections( string $heading, array $rows, int $room ): array {
		$render = static function ( array $amounts, bool $first ) use ( $heading, $rows ) {
			if ( $first ) {
				return self::section( $heading, self::count_sentence( count( $rows ), $amounts ), array() );
			}
			return self::section(
				/* translators: %s: section heading, e.g. "Recorded on December 14, 2026" */
				sprintf( __( '%s (continued)', 'fair-payments-connector' ), $heading ),
				/* translators: %s: comma-separated totals per currency, e.g. "40.00 EUR, 20.00 USD" */
				esc_html( sprintf( __( 'More totals: %s.', 'fair-payments-connector' ), implode( ', ', $amounts ) ) ),
				array()
			);
		};

		$sections = array();
		$current  = array();
		foreach ( self::totals( $rows ) as $amount ) {
			$candidate = array_merge( $current, array( $amount ) );
			if ( ! empty( $current ) && self::parsed_length( $render( $candidate, empty( $sections ) ) ) > $room ) {
				$sections[] = $render( $current, empty( $sections ) );
				$candidate  = array( $amount );
			}
			$current = $candidate;
		}
		$sections[] = $render( $current, empty( $sections ) );

		return $sections;
	}

	/**
	 * The dates a catch-up report covers, as "first – last" or a single date.
	 *
	 * @param string[] $labels Formatted dates, oldest first.
	 * @return string Plain text.
	 */
	private static function range_label( array $labels ): string {
		if ( empty( $labels ) ) {
			return __( 'an unknown date', 'fair-payments-connector' );
		}

		$first = reset( $labels );
		$last  = end( $labels );
		if ( 1 === count( $labels ) ) {
			return $first;
		}
		/* translators: 1: first date, 2: last date */
		return sprintf( __( '%1$s – %2$s', 'fair-payments-connector' ), $first, $last );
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
		return self::count_sentence( count( $rows ), self::totals( $rows ) );
	}

	/**
	 * Formatted total of each currency in some rows.
	 *
	 * @param object[] $rows Queue rows.
	 * @return string[] Plain-text amounts, e.g. "40.00 EUR".
	 */
	private static function totals( array $rows ): array {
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

		$amounts = array();
		foreach ( $totals as $currency => $total ) {
			$amounts[] = Money::format_display( $total, (string) $currency );
		}
		return $amounts;
	}

	/**
	 * A payment count with its totals, as one escaped sentence.
	 *
	 * @param int      $count   Number of payments.
	 * @param string[] $amounts Plain-text amounts.
	 * @return string HTML-safe text.
	 */
	private static function count_sentence( int $count, array $amounts ): string {
		if ( empty( $amounts ) ) {
			return esc_html(
				sprintf(
					/* translators: %s: number of payments */
					_n( '%s payment.', '%s payments.', $count, 'fair-payments-connector' ),
					number_format_i18n( $count )
				)
			);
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
