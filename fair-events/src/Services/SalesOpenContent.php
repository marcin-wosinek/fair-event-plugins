<?php
/**
 * Visibility gate for the Sales Open Content block
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Helpers\OccurrenceDateParam;
use FairEvents\Models\EventDates;

defined( 'WPINC' ) || die;

/**
 * Decides whether a fair-events/sales-open-content block shows its nested
 * content, and short-circuits its rendering when it does not.
 *
 * The block follows the event's sale schedule only: it is visible while
 * TicketAvailability::resolve_active_sale_period() finds an active period,
 * the same rule Event Signup uses. Capacity, ticket prices and payment
 * availability play no part. The schedule is evaluated each time WordPress
 * renders the page, so a full-page cache can serve an earlier state until
 * it expires or is purged.
 */
class SalesOpenContent {

	/**
	 * Block name.
	 */
	const BLOCK_NAME = 'fair-events/sales-open-content';

	/**
	 * Hide the block before WordPress renders its nested blocks.
	 *
	 * Hooked to `pre_render_block`. Returning a string short-circuits the
	 * whole block, so a hidden block outputs neither its children (whose
	 * render callbacks never run) nor an empty wrapper. Returning the
	 * incoming value lets WordPress render the block normally.
	 *
	 * @param string|null $pre_render   Short-circuit value from earlier filters.
	 * @param array       $parsed_block Parsed block being rendered.
	 * @return string|null Empty string when hidden, otherwise $pre_render.
	 */
	public static function filter_pre_render_block( $pre_render, $parsed_block ) {
		if ( null !== $pre_render || self::BLOCK_NAME !== ( $parsed_block['blockName'] ?? null ) ) {
			return $pre_render;
		}

		$attributes = is_array( $parsed_block['attrs'] ?? null ) ? $parsed_block['attrs'] : array();

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only display parameter.
		$raw_event_date_param = isset( $_GET['event_date'] ) ? sanitize_text_field( wp_unslash( $_GET['event_date'] ) ) : '';

		return self::is_visible( $attributes, (int) get_the_ID(), $raw_event_date_param ) ? $pre_render : '';
	}

	/**
	 * Whether the block's nested content is visible right now.
	 *
	 * @param array  $attributes           Block attributes.
	 * @param int    $post_id              Post the block is rendered on.
	 * @param string $raw_event_date_param Sanitized `event_date` query value, or ''.
	 * @return bool True during an active sale period of the resolved event.
	 */
	public static function is_visible( array $attributes, $post_id, $raw_event_date_param = '' ) {
		$schedule_event_date_id = self::resolve_schedule_event_date_id( $attributes, $post_id, $raw_event_date_param );

		if ( ! $schedule_event_date_id ) {
			return false;
		}

		return null !== TicketAvailability::resolve_active_sale_period( $schedule_event_date_id );
	}

	/**
	 * Resolve the event date whose sale schedule controls the block.
	 *
	 * An explicit `eventDateId` takes precedence. Otherwise the block uses the
	 * current post's event date; on a recurring event's page, a date-style
	 * `event_date` query value selects a date within that series, as in
	 * Event Signup. The legacy numeric `event_date` value is left to Event
	 * Signup. A generated occurrence uses its series master's schedule.
	 *
	 * @param array  $attributes           Block attributes.
	 * @param int    $post_id              Post the block is rendered on.
	 * @param string $raw_event_date_param Sanitized `event_date` query value, or ''.
	 * @return int Event date ID holding the schedule, or 0 when unresolved.
	 */
	public static function resolve_schedule_event_date_id( array $attributes, $post_id, $raw_event_date_param = '' ) {
		$event_date = self::resolve_event_date( $attributes, $post_id, $raw_event_date_param );

		if ( ! $event_date ) {
			return 0;
		}

		if ( 'generated' === ( $event_date->occurrence_type ?? null ) ) {
			$master_id = (int) ( $event_date->master_id ?? 0 );
			if ( ! $master_id || ! EventDates::get_by_id( $master_id ) ) {
				return 0;
			}
			return $master_id;
		}

		return (int) $event_date->id;
	}

	/**
	 * Resolve the event date the block refers to.
	 *
	 * @param array  $attributes           Block attributes.
	 * @param int    $post_id              Post the block is rendered on.
	 * @param string $raw_event_date_param Sanitized `event_date` query value, or ''.
	 * @return EventDates|null The event date, or null when unresolved.
	 */
	private static function resolve_event_date( array $attributes, $post_id, $raw_event_date_param ) {
		$explicit_id = absint( $attributes['eventDateId'] ?? 0 );
		if ( $explicit_id ) {
			return EventDates::get_by_id( $explicit_id );
		}

		if ( ! $post_id ) {
			return null;
		}

		$post_event_date = EventDates::get_by_event_id( $post_id );
		if ( ! $post_event_date ) {
			return null;
		}

		if ( '' !== $raw_event_date_param && ! OccurrenceDateParam::is_legacy_id( $raw_event_date_param ) ) {
			$date = OccurrenceDateParam::parse( $raw_event_date_param );
			if ( null !== $date ) {
				// As in Event Signup, an unmatched date falls back to the
				// post's own event date.
				$matched = EventDates::get_by_master_id_and_date( (int) $post_event_date->id, $date );
				if ( $matched ) {
					return $matched;
				}
			}
		}

		return $post_event_date;
	}
}
