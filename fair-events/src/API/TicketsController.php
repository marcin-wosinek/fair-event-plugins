<?php
/**
 * REST API Controller for Tickets
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use FairEvents\Models\TicketTypeGroupRestriction;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEvents\Models\EventDateSetting;
use FairEvents\Models\TicketType;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketTypeActivity;
use FairEvents\Services\EventSchedule;
use FairEvents\Services\TicketCapacity;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * Handles tickets REST API endpoints
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Register the routes for tickets
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/tickets',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'items_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Event date ID.', 'fair-events' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_items' ),
					'permission_callback' => array( $this, 'items_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Event date ID.', 'fair-events' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/tickets/import',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'import_items' ),
					'permission_callback' => array( $this, 'items_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Event date ID.', 'fair-events' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
			)
		);
	}

	/**
	 * Check permissions for ticket operations
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function items_permissions_check( $request ) {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Get full ticket config for an event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success.
	 */
	public function get_items( $request ) {
		$event_date_id = (int) $request->get_param( 'id' );
		$event_date    = EventDates::get_by_id( $event_date_id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		return new WP_REST_Response( $this->build_response( $event_date_id, $event_date ), 200 );
	}

	/**
	 * Bulk save entire ticket config
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success.
	 */
	public function update_items( $request ) {
		$event_date_id = (int) $request->get_param( 'id' );
		$event_date    = EventDates::get_by_id( $event_date_id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$body        = $request->get_json_params();
		$rules_error = $this->validate_activity_rules( $body['ticket_types'] ?? array(), $body['options'] ?? array() );
		if ( is_wp_error( $rules_error ) ) {
			return $rules_error;
		}
		$periods_error = $this->validate_sale_periods( $body['sale_periods'] ?? array() );
		if ( is_wp_error( $periods_error ) ) {
			return $periods_error;
		}
		$a_la_carta = $this->normalize_a_la_carta( $body, true );
		if ( is_wp_error( $a_la_carta ) ) {
			return $a_la_carta;
		}
		// An option left out of the save is deleted below; one the schedule
		// links to has to leave the schedule first.
		$kept_option_ids = array();
		foreach ( (array) ( $body['options'] ?? array() ) as $option_data ) {
			if ( ! empty( $option_data['id'] ) && '' !== sanitize_text_field( $option_data['name'] ?? '' ) ) {
				$kept_option_ids[] = (int) $option_data['id'];
			}
		}
		$schedule_error = EventSchedule::guard_option_removal( $event_date_id, $kept_option_ids );
		if ( is_wp_error( $schedule_error ) ) {
			return $schedule_error;
		}

		// 1. Update capacity on event_dates row.
		$event_date_updates = array();
		if ( array_key_exists( 'capacity', $body ) ) {
			$event_date_updates['capacity'] = null !== $body['capacity'] ? absint( $body['capacity'] ) : null;
		}
		if ( ! empty( $event_date_updates ) ) {
			EventDates::update_by_id( $event_date_id, $event_date_updates );
		}

		// 2. Diff ticket types.
		$incoming_types = $body['ticket_types'] ?? array();
		$type_ids       = $this->sync_ticket_types( $event_date_id, $incoming_types );

		// 3. Diff sale periods.
		$incoming_periods = $body['sale_periods'] ?? array();
		$period_ids       = $this->sync_sale_periods( $event_date_id, $incoming_periods );

		// 4. Delete all prices for this event and re-insert.
		TicketPrice::delete_by_event_date_id( $event_date_id );

		$incoming_prices = $body['prices'] ?? array();
		foreach ( $incoming_prices as $price_data ) {
			$type_id   = $type_ids[ (int) ( $price_data['ticket_type_index'] ?? -1 ) ] ?? 0;
			$period_id = $period_ids[ (int) ( $price_data['sale_period_index'] ?? -1 ) ] ?? 0;
			$price     = isset( $price_data['price'] ) ? (float) $price_data['price'] : 0;
			$cap       = isset( $price_data['capacity'] ) && null !== $price_data['capacity']
				? absint( $price_data['capacity'] )
				: null;

			if ( $type_id && $period_id ) {
				TicketPrice::create( $type_id, $period_id, $price, $cap );
			}
		}

		// 5. Save settings.
		if ( isset( $body['settings'] ) && is_array( $body['settings'] ) ) {
			EventDateSetting::set_multiple( $event_date_id, $this->normalize_settings( $body['settings'] ) );
		}

		// 6. Sync ticket options.
		$existing_options = \FairEvents\Models\TicketOption::get_all_by_event_date_id( $event_date_id );
		$existing_ids     = array_map( fn( $o ) => $o->id, $existing_options );
		$incoming_options = $body['options'] ?? array();
		$kept_ids         = array();
		$option_ids       = array();
		foreach ( $incoming_options as $index => $option_data ) {
			$name              = sanitize_text_field( $option_data['name'] ?? '' );
			$short_name_raw    = $option_data['short_name'] ?? null;
			$short_name        = ( null !== $short_name_raw && '' !== $short_name_raw )
				? sanitize_text_field( $short_name_raw )
				: null;
			$price             = isset( $option_data['price'] ) ? (float) $option_data['price'] : 0.0;
			$discounted_price  = null;
			$capacity_raw      = $option_data['capacity'] ?? null;
			$capacity          = ( null === $capacity_raw || '' === $capacity_raw )
				? null
				: absint( $capacity_raw );
			$derive            = ! empty( $option_data['derive_price_from_sale_period'] );
			$period_prices_raw = isset( $option_data['period_prices'] ) && is_array( $option_data['period_prices'] )
				? $option_data['period_prices']
				: array();
			if ( '' === $name ) {
				continue;
			}
			$option_id = isset( $option_data['id'] ) ? (int) $option_data['id'] : 0;
			if ( $option_id && in_array( $option_id, $existing_ids, true ) ) {
				\FairEvents\Models\TicketOption::update( $option_id, $name, $price, $index, $short_name, $discounted_price, $capacity, $derive );
				$kept_ids[]      = $option_id;
				$saved_option_id = $option_id;
			} else {
				$new_id = \FairEvents\Models\TicketOption::create( $event_date_id, $name, $price, $index, $short_name, $discounted_price, $capacity, $derive );
				if ( $new_id ) {
					$kept_ids[]      = $new_id;
					$saved_option_id = (int) $new_id;
				} else {
					$saved_option_id = 0;
				}
			}

			// Replace per-period prices for this option.
			if ( $saved_option_id ) {
				$option_ids[ $index ] = $saved_option_id;
				\FairEvents\Models\TicketOptionPrice::delete_by_option_id( $saved_option_id );
				if ( $derive ) {
					foreach ( $period_prices_raw as $pp ) {
						$pp_index     = (int) ( $pp['sale_period_index'] ?? -1 );
						$pp_period_id = isset( $pp['sale_period_id'] )
							? (int) $pp['sale_period_id']
							: ( $period_ids[ $pp_index ] ?? 0 );
						if ( ! $pp_period_id ) {
							continue;
						}
						$pp_price = isset( $pp['price'] ) ? (float) $pp['price'] : 0.0;
						\FairEvents\Models\TicketOptionPrice::upsert( $saved_option_id, $pp_period_id, $pp_price );
					}
				}
			}
		}
		$to_delete = array_diff( $existing_ids, $kept_ids );
		foreach ( $to_delete as $del_id ) {
			\FairEvents\Models\TicketOptionPrice::delete_by_option_id( (int) $del_id );
			TicketTypeActivity::delete_by_option_id( (int) $del_id );
			global $wpdb;
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$wpdb->delete(
				$wpdb->prefix . 'fair_events_ticket_options',
				array( 'id' => $del_id ),
				array( '%d' )
			);
		}

		// 7. Store the "A la carta" configuration of the saved ticket types.
		if ( ! $this->save_a_la_carta( $a_la_carta, $type_ids, $period_ids, $option_ids ) ) {
			return $this->a_la_carta_save_error();
		}

		// 8. Return refreshed response.
		$event_date = EventDates::get_by_id( $event_date_id );

		return new WP_REST_Response( $this->build_response( $event_date_id, $event_date ), 200 );
	}

	/**
	 * Import a ticket configuration, replacing the existing one atomically.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success.
	 */
	public function import_items( $request ) {
		$event_date_id = (int) $request->get_param( 'id' );
		$event_date    = EventDates::get_by_id( $event_date_id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$body = $request->get_json_params();
		if ( ! is_array( $body ) ) {
			return new WP_Error(
				'rest_invalid_import',
				__( 'Invalid import payload.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}
		$rules_error = $this->validate_activity_rules( $body['ticket_types'] ?? array(), $body['options'] ?? array() );
		if ( is_wp_error( $rules_error ) ) {
			return $rules_error;
		}
		$periods_error = $this->validate_sale_periods( $body['sale_periods'] ?? array() );
		if ( is_wp_error( $periods_error ) ) {
			return $periods_error;
		}
		$a_la_carta = $this->normalize_a_la_carta( $body, false );
		if ( is_wp_error( $a_la_carta ) ) {
			return $a_la_carta;
		}
		// An import replaces every option with a new one, which would leave
		// the schedule's workshops pointing at options that are gone.
		$schedule_error = EventSchedule::guard_option_removal( $event_date_id, array() );
		if ( is_wp_error( $schedule_error ) ) {
			return $schedule_error;
		}

		// 1. Update capacity on event_dates row.
		$event_date_updates = array();
		if ( array_key_exists( 'capacity', $body ) ) {
			$event_date_updates['capacity'] = null !== $body['capacity'] && '' !== $body['capacity']
				? absint( $body['capacity'] )
				: null;
		}
		if ( ! empty( $event_date_updates ) ) {
			EventDates::update_by_id( $event_date_id, $event_date_updates );
		}

		// 2. Wipe existing prices, types, and periods for a clean replace.
		TicketPrice::delete_by_event_date_id( $event_date_id );
		TicketTypeActivity::delete_by_event_date_id( $event_date_id );

		$existing_types = TicketType::get_all_by_event_date_id( $event_date_id );
		foreach ( $existing_types as $type ) {
			TicketTypeGroupRestriction::delete_by_ticket_type_id( $type->id );
			TicketType::delete( $type->id );
		}

		$existing_periods = TicketSalePeriod::get_all_by_event_date_id( $event_date_id );
		foreach ( $existing_periods as $period ) {
			TicketSalePeriod::delete( $period->id );
		}

		// 3. Create new ticket types; track new IDs by input index.
		$type_ids_by_index = array();
		$incoming_types    = isset( $body['ticket_types'] ) && is_array( $body['ticket_types'] )
			? $body['ticket_types']
			: array();
		foreach ( $incoming_types as $index => $item ) {
			$name               = sanitize_text_field( $item['name'] ?? '' );
			$capacity           = isset( $item['capacity'] ) && '' !== $item['capacity'] && null !== $item['capacity']
				? absint( $item['capacity'] )
				: null;
			$minimum_activities = isset( $item['minimum_activities'] ) ? absint( $item['minimum_activities'] ) : 0;
			$disable_at         = isset( $item['disable_at'] ) && '' !== $item['disable_at'] && null !== $item['disable_at']
				? sanitize_text_field( $item['disable_at'] )
				: null;
			$recurrence_scope   = in_array( $item['recurrence_scope'] ?? '', TicketType::RECURRENCE_SCOPES, true )
				? $item['recurrence_scope']
				: 'single_instance';
			$minimum_instances  = isset( $item['minimum_instances'] ) ? absint( $item['minimum_instances'] ) : 0;
			$activities_enabled = ( ! array_key_exists( 'activities_enabled', $item ) || ! empty( $item['activities_enabled'] ) ) && 'multiple_instances' !== $recurrence_scope;
			$maximum_activities = array_key_exists( 'maximum_activities', $item ) && null !== $item['maximum_activities'] && '' !== $item['maximum_activities']
				? absint( $item['maximum_activities'] )
				: null;

			$new_id = TicketType::create( $event_date_id, $name, $capacity, $index, $minimum_activities, $disable_at, $recurrence_scope, false, $minimum_instances, $activities_enabled, $maximum_activities, $this->incoming_kind( $item ) );
			if ( $new_id ) {
				$type_ids_by_index[ $index ] = (int) $new_id;

				$group_ids = isset( $item['group_ids'] ) && is_array( $item['group_ids'] )
					? array_values( array_unique( array_filter( array_map( 'absint', $item['group_ids'] ) ) ) )
					: array();
				TicketTypeGroupRestriction::sync_for_ticket_type( (int) $new_id, $group_ids );
			}
		}

		// 4. Create new sale periods; track new IDs by input index.
		$period_ids_by_index = array();
		$incoming_periods    = isset( $body['sale_periods'] ) && is_array( $body['sale_periods'] )
			? $body['sale_periods']
			: array();
		foreach ( $incoming_periods as $index => $item ) {
			$name       = isset( $item['name'] ) ? sanitize_text_field( $item['name'] ) : null;
			$sale_start = ! empty( $item['sale_start'] ) ? sanitize_text_field( $item['sale_start'] ) : null;
			$sale_end   = ! empty( $item['sale_end'] ) ? sanitize_text_field( $item['sale_end'] ) : null;

			$new_id = TicketSalePeriod::create( $event_date_id, $name, $sale_start, $sale_end, $index );
			if ( $new_id ) {
				$period_ids_by_index[ $index ] = (int) $new_id;
			}
		}

		// 5. Create prices, resolving indices to the freshly-created IDs.
		$incoming_prices = isset( $body['prices'] ) && is_array( $body['prices'] )
			? $body['prices']
			: array();
		foreach ( $incoming_prices as $price_data ) {
			if ( ! isset( $price_data['ticket_type_index'], $price_data['sale_period_index'] ) ) {
				continue;
			}
			$type_index   = (int) $price_data['ticket_type_index'];
			$period_index = (int) $price_data['sale_period_index'];

			if ( ! isset( $type_ids_by_index[ $type_index ], $period_ids_by_index[ $period_index ] ) ) {
				continue;
			}

			$price = isset( $price_data['price'] ) ? (float) $price_data['price'] : 0;
			$cap   = isset( $price_data['capacity'] ) && null !== $price_data['capacity'] && '' !== $price_data['capacity']
				? absint( $price_data['capacity'] )
				: null;

			TicketPrice::create(
				$type_ids_by_index[ $type_index ],
				$period_ids_by_index[ $period_index ],
				$price,
				$cap
			);
		}

		// 6. Save settings.
		if ( isset( $body['settings'] ) && is_array( $body['settings'] ) ) {
			EventDateSetting::set_multiple( $event_date_id, $this->normalize_settings( $body['settings'] ) );
		}

		// 7. Import ticket options.
		\FairEvents\Models\TicketOptionPrice::delete_by_event_date_id( $event_date_id );
		\FairEvents\Models\TicketOption::delete_by_event_date_id( $event_date_id );
		$option_ids       = array();
		$incoming_options = isset( $body['options'] ) && is_array( $body['options'] )
			? $body['options']
			: array();
		foreach ( $incoming_options as $index => $option_data ) {
			$name             = sanitize_text_field( $option_data['name'] ?? '' );
			$short_name_raw   = $option_data['short_name'] ?? null;
			$short_name       = ( null !== $short_name_raw && '' !== $short_name_raw )
				? sanitize_text_field( $short_name_raw )
				: null;
			$price            = isset( $option_data['price'] ) ? (float) $option_data['price'] : 0.0;
			$discounted_price = null;
			$capacity_raw     = $option_data['capacity'] ?? null;
			$capacity         = ( null === $capacity_raw || '' === $capacity_raw )
				? null
				: absint( $capacity_raw );
			$derive           = ! empty( $option_data['derive_price_from_sale_period'] );
			if ( '' !== $name ) {
				$new_id = \FairEvents\Models\TicketOption::create( $event_date_id, $name, $price, $index, $short_name, $discounted_price, $capacity, $derive );
				if ( $new_id ) {
					$option_ids[ $index ] = (int) $new_id;
					if ( $derive && isset( $option_data['period_prices'] ) && is_array( $option_data['period_prices'] ) ) {
						foreach ( $option_data['period_prices'] as $pp ) {
							$pp_period_index = (int) ( $pp['sale_period_index'] ?? -1 );
							if ( ! isset( $period_ids_by_index[ $pp_period_index ] ) ) {
								continue;
							}
							$pp_price = isset( $pp['price'] ) ? (float) $pp['price'] : 0.0;
							\FairEvents\Models\TicketOptionPrice::upsert( (int) $new_id, $period_ids_by_index[ $pp_period_index ], $pp_price );
						}
					}
				}
			}
		}

		// 8. Store the "A la carta" configuration of the imported ticket types.
		if ( ! $this->save_a_la_carta( $a_la_carta, $type_ids_by_index, $period_ids_by_index, $option_ids ) ) {
			return $this->a_la_carta_save_error();
		}

		// 9. Return refreshed response.
		$event_date = EventDates::get_by_id( $event_date_id );

		return new WP_REST_Response( $this->build_response( $event_date_id, $event_date ), 200 );
	}

	/**
	 * Sync ticket types: delete removed, update existing, insert new
	 *
	 * @param int   $event_date_id Event date ID.
	 * @param array $incoming      Incoming ticket types from request.
	 * @return int[] Array mapping incoming index to ticket type ID.
	 */
	private function sync_ticket_types( $event_date_id, $incoming ) {
		$existing     = TicketType::get_all_by_event_date_id( $event_date_id );
		$existing_ids = array_map( fn( $t ) => $t->id, $existing );
		$incoming_ids = array();

		foreach ( $incoming as $index => $item ) {
			if ( ! empty( $item['id'] ) ) {
				$incoming_ids[] = (int) $item['id'];
			}
		}

		// Delete removed.
		foreach ( $existing_ids as $eid ) {
			if ( ! in_array( $eid, $incoming_ids, true ) ) {
				$has_sales = TicketCapacity::count_ticket_type( $eid ) > 0;
				if ( $has_sales ) {
					continue;
				}
				TicketPrice::delete_by_ticket_type_id( $eid );
				TicketTypeActivity::delete_by_ticket_type_id( $eid );
				TicketTypeGroupRestriction::delete_by_ticket_type_id( $eid );
				TicketType::delete( $eid );
			}
		}

		// Update existing / insert new.
		$id_map = array();
		foreach ( $incoming as $index => $item ) {
			$name               = sanitize_text_field( $item['name'] ?? '' );
			$capacity           = isset( $item['capacity'] ) && '' !== $item['capacity'] && null !== $item['capacity']
				? absint( $item['capacity'] )
				: null;
			$minimum_activities = isset( $item['minimum_activities'] ) ? absint( $item['minimum_activities'] ) : 0;
			$disable_at         = isset( $item['disable_at'] ) && '' !== $item['disable_at'] && null !== $item['disable_at']
				? sanitize_text_field( $item['disable_at'] )
				: null;
			$recurrence_scope   = in_array( $item['recurrence_scope'] ?? '', TicketType::RECURRENCE_SCOPES, true )
				? $item['recurrence_scope']
				: 'single_instance';
			$minimum_instances  = isset( $item['minimum_instances'] ) ? absint( $item['minimum_instances'] ) : 0;
			$activities_enabled = ( ! array_key_exists( 'activities_enabled', $item ) || ! empty( $item['activities_enabled'] ) ) && 'multiple_instances' !== $recurrence_scope;
			$maximum_activities = array_key_exists( 'maximum_activities', $item ) && null !== $item['maximum_activities'] && '' !== $item['maximum_activities']
				? absint( $item['maximum_activities'] )
				: null;
			$sort_order         = $index;
			$group_ids          = isset( $item['group_ids'] ) && is_array( $item['group_ids'] )
				? array_values( array_unique( array_filter( array_map( 'absint', $item['group_ids'] ) ) ) )
				: array();

			if ( ! empty( $item['id'] ) && in_array( (int) $item['id'], $existing_ids, true ) ) {
				$id_map[ $index ] = (int) $item['id'];
				$has_sales        = TicketCapacity::count_ticket_type( (int) $item['id'] ) > 0;
				$update           = array(
					'name'               => $name,
					'capacity'           => $capacity,
					'minimum_activities' => $minimum_activities,
					'activities_enabled' => $activities_enabled,
					'maximum_activities' => $maximum_activities,
					'minimum_instances'  => $minimum_instances,
					'disable_at'         => $disable_at,
					'disabled'           => ! empty( $item['disabled'] ),
					'sort_order'         => $sort_order,
				);
				if ( ! $has_sales ) {
					$update['recurrence_scope'] = $recurrence_scope;
				}
				if ( array_key_exists( 'kind', $item ) ) {
					$update['kind'] = $this->incoming_kind( $item );
				}
				TicketType::update( (int) $item['id'], $update );
				TicketTypeGroupRestriction::sync_for_ticket_type( (int) $item['id'], $group_ids );
			} else {
				$new_id           = TicketType::create( $event_date_id, $name, $capacity, $sort_order, $minimum_activities, $disable_at, $recurrence_scope, ! empty( $item['disabled'] ), $minimum_instances, $activities_enabled, $maximum_activities, $this->incoming_kind( $item ) );
				$id_map[ $index ] = (int) $new_id;
				if ( $new_id ) {
					TicketTypeGroupRestriction::sync_for_ticket_type( (int) $new_id, $group_ids );
				}
			}
		}
		return $id_map;
	}

	/**
	 * The kind an incoming ticket type asks for.
	 *
	 * @param array $item Incoming ticket type.
	 * @return string One of TicketType::KINDS.
	 */
	private function incoming_kind( $item ) {
		return in_array( $item['kind'] ?? '', TicketType::KINDS, true ) ? $item['kind'] : TicketType::KIND_STANDARD;
	}

	/**
	 * Find the position of an incoming record a reference points at.
	 *
	 * A reference names a record by its position in the saved list (`<name>_index`)
	 * or by its stored ID (`<name>_id`).
	 *
	 * @param array  $row  Reference row.
	 * @param string $name 'ticket_type', 'ticket_option' or 'sale_period'.
	 * @param array  $list Incoming list the reference points into.
	 * @return int|null Position in the list, or null when it does not exist.
	 */
	private function resolve_reference( $row, $name, $list ) {
		$index_key = 'ticket_option' === $name ? 'option_index' : $name . '_index';
		if ( isset( $row[ $index_key ] ) && is_numeric( $row[ $index_key ] ) ) {
			return isset( $list[ (int) $row[ $index_key ] ] ) ? (int) $row[ $index_key ] : null;
		}
		$id = isset( $row[ $name . '_id' ] ) ? (int) $row[ $name . '_id' ] : 0;
		if ( $id ) {
			foreach ( $list as $position => $item ) {
				if ( (int) ( $item['id'] ?? 0 ) === $id ) {
					return (int) $position;
				}
			}
		}

		return null;
	}

	/**
	 * Parse a money value: a non-negative finite number.
	 *
	 * @param mixed $value Raw value.
	 * @return float|null Amount, or null when invalid.
	 */
	private function parse_money( $value ) {
		if ( ! is_numeric( $value ) || ! is_finite( (float) $value ) || (float) $value < 0 || (float) $value > 99999999.99 ) {
			return null;
		}

		return round( (float) $value, 2 );
	}

	/**
	 * Validate the "A la carta" configuration of a save or import, before
	 * anything is stored, and resolve it to positions in the incoming lists.
	 *
	 * Ticket types, activities and sale periods are named by position
	 * (`ticket_type_index`, `option_index`, `sale_period_index`) or by stored
	 * ID, and only ones present in the same payload count: an ID from another
	 * event is rejected. A blank activity price leaves the activity
	 * unavailable in that period; zero is free.
	 *
	 * @param array $body            Request body.
	 * @param bool  $check_existing  Compare against stored ticket types (a save), not a replace (an import).
	 * @return array{kinds: array<int, string>, offered: array<int, int[]>, prices: array<int, array{0: int, 1: int, 2: int, 3: float}>}|WP_Error
	 */
	private function normalize_a_la_carta( $body, $check_existing ) {
		$error = static function ( $message ) {
			return new WP_Error( 'rest_invalid_a_la_carta', $message, array( 'status' => 400 ) );
		};

		$types   = is_array( $body['ticket_types'] ?? null ) ? $body['ticket_types'] : array();
		$options = is_array( $body['options'] ?? null ) ? $body['options'] : array();
		$periods = is_array( $body['sale_periods'] ?? null ) ? $body['sale_periods'] : array();

		$stored = array();
		if ( $check_existing ) {
			foreach ( $types as $item ) {
				$type = ! empty( $item['id'] ) ? TicketType::get_by_id( (int) $item['id'] ) : null;
				if ( $type ) {
					$stored[ $type->id ] = $type;
				}
			}
		}

		$kinds = array();
		foreach ( $types as $index => $item ) {
			$raw_kind = $item['kind'] ?? null;
			if ( null !== $raw_kind && ! in_array( $raw_kind, TicketType::KINDS, true ) ) {
				return $error( __( 'Unknown ticket kind.', 'fair-events' ) );
			}
			$current = $stored[ (int) ( $item['id'] ?? 0 ) ] ?? null;
			$kind    = $raw_kind ?? ( $current ? $current->kind : TicketType::KIND_STANDARD );
			if ( $current && $current->kind !== $kind && TicketCapacity::count_ticket_type( $current->id ) > 0 ) {
				return $error( __( 'The kind of a ticket that already has sales cannot be changed.', 'fair-events' ) );
			}
			$kinds[ $index ] = $kind;
			if ( TicketType::KIND_A_LA_CARTA !== $kind ) {
				continue;
			}
			if ( 'single_instance' !== ( $item['recurrence_scope'] ?? 'single_instance' ) ) {
				return $error( __( 'An A la carta ticket is for one occurrence only.', 'fair-events' ) );
			}
			if ( array_key_exists( 'activities_enabled', $item ) && empty( $item['activities_enabled'] ) ) {
				return $error( __( 'An A la carta ticket needs activities.', 'fair-events' ) );
			}
		}

		// Base prices of an A la carta ticket: a blank price is a free base.
		foreach ( (array) ( $body['prices'] ?? array() ) as $price_data ) {
			$type_index = isset( $price_data['ticket_type_index'] ) ? (int) $price_data['ticket_type_index'] : -1;
			if ( TicketType::KIND_A_LA_CARTA !== ( $kinds[ $type_index ] ?? '' ) ) {
				continue;
			}
			$raw = $price_data['price'] ?? null;
			if ( null !== $raw && '' !== $raw && null === $this->parse_money( $raw ) ) {
				return $error( __( 'Prices must be zero or more.', 'fair-events' ) );
			}
		}

		$offered = array();
		foreach ( (array) ( $body['ticket_type_activities'] ?? array() ) as $row ) {
			$type_index   = is_array( $row ) ? $this->resolve_reference( $row, 'ticket_type', $types ) : null;
			$option_index = is_array( $row ) ? $this->resolve_reference( $row, 'ticket_option', $options ) : null;
			if ( null === $type_index || null === $option_index || '' === sanitize_text_field( $options[ $option_index ]['name'] ?? '' ) ) {
				return $error( __( 'An offered activity does not exist on this event.', 'fair-events' ) );
			}
			if ( TicketType::KIND_A_LA_CARTA !== $kinds[ $type_index ] ) {
				return $error( __( 'Only an A la carta ticket offers activities with their own prices.', 'fair-events' ) );
			}
			$offered[ $type_index ][ $option_index ] = $option_index;
		}

		$prices = array();
		foreach ( (array) ( $body['activity_prices'] ?? array() ) as $row ) {
			$type_index   = is_array( $row ) ? $this->resolve_reference( $row, 'ticket_type', $types ) : null;
			$option_index = is_array( $row ) ? $this->resolve_reference( $row, 'ticket_option', $options ) : null;
			$period_index = is_array( $row ) ? $this->resolve_reference( $row, 'sale_period', $periods ) : null;
			if ( null === $type_index || null === $option_index || null === $period_index ) {
				return $error( __( 'An activity price refers to a ticket, activity or sale period that does not exist on this event.', 'fair-events' ) );
			}
			if ( ! isset( $offered[ $type_index ][ $option_index ] ) ) {
				return $error( __( 'An activity price needs the activity to be offered by that ticket.', 'fair-events' ) );
			}
			$raw = $row['price'] ?? null;
			if ( null === $raw || '' === $raw ) {
				continue; // Blank: unavailable in that period.
			}
			$price = $this->parse_money( $raw );
			if ( null === $price ) {
				return $error( __( 'Prices must be zero or more.', 'fair-events' ) );
			}
			$prices[ $type_index . ':' . $option_index . ':' . $period_index ] = array( $type_index, $option_index, $period_index, $price );
		}

		foreach ( $types as $index => $item ) {
			if ( TicketType::KIND_A_LA_CARTA !== $kinds[ $index ] ) {
				continue;
			}
			$minimum = (int) ( $item['minimum_activities'] ?? 0 );
			if ( $minimum > count( $offered[ $index ] ?? array() ) ) {
				return $error( __( 'Minimum selections cannot exceed the number of activities the ticket offers.', 'fair-events' ) );
			}
		}

		return array(
			'kinds'   => $kinds,
			'offered' => array_map( 'array_values', $offered ),
			'prices'  => array_values( $prices ),
		);
	}

	/**
	 * Store the validated "A la carta" configuration.
	 *
	 * Replaces the configuration of every ticket type the save kept, so
	 * activities and prices removed in the editor are removed here too. A
	 * ticket that is no longer A la carta keeps no activity rows.
	 *
	 * @param array $config       Result of normalize_a_la_carta().
	 * @param array $type_ids     Ticket type IDs by incoming position.
	 * @param array $period_ids   Sale period IDs by incoming position.
	 * @param array $option_ids   Ticket option IDs by incoming position.
	 * @return bool False when a row could not be written.
	 */
	private function save_a_la_carta( $config, $type_ids, $period_ids, $option_ids ) {
		$offered = array();
		foreach ( $config['offered'] as $type_index => $option_indexes ) {
			foreach ( $option_indexes as $option_index ) {
				if ( isset( $type_ids[ $type_index ], $option_ids[ $option_index ] ) ) {
					$offered[ $type_ids[ $type_index ] ][] = $option_ids[ $option_index ];
				}
			}
		}

		$prices = array();
		foreach ( $config['prices'] as $row ) {
			if ( isset( $type_ids[ $row[0] ], $option_ids[ $row[1] ], $period_ids[ $row[2] ] ) ) {
				$prices[] = array(
					'ticket_type_id'   => $type_ids[ $row[0] ],
					'ticket_option_id' => $option_ids[ $row[1] ],
					'sale_period_id'   => $period_ids[ $row[2] ],
					'price'            => $row[3],
				);
			}
		}

		return TicketTypeActivity::replace_for_ticket_types( array_values( array_filter( $type_ids ) ), $offered, $prices );
	}

	/**
	 * Error for an A la carta configuration that could not be stored.
	 *
	 * @return WP_Error
	 */
	private function a_la_carta_save_error() {
		return new WP_Error(
			'rest_a_la_carta_save_failed',
			__( 'The A la carta configuration could not be saved.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Validate per-ticket activity selection rules before mutating storage.
	 *
	 * @param array $ticket_types Incoming ticket types.
	 * @param array $options      Incoming configured activities.
	 * @return true|WP_Error True when valid, otherwise a REST error.
	 */
	private function validate_activity_rules( $ticket_types, $options ) {
		$option_count = is_array( $options ) ? count( array_filter( $options, fn( $option ) => ! empty( $option['name'] ) ) ) : 0;
		foreach ( (array) $ticket_types as $item ) {
			if ( ( array_key_exists( 'activities_enabled', $item ) && empty( $item['activities_enabled'] ) ) || 'multiple_instances' === ( $item['recurrence_scope'] ?? '' ) ) {
				continue;
			}
			$minimum     = $this->parse_non_negative_integer( $item['minimum_activities'] ?? 0 );
			$has_maximum = array_key_exists( 'maximum_activities', $item ) && null !== $item['maximum_activities'] && '' !== $item['maximum_activities'];
			$maximum     = $has_maximum
				? $this->parse_non_negative_integer( $item['maximum_activities'] )
				: null;
			if ( null === $minimum || ( $has_maximum && null === $maximum ) ) {
				return new WP_Error( 'rest_invalid_activity_rules', __( 'Minimum and maximum selections must be whole numbers of zero or more.', 'fair-events' ), array( 'status' => 400 ) );
			}
			if ( null !== $maximum && $maximum < $minimum ) {
				return new WP_Error( 'rest_invalid_activity_rules', __( 'Maximum selections cannot be lower than minimum selections.', 'fair-events' ), array( 'status' => 400 ) );
			}
			if ( $minimum > $option_count ) {
				return new WP_Error( 'rest_invalid_activity_rules', __( 'Minimum selections cannot exceed the number of configured extensions.', 'fair-events' ), array( 'status' => 400 ) );
			}
		}
		return true;
	}

	/**
	 * Parse a non-negative whole number.
	 *
	 * @param mixed $value Raw value.
	 * @return int|null Parsed integer, or null when invalid.
	 */
	private function parse_non_negative_integer( $value ) {
		return is_numeric( $value ) && (float) (int) $value === (float) $value && 0 <= (int) $value ? (int) $value : null;
	}

	/**
	 * Validate an incoming sale-period sequence before either the normal
	 * update or import workflow mutates any storage (issue #1582).
	 *
	 * The admin editor always chains a period's start to the previous
	 * period's end, so a well-formed sequence never triggers these checks —
	 * they exist to reject a malformed import or a direct REST client
	 * payload the editor itself would never produce:
	 *
	 * - Only the first period may leave its start unset.
	 * - Only the last period may leave its end unset.
	 * - Adjacent periods must share the same explicit boundary (no gap or
	 *   overlap).
	 * - Every period with both boundaries set must end after it starts.
	 *
	 * @param array $incoming_periods Incoming sale periods from the request, in order.
	 * @return true|WP_Error True when valid, otherwise a 400 REST error.
	 */
	private function validate_sale_periods( $incoming_periods ) {
		$incoming_periods = is_array( $incoming_periods ) ? array_values( $incoming_periods ) : array();
		$count            = count( $incoming_periods );
		$previous_end     = null;

		foreach ( $incoming_periods as $index => $item ) {
			$is_first   = 0 === $index;
			$is_last    = $index === $count - 1;
			$sale_start = ! empty( $item['sale_start'] ) ? $item['sale_start'] : null;
			$sale_end   = ! empty( $item['sale_end'] ) ? $item['sale_end'] : null;

			if ( ! $is_first && null === $sale_start ) {
				return new WP_Error(
					'rest_invalid_sale_period',
					__( 'Only the first sale period may leave its start date open.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			if ( ! $is_last && null === $sale_end ) {
				return new WP_Error(
					'rest_invalid_sale_period',
					__( 'Only the last sale period may leave its end date open.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			if ( null !== $previous_end && null !== $sale_start && $previous_end !== $sale_start ) {
				return new WP_Error(
					'rest_invalid_sale_period',
					__( 'Sale periods must connect without a gap or overlap.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			if ( null !== $sale_start && null !== $sale_end && $sale_start >= $sale_end ) {
				return new WP_Error(
					'rest_invalid_sale_period',
					__( 'Each sale period must end after it starts.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			$previous_end = $sale_end;
		}

		return true;
	}

	/**
	 * Sync sale periods: delete removed, update existing, insert new
	 *
	 * @param int   $event_date_id Event date ID.
	 * @param array $incoming      Incoming sale periods from request.
	 * @return int[] Array mapping incoming index to sale period ID.
	 */
	private function sync_sale_periods( $event_date_id, $incoming ) {
		$existing     = TicketSalePeriod::get_all_by_event_date_id( $event_date_id );
		$existing_ids = array_map( fn( $p ) => $p->id, $existing );
		$incoming_ids = array();

		foreach ( $incoming as $item ) {
			if ( ! empty( $item['id'] ) ) {
				$incoming_ids[] = (int) $item['id'];
			}
		}

		// Delete removed.
		foreach ( $existing_ids as $eid ) {
			if ( ! in_array( $eid, $incoming_ids, true ) ) {
				TicketPrice::delete_by_sale_period_id( $eid );
				TicketTypeActivity::delete_by_sale_period_id( $eid );
				\FairEvents\Models\TicketOptionPrice::delete_by_sale_period_id( $eid );
				TicketSalePeriod::delete( $eid );
			}
		}

		// Update existing / insert new.
		$id_map = array();
		foreach ( $incoming as $index => $item ) {
			$name       = isset( $item['name'] ) ? sanitize_text_field( $item['name'] ) : null;
			$sale_start = ! empty( $item['sale_start'] ) ? sanitize_text_field( $item['sale_start'] ) : null;
			$sale_end   = ! empty( $item['sale_end'] ) ? sanitize_text_field( $item['sale_end'] ) : null;
			$sort_order = $index;

			if ( ! empty( $item['id'] ) && in_array( (int) $item['id'], $existing_ids, true ) ) {
				$id_map[ $index ] = (int) $item['id'];
				TicketSalePeriod::update(
					(int) $item['id'],
					array(
						'name'       => $name,
						'sale_start' => $sale_start,
						'sale_end'   => $sale_end,
						'sort_order' => $sort_order,
					)
				);
			} else {
				$new_id           = TicketSalePeriod::create( $event_date_id, $name, $sale_start, $sale_end, $sort_order );
				$id_map[ $index ] = (int) $new_id;
			}
		}
		return $id_map;
	}

	/**
	 * Normalize incoming settings payload into the string-typed values
	 * EventDateSetting expects.
	 *
	 * @param array $raw Raw settings array from request body.
	 * @return array Normalized settings.
	 */
	private function normalize_settings( $raw ) {
		$out = array();
		foreach ( $raw as $key => $value ) {
			$key = sanitize_key( $key );
			if ( in_array( $key, EventDateSetting::NUMERIC_KEYS, true ) ) {
				$out[ $key ] = (string) max( 0, (int) $value );
			} else {
				$out[ $key ] = $value ? '1' : '0';
			}
		}
		return $out;
	}

	/**
	 * Build the full response for ticket config
	 *
	 * @param int        $event_date_id Event date ID.
	 * @param EventDates $event_date    Event date object.
	 * @return array Response data.
	 */
	private function build_response( $event_date_id, $event_date ) {
		$ticket_types = TicketType::get_all_by_event_date_id( $event_date_id );
		$sale_periods = TicketSalePeriod::get_all_by_event_date_id( $event_date_id );
		$prices       = TicketPrice::get_all_by_event_date_id( $event_date_id );
		$raw_settings = EventDateSetting::get_all_for_event_date( $event_date_id );

		$options = \FairEvents\Models\TicketOption::get_all_by_event_date_id( $event_date_id );

		$restrictions = TicketTypeGroupRestriction::get_all_by_event_date_id( $event_date_id );

		$option_prices = \FairEvents\Models\TicketOptionPrice::get_all_by_event_date_id( $event_date_id );

		$option_prices_by_option = array();
		foreach ( $option_prices as $op ) {
			$option_prices_by_option[ $op->ticket_option_id ][] = array(
				'sale_period_id' => $op->sale_period_id,
				'price'          => $op->price,
			);
		}

		$ticket_type_activities = array();
		foreach ( TicketTypeActivity::get_offered_by_event_date_id( $event_date_id ) as $type_id => $offered_ids ) {
			foreach ( $offered_ids as $offered_id ) {
				$ticket_type_activities[] = array(
					'ticket_type_id'   => $type_id,
					'ticket_option_id' => $offered_id,
				);
			}
		}

		$settings = array();
		foreach ( $raw_settings as $key => $value ) {
			if ( in_array( $key, EventDateSetting::NUMERIC_KEYS, true ) ) {
				$settings[ $key ] = (int) $value;
			} else {
				$settings[ $key ] = '1' === $value;
			}
		}

		// The site-local day the event (or its series) was created anchors
		// the inferred start of an empty first sale period (issue #1841).
		$created_timestamp = EventDates::get_creation_timestamp( $event_date_id );

		return array(
			'capacity'               => $event_date->capacity,
			'end_date'               => $event_date->end_date,
			'created_date'           => $created_timestamp ? wp_date( 'Y-m-d', $created_timestamp ) : null,
			'ticket_types'           => array_map(
				function ( $t ) use ( $restrictions ) {
					$data              = $t->to_array();
					$data['group_ids'] = $restrictions[ $t->id ] ?? array();
					$data['has_sales'] = TicketCapacity::count_ticket_type( (int) $t->id ) > 0;
					return $data;
				},
				$ticket_types
			),
			'sale_periods'           => array_map( fn( $p ) => $p->to_array(), $sale_periods ),
			'prices'                 => array_map( fn( $pr ) => $pr->to_array(), $prices ),
			'settings'               => $settings,
			'ticket_type_activities' => $ticket_type_activities,
			'activity_prices'        => TicketTypeActivity::get_prices_by_event_date_id( $event_date_id ),
			'options'                => array_map(
				function ( $o ) use ( $option_prices_by_option ) {
					\FairEvents\Services\ActivityOptionTranslation::register( $o );
					$data = $o->to_array();
					unset( $data['discounted_price'] );
					$data['period_prices'] = $option_prices_by_option[ $o->id ] ?? array();
					return $data;
				},
				$options
			),
		);
	}
}
