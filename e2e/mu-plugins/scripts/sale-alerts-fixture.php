<?php
/**
 * Drive and inspect Telegram ticket sale alerts (#2448) for
 * SaleAlerts.api.spec.js.
 *
 * Usage: wp eval-file .../sale-alerts-fixture.php <action> <json>
 *
 * Actions:
 *   stash      {}  Keep the saved alert settings and bot token to restore,
 *                  then save a well-formed test token.
 *   restore    {}  Put back what `stash` kept.
 *   run        {transactionId}  Run the alert worker for a transaction, as
 *                  its scheduled event would.
 *   recover    {}  Run the hourly recovery once.
 *   digests    {organizer}  Queued digests of an organizer (#2449): when,
 *                  in site-local time, and their arguments.
 *   fire       {organizer}  Run an organizer's queued digests now, as
 *                  WP-Cron would: each is removed, then its callback runs.
 *   retype     {signupId, ticketTypeId}  Give the purchase's last ticket
 *                  unit another ticket type, as an organizer can.
 *   telegram   {chatIds}  Requests the Telegram double logged for those
 *                  chats: text and parse mode.
 *   rows       {transactionIds}  Alert records of those transactions.
 *   cleanup    {transactionIds, chatIds}  Remove those records, every
 *                  queued digest and the double's log entries for those
 *                  chats.
 *   legacy     {settings}  Store settings as a site saved them before the
 *                  organizer switch became the only one (with a sitewide
 *                  `enabled`), run the upgrade migration and return what
 *                  is stored afterwards.
 *   stored     {}  The settings option exactly as stored.
 *   token      {token}  Save that bot token, or remove it when null.
 *   payment-mode {mode}  Switch Connector's site mode to 'live'; any other
 *                  value puts it back to test (#2705).
 *   legacy-sale {eventDateId, providerMode?}  A historical paid sale of one
 *                  ticket whose mode was never recorded (provider_mode NULL,
 *                  testmode 0, no logged Mollie call), plus a free confirmed
 *                  signup. With providerMode, Mollie's mode is recorded.
 *   legacy-cleanup {signupIds, transactionId}  Remove what legacy-sale made.
 *   summary    {eventDateId}  The event's sales summary figures per mode
 *                  for today and this week, and each rendered as a
 *                  single-organizer email.
 *   alerts     {transactionIds}  Each sale's Telegram alert, and the
 *                  Telegram digest of all of them (#2739).
 *
 * Prints one `E2E_SALE_ALERTS:{json}` line.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Models\EventDates;
use FairEvents\Models\EventTicket;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Notifications\SaleAlertDispatcher;
use FairEvents\Notifications\SaleAlertFormatter;
use FairEvents\Notifications\SaleAlertLog;
use FairEvents\Notifications\SaleAlertSettings;
use FairEvents\Notifications\SaleAlertSource;
use FairEvents\Notifications\SalesSummaryRenderer;
use FairEvents\Notifications\ScheduledSends;
use FairEvents\Notifications\TelegramSettings;
use FairEvents\Services\SalesSummaryStatistics;

global $wpdb;

$fixture_action = isset( $args[0] ) ? (string) $args[0] : '';
$data           = isset( $args[1] ) ? json_decode( (string) $args[1], true ) : array();
if ( ! is_array( $data ) ) {
	WP_CLI::error( 'Second argument must be a JSON object.' );
}

$stash_option = 'fair_e2e_sale_alerts_stash';
$log_option   = 'fair_e2e_telegram_requests';
$result       = array();

switch ( $fixture_action ) {
	case 'stash':
		if ( false === get_option( $stash_option, false ) ) {
			update_option(
				$stash_option,
				array(
					'settings' => get_option( SaleAlertSettings::OPTION, null ),
					'token'    => get_option( TelegramSettings::TOKEN_OPTION, null ),
				),
				false
			);
		}
		delete_option( SaleAlertSettings::OPTION );
		update_option( TelegramSettings::TOKEN_OPTION, '123456789:AAEabcdefghijklmnopqrstuvwxyz012345', false );
		$result = array( 'installed' => SaleAlertLog::maybe_install() );
		break;

	case 'restore':
		$stash = get_option( $stash_option, false );
		if ( is_array( $stash ) ) {
			foreach ( array(
				SaleAlertSettings::OPTION      => $stash['settings'],
				TelegramSettings::TOKEN_OPTION => $stash['token'],
			) as $option => $value ) {
				if ( null === $value ) {
					delete_option( $option );
				} else {
					update_option( $option, $value, false );
				}
			}
		}
		delete_option( $stash_option );
		$result = array( 'restored' => is_array( $stash ) );
		break;

	case 'run':
		SaleAlertDispatcher::handle_worker( (int) $data['transactionId'] );
		$row    = ( new SaleAlertLog() )->get( (int) $data['transactionId'] );
		$result = array( 'row' => $row );
		break;

	case 'recover':
		SaleAlertDispatcher::handle_recovery();
		$result = array( 'recovered' => true );
		break;

	case 'digests':
		$digests = array();
		foreach ( ScheduledSends::events( SaleAlertDispatcher::DIGEST_HOOK ) as list( $timestamp, $event_args ) ) {
			if ( ( $event_args[0] ?? '' ) === (string) $data['organizer'] ) {
				$digests[] = array(
					'timestamp' => $timestamp,
					'local'     => wp_date( 'N H:i', $timestamp ),
					'args'      => $event_args,
				);
			}
		}
		$result = array( 'digests' => $digests );
		break;

	case 'fire':
		$fired = 0;
		foreach ( ScheduledSends::events( SaleAlertDispatcher::DIGEST_HOOK ) as list( $timestamp, $event_args ) ) {
			if ( ( $event_args[0] ?? '' ) === (string) $data['organizer'] ) {
				wp_unschedule_event( $timestamp, SaleAlertDispatcher::DIGEST_HOOK, $event_args );
				SaleAlertDispatcher::handle_digest( ...$event_args );
				++$fired;
			}
		}
		$result = array( 'fired' => $fired );
		break;

	case 'retype':
		$units  = EventTicket::get_by_signup_id( (int) $data['signupId'] );
		$last   = end( $units );
		$result = array( 'retyped' => $last ? EventTicket::set_ticket_type( (int) $last->id, (int) $data['ticketTypeId'] ) : false );
		break;

	case 'telegram':
		$chats    = array_map( 'strval', (array) ( $data['chatIds'] ?? array() ) );
		$requests = array();
		foreach ( (array) get_option( $log_option, array() ) as $entry ) {
			if ( in_array( (string) ( $entry['chat_id'] ?? '' ), $chats, true ) ) {
				$requests[] = array(
					'chat_id'    => (string) $entry['chat_id'],
					'text'       => (string) ( $entry['text'] ?? '' ),
					'parse_mode' => (string) ( $entry['parse_mode'] ?? '' ),
				);
			}
		}
		$result = array( 'requests' => $requests );
		break;

	case 'rows':
		$log  = new SaleAlertLog();
		$rows = array();
		foreach ( array_map( 'intval', (array) ( $data['transactionIds'] ?? array() ) ) as $transaction_id ) {
			$rows[ $transaction_id ] = $log->get( $transaction_id );
		}
		$result = array(
			'rows'      => $rows,
			'scheduled' => array_map(
				static function ( $transaction_id ) {
					return false !== wp_next_scheduled( SaleAlertDispatcher::WORKER_HOOK, array( $transaction_id ) );
				},
				array_map( 'intval', (array) ( $data['transactionIds'] ?? array() ) )
			),
		);
		break;

	case 'cleanup':
		foreach ( array_map( 'intval', (array) ( $data['transactionIds'] ?? array() ) ) as $transaction_id ) {
			$wpdb->delete( SaleAlertLog::table_name(), array( 'transaction_id' => $transaction_id ) );
			wp_clear_scheduled_hook( SaleAlertDispatcher::WORKER_HOOK, array( $transaction_id ) );
		}
		wp_unschedule_hook( SaleAlertDispatcher::DIGEST_HOOK );
		$chats = array_map( 'strval', (array) ( $data['chatIds'] ?? array() ) );
		update_option(
			$log_option,
			array_values(
				array_filter(
					(array) get_option( $log_option, array() ),
					static function ( $entry ) use ( $chats ) {
						return ! in_array( (string) ( $entry['chat_id'] ?? '' ), $chats, true );
					}
				)
			),
			false
		);
		$result = array( 'cleaned' => true );
		break;

	case 'legacy':
		update_option( SaleAlertSettings::OPTION, (array) ( $data['settings'] ?? array() ), false );
		$migrated = SaleAlertSettings::migrate();
		$result   = array(
			'migrated' => $migrated,
			'stored'   => get_option( SaleAlertSettings::OPTION, null ),
		);
		break;

	case 'stored':
		$result = array( 'stored' => get_option( SaleAlertSettings::OPTION, null ) );
		break;

	case 'token':
		if ( null === ( $data['token'] ?? null ) ) {
			delete_option( TelegramSettings::TOKEN_OPTION );
		} else {
			update_option( TelegramSettings::TOKEN_OPTION, (string) $data['token'], false );
		}
		$result = array( 'token' => null !== ( $data['token'] ?? null ) );
		break;

	case 'payment-mode':
		// fair-e2e-support.php pins the mode; this option switches it.
		if ( 'live' === ( $data['mode'] ?? null ) ) {
			update_option( 'fair_e2e_payment_mode_live', 1, false );
		} else {
			delete_option( 'fair_e2e_payment_mode_live' );
		}
		$result = array( 'mode' => get_option( 'fair_payment_mode', 'test' ) );
		break;

	case 'legacy-sale':
		$now        = current_time( 'mysql' );
		$signup_ids = array();
		foreach ( array( 15, 0 ) as $amount ) {
			$wpdb->insert(
				$wpdb->prefix . 'fair_events_signups',
				array(
					'event_date_id' => (int) $data['eventDateId'],
					'name'          => 'Legacy buyer',
					'email'         => 'legacy-2705@sale-alerts.example.com',
					'quantity'      => 1,
					'amount'        => $amount,
					'status'        => 'confirmed',
					'created_at'    => $now,
				)
			);
			$signup_ids[] = (int) $wpdb->insert_id;
		}
		$wpdb->insert(
			\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
			array(
				'mollie_payment_id' => 'tr_legacy2705' . wp_rand( 1000, 9999 ),
				'event_date_id'     => (int) $data['eventDateId'],
				'amount'            => 15,
				'currency'          => \FairEventsShared\Money::site_currency(),
				'status'            => 'paid',
				'testmode'          => 0,
				'provider_mode'     => $data['providerMode'] ?? null,
				'metadata'          => wp_json_encode( array( 'source' => 'fair-events-get-tickets' ) ),
			)
		);
		$transaction_id = (int) $wpdb->insert_id;
		SignupPaymentLink::insert(
			array(
				'signup_id'        => $signup_ids[0],
				'transaction_id'   => $transaction_id,
				'role'             => SignupPaymentLink::ROLE_CHARGE,
				'allocated_amount' => 15,
				'currency'         => \FairEventsShared\Money::site_currency(),
				'attribution'      => SignupPaymentLink::ATTRIBUTION_BACKFILL,
				'evidence'         => '{"type":"e2e-2705"}',
				'created_at'       => $now,
			)
		);
		$result = array(
			'signupIds'     => $signup_ids,
			'transactionId' => $transaction_id,
		);
		break;

	case 'legacy-cleanup':
		$wpdb->delete( SignupPaymentLink::table(), array( 'transaction_id' => (int) $data['transactionId'] ) );
		$wpdb->delete( \FairPaymentsConnector\Database\Schema::get_payments_table_name(), array( 'id' => (int) $data['transactionId'] ) );
		foreach ( array_map( 'intval', (array) ( $data['signupIds'] ?? array() ) ) as $signup_id ) {
			$wpdb->delete( $wpdb->prefix . 'fair_events_signups', array( 'id' => $signup_id ) );
		}
		$result = array( 'cleaned' => true );
		break;

	case 'summary':
		$date     = EventDates::get_by_id( (int) $data['eventDateId'] );
		$owner_id = $date && 'generated' === $date->occurrence_type && (int) $date->master_id ? (int) $date->master_id : (int) $data['eventDateId'];
		$today    = new DateTimeImmutable( 'today', wp_timezone() );
		$monday   = $today->modify( 'monday this week' );
		$result   = array();
		foreach ( array(
			'daily'  => array( $today, $today->modify( '+1 day' ) ),
			'weekly' => array( $monday, $monday->modify( '+7 days' ) ),
		) as $frequency => list( $from, $to ) ) {
			$events = array_values(
				array_filter(
					( new SalesSummaryStatistics() )->for_period( $from->format( 'Y-m-d H:i:s' ), $to->format( 'Y-m-d H:i:s' ) ),
					static function ( $event ) use ( $owner_id ) {
						return (int) $event['event_id'] === $owner_id;
					}
				)
			);

			$organizer            = array(
				'id'   => 'default',
				'name' => 'E2E organizer',
			);
			$result[ $frequency ] = array(
				'modes' => $events ? $events[0]['modes'] : null,
				'html'  => SalesSummaryRenderer::compose(
					array(
						'key'       => 'default',
						'central'   => false,
						'frequency' => $frequency,
						'period'    => array(
							'start' => $from->format( 'Y-m-d' ),
							'end'   => $to->modify( '-1 day' )->format( 'Y-m-d' ),
						),
						'organizer' => $organizer,
						'groups'    => array(
							array(
								'organizer' => $organizer,
								'events'    => $events,
							),
						),
						'empty'     => ! $events,
					)
				)['html'],
			);
		}
		break;

	case 'alerts':
		$source = new SaleAlertSource();
		$sales  = array();
		foreach ( array_map( 'intval', (array) $data['transactionIds'] ) as $transaction_id ) {
			$loaded  = $source->load( $transaction_id );
			$sales[] = array(
				'event_id' => $loaded['event']['id'],
				'title'    => $loaded['event']['title'],
				'dates'    => $loaded['dates'],
				'tickets'  => $loaded['tickets'],
				'amount'   => $loaded['transaction']['amount'],
				'currency' => $loaded['transaction']['currency'],
				'mode'     => $loaded['transaction']['mode'],
			);
		}
		$result = array(
			'modes'  => array_column( $sales, 'mode' ),
			'alerts' => array_map( array( SaleAlertFormatter::class, 'html' ), $sales ),
			'digest' => SaleAlertFormatter::digest_html( $sales ),
		);
		break;

	default:
		WP_CLI::error( 'Unknown action: ' . $fixture_action );
}

WP_CLI::line( 'E2E_SALE_ALERTS:' . wp_json_encode( $result ) );
