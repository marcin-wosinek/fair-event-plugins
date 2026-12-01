<?php
/**
 * Checkout diagnostics REST API Controller
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use DateTimeImmutable;
use DateTimeZone;
use FairEvents\Services\CheckoutDiagnostics;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Blocked checkout attempts for administrators (#2583): a filtered page of
 * them, newest first, with counts per reason and per event for the
 * selected period. Read-only. Needs `manage_options`: 401 when logged out,
 * 403 without it.
 */
class CheckoutDiagnosticsController extends WP_REST_Controller {

	/**
	 * Namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Base route.
	 *
	 * @var string
	 */
	protected $rest_base = 'checkout-diagnostics';

	/**
	 * Selectable periods, in hours; `custom` uses `from` and `to`.
	 */
	public const PERIODS = array(
		'24h' => 24,
		'7d'  => 168,
		'30d' => 720,
	);

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$date = array(
			'type'              => 'string',
			'default'           => '',
			'validate_callback' => static function ( $value ) {
				return '' === $value || ( is_string( $value ) && null !== self::parse_date( $value ) );
			},
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_items' ),
				'permission_callback' => array( $this, 'get_items_permissions_check' ),
				'args'                => array(
					'page'          => array(
						'type'              => 'integer',
						'minimum'           => 1,
						'default'           => 1,
						'validate_callback' => 'rest_validate_request_arg',
					),
					'per_page'      => array(
						'type'              => 'integer',
						'minimum'           => 1,
						'maximum'           => 100,
						'default'           => 50,
						'validate_callback' => 'rest_validate_request_arg',
					),
					'period'        => array(
						'type'              => 'string',
						'enum'              => array_merge( array_keys( self::PERIODS ), array( 'custom' ) ),
						'default'           => '7d',
						'validate_callback' => 'rest_validate_request_arg',
					),
					'from'          => $date,
					'to'            => $date,
					'event_date_id' => array(
						'type'              => 'integer',
						'minimum'           => 0,
						'default'           => 0,
						'validate_callback' => 'rest_validate_request_arg',
					),
					'reason'        => array(
						'type'              => 'string',
						'enum'              => array_merge( array( '' ), CheckoutDiagnostics::REASONS ),
						'default'           => '',
						'validate_callback' => 'rest_validate_request_arg',
					),
				),
			)
		);
	}

	/**
	 * Administrators only.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_items_permissions_check( $request ) {
		unset( $request );
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'rest_forbidden', __( 'You must be logged in.', 'fair-events' ), array( 'status' => 401 ) );
		}
		if ( ! current_user_can( 'manage_options' ) ) {
			return new WP_Error( 'rest_forbidden', __( 'You do not have permission to view checkout diagnostics.', 'fair-events' ), array( 'status' => 403 ) );
		}
		return true;
	}

	/**
	 * One page of blocked attempts with the period's counts.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_items( $request ) {
		$range = $this->range( $request );
		if ( is_wp_error( $range ) ) {
			return $range;
		}

		$page     = (int) $request['page'];
		$per_page = (int) $request['per_page'];
		$filters  = $range + array(
			'event_date_id' => (int) $request['event_date_id'],
			'reason'        => (string) $request['reason'],
		);

		$result = array(
			'items' => array(),
			'total' => 0,
		);
		$counts = array_fill_keys( CheckoutDiagnostics::REASONS, 0 );
		$events = array();
		if ( CheckoutDiagnostics::is_available() ) {
			$result = CheckoutDiagnostics::query( $filters, $page, $per_page );
			$counts = CheckoutDiagnostics::count_by_reason( $filters );
			$events = CheckoutDiagnostics::count_by_event( $filters );
		}

		$ids = array_keys( $events );
		foreach ( $result['items'] as $item ) {
			$ids[] = (int) $item['event_date_id'];
			$ids[] = (int) $item['occurrence_id'];
		}
		$labels = CheckoutDiagnostics::event_labels( $ids );

		$items = array();
		foreach ( $result['items'] as $item ) {
			$items[] = array(
				'id'            => $item['id'],
				'created_at'    => gmdate( 'Y-m-d\TH:i:s\Z', strtotime( $item['created_at'] . ' UTC' ) ),
				'stage'         => $item['stage'],
				'reason'        => $item['reason'],
				'event_date_id' => $item['event_date_id'],
				'occurrence_id' => $item['occurrence_id'],
				'event'         => null === $item['event_date_id'] ? null : ( $labels[ $item['event_date_id'] ] ?? null ),
				'occurrence'    => null === $item['occurrence_id'] ? null : ( $labels[ $item['occurrence_id'] ] ?? null ),
			);
		}

		$event_facets = array();
		foreach ( $events as $event_date_id => $count ) {
			$event_facets[] = array(
				'id'    => $event_date_id,
				'count' => $count,
				'event' => $labels[ $event_date_id ] ?? null,
			);
		}

		return rest_ensure_response(
			array(
				'items'          => $items,
				'total'          => $result['total'],
				'page'           => $page,
				'per_page'       => $per_page,
				'total_pages'    => max( 1, (int) ceil( $result['total'] / max( 1, $per_page ) ) ),
				'counts'         => $counts,
				'events'         => $event_facets,
				'retention_days' => CheckoutDiagnostics::RETENTION_DAYS,
				'max_rows'       => CheckoutDiagnostics::MAX_ROWS,
			)
		);
	}

	/**
	 * UTC bounds of the selected period. Custom dates are whole days in the
	 * site's timezone, `to` included.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array{after: string, before: string}|WP_Error
	 */
	private function range( $request ) {
		$period = (string) $request['period'];
		if ( isset( self::PERIODS[ $period ] ) ) {
			return array(
				'after'  => gmdate( 'Y-m-d H:i:s', time() - self::PERIODS[ $period ] * HOUR_IN_SECONDS ),
				'before' => '',
			);
		}

		$from = '' === (string) $request['from'] ? null : self::parse_date( (string) $request['from'] );
		$to   = '' === (string) $request['to'] ? null : self::parse_date( (string) $request['to'] );
		if ( $from && $to && $from > $to ) {
			return new WP_Error( 'invalid_date_range', __( 'The start date must be on or before the end date.', 'fair-events' ), array( 'status' => 400 ) );
		}

		$utc = new DateTimeZone( 'UTC' );
		return array(
			'after'  => $from ? $from->setTimezone( $utc )->format( 'Y-m-d H:i:s' ) : '',
			'before' => $to ? $to->modify( '+1 day' )->setTimezone( $utc )->format( 'Y-m-d H:i:s' ) : '',
		);
	}

	/**
	 * Midnight of a 'Y-m-d' date in the site's timezone.
	 *
	 * @param string $value Date.
	 * @return DateTimeImmutable|null Null when it is not a real date.
	 */
	private static function parse_date( $value ) {
		$date = DateTimeImmutable::createFromFormat( '!Y-m-d', $value, wp_timezone() );
		return $date && $date->format( 'Y-m-d' ) === $value ? $date : null;
	}
}
