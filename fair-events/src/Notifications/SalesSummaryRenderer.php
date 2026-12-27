<?php
/**
 * Sales summary email content.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

use FairEvents\Helpers\DateHelper;
use FairEvents\Services\EventsWeekSummary;
use FairEvents\Services\PaymentMode;
use FairEvents\Services\PurchasePaymentHistory;
use FairEvents\Services\SalesSummaryStatistics;
use FairEventsShared\Helpers\DisplayText;
use FairEventsShared\Money;
use FairEventsShared\Notifications\EmailLayout;

defined( 'WPINC' ) || die;

/**
 * Renders a sales summary report as an email subject and HTML content
 * (#2306). The sender wraps the content in its email layout.
 *
 * Revenue that can't be read is shown as not available, never as 0. The
 * email ends with what the figures count, so a recipient can read them
 * without the Statistics tab.
 *
 * Figures are split by payment mode (#2705): every event shows its
 * Production figures first, then Test and Unknown figures when it has any,
 * each under its own label. A period with only test activity says so.
 */
class SalesSummaryRenderer {
	// Words wrap whole: the layout's `word-break: break-word` would split
	// labels and amounts letter by letter in narrow table cells.
	private const WRAP  = 'word-break: normal; overflow-wrap: break-word; word-wrap: break-word;';
	private const TABLE = 'width: 100%; max-width: 420px; border-collapse: collapse; table-layout: fixed; margin: 0 0 20px 0; font-size: 14px; line-height: 1.4;';
	private const EVENT = 'padding: 14px 0 6px 0; border-bottom: 1px solid #dddddd; text-align: left; font-size: 15px; font-weight: bold; overflow-wrap: anywhere; word-wrap: break-word;';
	private const LABEL = 'padding: 3px 8px 3px 0; text-align: left; vertical-align: top; font-weight: normal; color: #555555; ' . self::WRAP;
	private const VALUE = 'padding: 3px 0 3px 0; text-align: right; vertical-align: top; ' . self::WRAP;
	private const MODE  = 'padding: 10px 0 2px 0; text-align: left; font-size: 13px; font-weight: bold; color: #333333; ' . self::WRAP;
	private const ONLY  = 'padding: 6px 0 0 0; text-align: left; font-size: 13px; font-style: italic; color: #8a4b00; ' . self::WRAP;

	/**
	 * Render a report.
	 *
	 * @param array $report Report from {@see SalesSummaryReport::build()}.
	 * @param bool  $test   Whether this is a test email.
	 * @return array{subject: string, html: string, empty: bool}
	 */
	public static function compose( array $report, $test = false ) {
		$period = self::period_label( $report['frequency'], $report['period'] );

		$subject = $report['central']
			/* translators: %s: reporting period, e.g. "9–15 Nov 2026" */
			? sprintf( __( 'Sales summary for all organizers: %s', 'fair-events' ), $period )
			/* translators: 1: organizer name, 2: reporting period, e.g. "9–15 Nov 2026" */
			: sprintf( __( 'Sales summary for %1$s: %2$s', 'fair-events' ), DisplayText::decode( (string) $report['organizer']['name'] ), $period );
		if ( $test ) {
			/* translators: %s: email subject */
			$subject = sprintf( __( '[Test] %s', 'fair-events' ), $subject );
		}

		return array(
			'subject' => sanitize_text_field( $subject ),
			'html'    => self::body( $report, $period, $test ),
			'empty'   => $report['empty'],
		);
	}

	/**
	 * A period as recipients read it: one day, or a week's range.
	 *
	 * @param string $frequency Daily or weekly.
	 * @param array  $period    Period boundaries.
	 * @return string
	 */
	public static function period_label( $frequency, array $period ) {
		if ( SalesSummarySettings::WEEKLY === $frequency ) {
			return EventsWeekSummary::range_title( $period['start'], $period['end'] );
		}

		return wp_date( (string) get_option( 'date_format', 'Y-m-d' ), DateHelper::local_to_datetime( $period['start'] . ' 00:00:00' )->getTimestamp() );
	}

	/**
	 * The email content.
	 *
	 * @param array  $report Report.
	 * @param string $period Period label.
	 * @param bool   $test   Whether this is a test email.
	 * @return string HTML.
	 */
	private static function body( array $report, $period, $test ) {
		$html = '';
		if ( $test ) {
			$html .= EmailLayout::paragraph(
				'<strong>' . esc_html__( 'This is a test email. It was sent only to you and does not count as a scheduled summary.', 'fair-events' ) . '</strong>',
				EmailLayout::NOTE
			);
		}

		$html .= EmailLayout::paragraph(
			esc_html(
				SalesSummarySettings::WEEKLY === $report['frequency']
					/* translators: %s: reporting week, e.g. "9–15 Nov 2026" */
					? sprintf( __( 'Ticket sales and paid revenue for the week of %s.', 'fair-events' ), $period )
					/* translators: %s: reporting day, e.g. "November 17, 2026" */
					: sprintf( __( 'Ticket sales and paid revenue for %s.', 'fair-events' ), $period )
			)
		);

		if ( self::test_only_report( $report ) ) {
			$html .= EmailLayout::paragraph(
				'<strong>' . esc_html__( 'Every sale in this period was a test payment. Production figures for the period are zero.', 'fair-events' ) . '</strong>',
				EmailLayout::NOTE
			);
		}

		$excluded   = array();
		$incomplete = false;
		$missing    = false;
		$shown      = array();
		$currency   = Money::site_currency();
		foreach ( $report['groups'] as $group ) {
			if ( $report['central'] ) {
				$html .= EmailLayout::heading( DisplayText::html( DisplayText::decode( (string) $group['organizer']['name'] ) ) );
			}
			if ( ! $group['events'] ) {
				$html .= EmailLayout::paragraph( esc_html__( 'No sales in this period.', 'fair-events' ) );
				continue;
			}

			$html .= self::table( $group['events'] );
			foreach ( $group['events'] as $event ) {
				foreach ( self::shown_modes( $event ) as $mode ) {
					$shown[ $mode ] = true;
					$figures        = $event['modes'][ $mode ];
					foreach ( array( $figures['period_revenue'], $figures['total_revenue'] ) as $revenue ) {
						$currency = $revenue['currency'];
						$excluded = array_merge( $excluded, $revenue['excluded_currencies'] );
						if ( PurchasePaymentHistory::STATE_INCOMPLETE === $revenue['state'] ) {
							$incomplete = true;
						} elseif ( PurchasePaymentHistory::STATE_UNAVAILABLE === $revenue['state'] ) {
							$missing = true;
						}
					}
				}
			}
		}

		return $html . self::notes( $currency, array_values( array_unique( $excluded ) ), $incomplete, $missing, array_keys( $shown ) );
	}

	/**
	 * One organizer's events: per event, its name on a full-width row and
	 * then, per payment mode it has figures in, the mode's label and a
	 * label and value per row, the period pair before the to-date pair
	 * (#2615, #2705). One layout at every width, because email clients
	 * strip responsive styles; sharing one table keeps values aligned
	 * across events.
	 *
	 * @param array[] $events Events.
	 * @return string HTML.
	 */
	private static function table( array $events ) {
		$html = '<table cellpadding="0" cellspacing="0" style="' . self::TABLE . '">'
			. '<colgroup><col style="width: 55%;"><col style="width: 45%;"></colgroup>';
		foreach ( $events as $event ) {
			$name = DisplayText::html( (string) $event['title'] );
			if ( $event['is_series'] ) {
				$name .= ' <span style="font-weight: normal; color: #666666;">' . esc_html__( '(series)', 'fair-events' ) . '</span>';
			}

			$html .= '<tbody>'
				. '<tr><th colspan="2" scope="rowgroup" style="' . self::EVENT . '">' . $name . '</th></tr>';
			if ( self::test_only( $event ) ) {
				$html .= '<tr><td colspan="2" style="' . self::ONLY . '">' . esc_html__( 'Only test payments in this period.', 'fair-events' ) . '</td></tr>';
			}
			foreach ( self::shown_modes( $event ) as $mode ) {
				$figures = $event['modes'][ $mode ];
				$html   .= '<tr><td colspan="2" style="' . self::MODE . '">' . esc_html( self::mode_label( $mode ) ) . '</td></tr>'
					. self::row( __( 'Tickets sold', 'fair-events' ), number_format_i18n( (int) $figures['period_tickets'] ) )
					. self::row( __( 'Paid revenue', 'fair-events' ), self::revenue( $figures['period_revenue'] ) )
					. self::row( __( 'Tickets to date', 'fair-events' ), number_format_i18n( (int) $figures['total_tickets'] ), true )
					. self::row( __( 'Revenue to date', 'fair-events' ), self::revenue( $figures['total_revenue'] ) );
			}
			$html .= '</tbody>';
		}

		return $html . '</table>';
	}

	/**
	 * A payment mode's label.
	 *
	 * @param string $mode Payment mode.
	 * @return string Plain text.
	 */
	public static function mode_label( $mode ) {
		if ( PaymentMode::TEST === $mode ) {
			return __( 'Test payments', 'fair-events' );
		}
		if ( PaymentMode::UNKNOWN === $mode ) {
			return __( 'Unknown payment mode', 'fair-events' );
		}
		return __( 'Production', 'fair-events' );
	}

	/**
	 * The modes an event shows: Production always, Test and Unknown when
	 * the period or the totals to date have activity in them.
	 *
	 * @param array $event Event.
	 * @return string[]
	 */
	private static function shown_modes( array $event ) {
		$modes = array( PaymentMode::PRODUCTION );
		foreach ( array( PaymentMode::TEST, PaymentMode::UNKNOWN ) as $mode ) {
			if ( isset( $event['modes'][ $mode ] ) && ( self::active( $event['modes'][ $mode ], 'period' ) || self::active( $event['modes'][ $mode ], 'total' ) ) ) {
				$modes[] = $mode;
			}
		}
		return $modes;
	}

	/**
	 * Whether a mode's figures have tickets or paid money.
	 *
	 * @param array  $figures Mode figures.
	 * @param string $scope   'period' or 'total'.
	 * @return bool
	 */
	private static function active( array $figures, $scope ) {
		return (int) $figures[ $scope . '_tickets' ] > 0 || SalesSummaryStatistics::has_amount( $figures[ $scope . '_revenue' ] );
	}

	/**
	 * Whether an event's activity in the period is test payments only.
	 *
	 * @param array $event Event.
	 * @return bool
	 */
	private static function test_only( array $event ) {
		return self::active( $event['modes'][ PaymentMode::TEST ], 'period' )
			&& ! self::active( $event['modes'][ PaymentMode::PRODUCTION ], 'period' )
			&& ! self::active( $event['modes'][ PaymentMode::UNKNOWN ], 'period' );
	}

	/**
	 * Whether every event in the report had only test activity in the
	 * period.
	 *
	 * @param array $report Report.
	 * @return bool
	 */
	private static function test_only_report( array $report ) {
		$any = false;
		foreach ( $report['groups'] as $group ) {
			foreach ( $group['events'] as $event ) {
				if ( ! self::test_only( $event ) ) {
					return false;
				}
				$any = true;
			}
		}
		return $any;
	}

	/**
	 * A labelled figure.
	 *
	 * @param string $label    Plain-text label.
	 * @param string $value    Plain-text value.
	 * @param bool   $to_date  Whether this row starts the to-date pair.
	 * @return string HTML.
	 */
	private static function row( $label, $value, $to_date = false ) {
		$gap = $to_date ? ' padding-top: 8px; border-top: 1px dotted #cccccc;' : '';
		return '<tr>'
			. '<th scope="row" style="' . self::LABEL . $gap . '">' . esc_html( $label ) . '</th>'
			. '<td style="' . self::VALUE . $gap . '">' . esc_html( $value ) . '</td>'
			. '</tr>';
	}

	/**
	 * A revenue figure: the amount, marked when incomplete; never 0 when
	 * it can't be read.
	 *
	 * @param array $revenue Revenue summary.
	 * @return string Plain text.
	 */
	public static function revenue( array $revenue ) {
		if ( PurchasePaymentHistory::STATE_UNAVAILABLE === $revenue['state'] || null === $revenue['total'] ) {
			return __( 'Not available', 'fair-events' );
		}

		$amount = Money::format_display( (float) $revenue['total'], $revenue['currency'] );
		return PurchasePaymentHistory::STATE_INCOMPLETE === $revenue['state']
			/* translators: %s: amount with currency, e.g. "120.00 EUR" */
			? sprintf( __( '%s (incomplete)', 'fair-events' ), $amount )
			: $amount;
	}

	/**
	 * What the figures count.
	 *
	 * @param string   $currency   Site currency.
	 * @param string[] $excluded   Currencies left out.
	 * @param bool     $incomplete Whether a figure is incomplete.
	 * @param bool     $missing    Whether revenue couldn't be read.
	 * @param string[] $modes      Payment modes shown.
	 * @return string HTML.
	 */
	private static function notes( $currency, array $excluded, $incomplete, $missing, array $modes = array() ) {
		$notes = array(
			__( 'Tickets sold counts the confirmed tickets bought in this period. Cancelled tickets are not counted. A refunded ticket counts until it is cancelled.', 'fair-events' ),
			/* translators: %s: currency code, e.g. "EUR" */
			sprintf( __( 'Paid revenue is the paid amount assigned to each event’s purchases in %s. Refunded payments are not counted.', 'fair-events' ), $currency ),
			__( 'A whole-series purchase is counted once, under its series.', 'fair-events' ),
			__( 'Totals to date count every sale so far, as of when this summary was generated.', 'fair-events' ),
			__( 'Production counts live payments, plus free and manually recorded tickets.', 'fair-events' ),
		);
		if ( in_array( PaymentMode::TEST, $modes, true ) ) {
			$notes[] = __( 'Test payments were made in test mode. They are not real sales and are not counted in production figures.', 'fair-events' );
		}
		if ( in_array( PaymentMode::UNKNOWN, $modes, true ) ) {
			$notes[] = __( 'Unknown payment mode: payments whose mode can’t be established, for example from before modes were recorded. They are not counted in production or test figures.', 'fair-events' );
		}
		if ( $excluded ) {
			/* translators: %s: comma-separated currency codes, e.g. "USD, GBP" */
			$notes[] = sprintf( __( 'Payments in other currencies are not converted or included: %s.', 'fair-events' ), implode( ', ', $excluded ) );
		}
		if ( $incomplete ) {
			$notes[] = __( 'Incomplete: some paid money for the event is not assigned to its purchases yet. The amount shown is what is assigned so far.', 'fair-events' );
		}
		if ( $missing ) {
			$notes[] = __( 'Revenue isn’t available because payment information can’t be read.', 'fair-events' );
		}

		$html = '';
		foreach ( $notes as $note ) {
			$html .= EmailLayout::paragraph( esc_html( $note ), EmailLayout::NOTE );
		}
		return $html;
	}
}
