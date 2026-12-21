<?php
/**
 * Event copy source resolution and creation.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use FairEvents\Helpers\EventTiming;
use FairEvents\Models\DeletedSeriesDate;
use FairEvents\Models\EventDates;
use FairEvents\Settings\Settings;

/**
 * Copies the reusable representation and configuration of an event.
 */
class EventCopyService {

	/**
	 * Resolve an event-date row to an authorized canonical source.
	 *
	 * @param int  $event_date_id Event-date row ID.
	 * @param bool $check_permissions Whether to enforce current-user capabilities.
	 * @return array|\WP_Error Source data or an error.
	 */
	public static function resolve_source( $event_date_id, $check_permissions = true ) {
		$source = EventDates::get_by_id( absint( $event_date_id ) );
		if ( ! $source ) {
			return new \WP_Error( 'event_copy_not_found', __( 'The event to copy could not be found.', 'fair-events' ) );
		}

		if ( 'generated' === $source->occurrence_type ) {
			$source = $source->master_id ? EventDates::get_by_id( (int) $source->master_id ) : null;
		}

		if ( ! $source || ! in_array( $source->occurrence_type, array( 'single', 'master' ), true ) || ! $source->start_date ) {
			return new \WP_Error( 'event_copy_unsupported', __( 'This event has a source state that cannot be copied.', 'fair-events' ) );
		}

		if ( $source->event_id ) {
			$post = get_post( (int) $source->event_id );
			if ( ! $post ) {
				return new \WP_Error( 'event_copy_post_missing', __( 'The post linked to this event could not be found.', 'fair-events' ) );
			}

			$post_type = get_post_type_object( $post->post_type );
			if ( ! $post_type || ! in_array( $post->post_type, Settings::get_enabled_post_types(), true ) ) {
				return new \WP_Error( 'event_copy_type_disabled', __( 'The post type linked to this event is not enabled for Fair Events.', 'fair-events' ) );
			}

			$canonical = EventDates::get_by_event_id( $post->ID );
			if ( ! $canonical || (int) $canonical->id !== (int) $source->id ) {
				return new \WP_Error( 'event_copy_inconsistent', __( 'The event and its primary post are not linked consistently.', 'fair-events' ) );
			}

			$create_capability = isset( $post_type->cap->create_posts ) ? $post_type->cap->create_posts : $post_type->cap->edit_posts;
			if ( $check_permissions && ( ! current_user_can( 'edit_post', $post->ID ) || ! current_user_can( $create_capability ) ) ) {
				return new \WP_Error( 'event_copy_forbidden', __( 'You do not have permission to edit the source and create its copy.', 'fair-events' ) );
			}

			return array(
				'master'         => $source,
				'post'           => $post,
				'post_type'      => $post_type,
				'representation' => 'post',
			);
		}

		if ( 'post' === $source->link_type || ! empty( EventDates::get_linked_post_ids( $source->id ) ) ) {
			return new \WP_Error( 'event_copy_inconsistent', __( 'This calendar event has an inconsistent post link and cannot be copied.', 'fair-events' ) );
		}

		if ( $check_permissions && ! current_user_can( 'edit_posts' ) ) {
			return new \WP_Error( 'event_copy_forbidden', __( 'You do not have permission to copy calendar events.', 'fair-events' ) );
		}

		return array(
			'master'         => $source,
			'post'           => null,
			'post_type'      => null,
			'representation' => 'calendar',
		);
	}

	/**
	 * Build an authorized URL for the copy screen.
	 *
	 * @param int $event_date_id Event-date row ID.
	 * @return string|null Copy URL, or null when unavailable.
	 */
	public static function get_copy_url( $event_date_id ) {
		$source = self::resolve_source( $event_date_id );
		if ( is_wp_error( $source ) ) {
			return null;
		}

		$master_id = (int) $source['master']->id;
		return add_query_arg(
			array(
				'page'          => 'fair-events-copy',
				'event_date_id' => $master_id,
				'_wpnonce'      => wp_create_nonce( 'copy_fair_event_' . $master_id ),
			),
			admin_url( 'admin.php' )
		);
	}

	/**
	 * Copy an event and its reusable configuration.
	 *
	 * @param array  $source     Resolved source from resolve_source().
	 * @param string $new_title  Destination title.
	 * @param array  $new_timing Destination canonical timing (see EventTiming); a
	 *                           time the source lacks stays missing.
	 * @return array|\WP_Error Destination identifiers or an error.
	 * @throws \RuntimeException Internally when a required copy operation fails.
	 */
	public function copy( $source, $new_title, array $new_timing ) {
		$master            = $source['master'];
		$new_post_id       = 0;
		$new_event_date_id = 0;
		$new_timing        = array_merge( EventTiming::undated(), $new_timing );

		try {
			if ( 'post' === $source['representation'] ) {
				$new_post_id = $this->copy_post( $source['post'], $new_title );
				if ( ! $new_post_id ) {
					throw new \RuntimeException( 'post' );
				}
				$this->assert_checkpoint( 'post_insertion' );
				$new_event_date_id = EventDates::save_or_update_master(
					$new_post_id,
					$new_timing,
					null,
					null,
					'none' === $master->recurrence_mode ? 'single' : 'master',
					'rule' === $master->recurrence_mode ? $master->rrule : null,
					$master->recurrence_mode
				);
			} else {
				$new_event_date_id = EventDates::create_standalone(
					array_merge(
						$new_timing,
						array(
							'occurrence_type' => 'none' === $master->recurrence_mode ? 'single' : 'master',
							'rrule'           => 'rule' === $master->recurrence_mode ? $master->rrule : null,
							'title'           => $new_title,
							'external_url'    => $master->external_url,
							'link_type'       => $master->link_type,
							'attendance_mode' => $master->attendance_mode,
							'joining_link'    => $master->joining_link,
						)
					)
				);
			}

			if ( ! $new_event_date_id ) {
				throw new \RuntimeException( 'event-date' );
			}

			if ( ! EventDates::update_by_id(
				$new_event_date_id,
				array(
					'title'             => $new_title,
					'venue_id'          => $master->venue_id,
					'address'           => $master->address,
					'external_url'      => $master->external_url,
					'link_type'         => $master->link_type,
					'attendance_mode'   => $master->attendance_mode,
					'joining_link'      => $master->joining_link,
					'capacity'          => $master->capacity,
					'recurrence_mode'   => $master->recurrence_mode,
					'recurrence_anchor' => $new_timing['start_date'],
				)
			) ) {
				throw new \RuntimeException( 'event-fields' );
			}

			// The raw assignment, whether or not Fair Events Experimental is
			// active to interpret it, so it survives turning organizers off
			// and on again (#2305).
			$organizer_id = EventDates::get_organizer_id( $master->id );
			if ( null !== $organizer_id && ! EventDates::save_organizer_id( $new_event_date_id, $organizer_id ) ) {
				throw new \RuntimeException( 'event-organizer' );
			}

			if ( $new_post_id && ! EventDates::add_linked_post( $new_event_date_id, $new_post_id ) ) {
				throw new \RuntimeException( 'post-link' );
			}
			if ( 'calendar' === $source['representation'] && ! EventDates::set_category_ids( $new_event_date_id, EventDates::get_category_ids( $master->id ) ) ) {
				throw new \RuntimeException( 'event-categories' );
			}
			$this->assert_checkpoint( 'event_date_creation' );

			$this->copy_recurrence( $master, $new_event_date_id, $new_post_id, $new_timing );
			$this->assert_checkpoint( 'recurrence_generation' );

			$date_shift  = self::get_date_shift( $master->get_timing(), $new_timing );
			$copier      = new EventTicketConfigurationCopier();
			$copy_result = $copier->copy( $master->id, $new_event_date_id, $date_shift );
			if ( false === $copy_result ) {
				throw new \RuntimeException( 'configuration' );
			}
			if ( $new_post_id && ! $this->remap_ticket_type_conditions( $new_post_id, $copy_result['ticket_type_id_map'] ) ) {
				throw new \RuntimeException( 'post-content' );
			}
			$this->assert_checkpoint( 'configuration_cloning' );

			/**
			 * Filters whether companion plugins copied the data they keep
			 * for the source event onto the copy.
			 *
			 * Runs before the copy is returned, whether or not the
			 * companion's feature is enabled. Anything but `true` fails the
			 * copy, which then removes the partial copy, firing
			 * `fair_events_event_date_deleted` for the new event date.
			 *
			 * @param bool|\WP_Error   $result               True so far.
			 * @param int              $source_owner_id      Source single event or series master.
			 * @param int              $destination_owner_id The copy's event date ID.
			 * @param array<int, int>  $schedule_item_id_map Old-to-new schedule item IDs (#2422).
			 */
			if ( true !== apply_filters( 'fair_events_event_copy_extensions', true, (int) $master->id, (int) $new_event_date_id, $copy_result['schedule_item_id_map'] ?? array() ) ) {
				throw new \RuntimeException( 'extensions' );
			}
			$this->assert_checkpoint( 'extension_copying' );

			return array(
				'event_date_id' => (int) $new_event_date_id,
				'post_id'       => (int) $new_post_id,
			);
		} catch ( \Throwable $error ) {
			$this->cleanup( $new_event_date_id, $new_post_id );
			return new \WP_Error( 'event_copy_failed', __( 'The event copy could not be completed, and any partial copy was removed. Please try again.', 'fair-events' ) );
		}
	}

	/**
	 * Remap ticket-type references stored in copied Conditional Sections.
	 *
	 * @param int             $post_id  Copied post ID.
	 * @param array<int, int> $type_map Old-to-new ticket type ID map.
	 * @return bool Whether the content was left consistent.
	 */
	private function remap_ticket_type_conditions( $post_id, $type_map ) {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return false;
		}

		$blocks  = parse_blocks( $post->post_content );
		$changed = $this->remap_ticket_type_ids_in_blocks( $blocks, $type_map );
		if ( ! $changed ) {
			return true;
		}

		$result = wp_update_post(
			array(
				'ID'           => $post_id,
				'post_content' => serialize_blocks( $blocks ),
			),
			true
		);

		return ! is_wp_error( $result ) && 0 !== $result;
	}

	/**
	 * Recursively remap ticket-type IDs in parsed blocks.
	 *
	 * @param array           $blocks   Parsed blocks, updated by reference.
	 * @param array<int, int> $type_map Old-to-new ticket type ID map.
	 * @return bool Whether any block attributes changed.
	 */
	private function remap_ticket_type_ids_in_blocks( &$blocks, $type_map ) {
		$changed = false;

		foreach ( $blocks as &$block ) {
			// Fair Form's conditional section, under its current name or the
			// fair-audience name it had before #1161.
			if ( in_array( $block['blockName'], array( 'fair-form/fair-form-conditional', 'fair-audience/fair-form-conditional' ), true ) && isset( $block['attrs']['conditionTicketTypeIds'] ) && is_array( $block['attrs']['conditionTicketTypeIds'] ) ) {
				$remapped = array();
				foreach ( $block['attrs']['conditionTicketTypeIds'] as $source_id ) {
					$source_id = (int) $source_id;
					if ( isset( $type_map[ $source_id ] ) ) {
						$remapped[] = $type_map[ $source_id ];
					}
				}

				if ( $remapped !== $block['attrs']['conditionTicketTypeIds'] ) {
					$block['attrs']['conditionTicketTypeIds'] = $remapped;
					$changed                                  = true;
				}
			}

			if ( ! empty( $block['innerBlocks'] ) && $this->remap_ticket_type_ids_in_blocks( $block['innerBlocks'], $type_map ) ) {
				$changed = true;
			}
		}
		unset( $block );

		return $changed;
	}

	/**
	 * Provide deterministic failure points for integration coverage.
	 *
	 * @param string $checkpoint Copy stage name.
	 * @return void
	 * @throws \RuntimeException When a test or extension requests failure.
	 */
	private function assert_checkpoint( $checkpoint ) {
		if ( apply_filters( 'fair_events_event_copy_fail_at', false, $checkpoint ) ) {
			throw new \RuntimeException( 'Event copy checkpoint failed.' );
		}
	}

	/**
	 * Copy a post-backed representation.
	 *
	 * @param \WP_Post $source    Source post.
	 * @param string   $new_title Destination title.
	 * @return int New post ID, or zero on failure.
	 */
	private function copy_post( $source, $new_title ) {
		$new_id = wp_insert_post(
			array(
				'post_title'   => $new_title,
				'post_content' => $source->post_content,
				'post_excerpt' => $source->post_excerpt,
				'post_type'    => $source->post_type,
				'post_status'  => 'draft',
				'post_author'  => get_current_user_id(),
			),
			true
		);
		if ( is_wp_error( $new_id ) ) {
			return 0;
		}

		$location = get_post_meta( $source->ID, 'event_location', true );
		if ( '' !== $location && false === update_post_meta( $new_id, 'event_location', $location ) ) {
			$this->cleanup( 0, $new_id );
			return 0;
		}

		if ( post_type_supports( $source->post_type, 'thumbnail' ) ) {
			$thumbnail_id = get_post_thumbnail_id( $source->ID );
			if ( $thumbnail_id && ! set_post_thumbnail( $new_id, $thumbnail_id ) ) {
				$this->cleanup( 0, $new_id );
				return 0;
			}
		}

		foreach ( get_object_taxonomies( $source->post_type ) as $taxonomy ) {
			$terms = wp_get_object_terms( $source->ID, $taxonomy, array( 'fields' => 'ids' ) );
			if ( is_wp_error( $terms ) ) {
				$this->cleanup( 0, $new_id );
				return 0;
			}
			if ( ! empty( $terms ) && is_wp_error( wp_set_object_terms( $new_id, $terms, $taxonomy ) ) ) {
				$this->cleanup( 0, $new_id );
				return 0;
			}
		}

		return (int) $new_id;
	}

	/**
	 * Site-local shift from a source timing to its copy.
	 *
	 * Includes the change of start time when both timings have one, so
	 * deadlines keep their distance to the start; otherwise only whole
	 * calendar days, so no missing time is ever invented.
	 *
	 * @param array $source_timing Source canonical timing.
	 * @param array $new_timing    Destination canonical timing.
	 * @return \DateInterval Shift.
	 */
	public static function get_date_shift( array $source_timing, array $new_timing ) {
		$both_timed = null !== ( $source_timing['start_time'] ?? null ) && null !== ( $new_timing['start_time'] ?? null );
		$source     = new \DateTimeImmutable( $source_timing['start_date'] . ' ' . ( $both_timed ? $source_timing['start_time'] : '00:00:00' ), wp_timezone() );
		$copied     = new \DateTimeImmutable( $new_timing['start_date'] . ' ' . ( $both_timed ? $new_timing['start_time'] : '00:00:00' ), wp_timezone() );

		return $source->diff( $copied );
	}

	/**
	 * Copy recurrence, shifted cancellation state and occurrence timing
	 * overrides.
	 *
	 * The copy's dates are its source's anchors moved by the same number of
	 * days as the series start. An occurrence's own times are copied as
	 * they are; its own dates move by that number of days too.
	 *
	 * @param EventDates $master         Source master.
	 * @param int        $destination_id Destination event-date ID.
	 * @param int        $post_id        Destination post ID, if any.
	 * @param array      $new_timing     Destination canonical timing.
	 * @return void
	 * @throws \RuntimeException When recurrence cannot be recreated.
	 */
	private function copy_recurrence( $master, $destination_id, $post_id, array $new_timing ) {
		if ( 'none' === $master->recurrence_mode ) {
			return;
		}

		$day_shift   = EventTiming::days_between( $master->start_date, $new_timing['start_date'] );
		$source_rows = EventDates::get_generated_by_master_id( $master->id, true );
		$shift       = static function ( $row ) use ( $day_shift ) {
			return EventTiming::add_days( $row->recurrence_anchor ?? $row->start_date, $day_shift );
		};

		if ( 'rule' === $master->recurrence_mode ) {
			// A date deleted from the source stays out of the copy too.
			$deleted = array();
			foreach ( DeletedSeriesDate::get_anchors( $master->id ) as $anchor ) {
				$deleted[] = EventTiming::add_days( $anchor, $day_shift );
				if ( ! DeletedSeriesDate::add( $destination_id, end( $deleted ) ) ) {
					throw new \RuntimeException( 'deleted-dates' );
				}
			}

			$scheduled = array_column( RecurrenceService::generate_occurrences( $new_timing, $master->rrule ), 'start_date' );
			$expected  = count( $scheduled ) - count( array_intersect( array_slice( $scheduled, 1 ), $deleted ) );
			$created   = $post_id
				? RecurrenceService::regenerate_event_occurrences( $post_id, $master->rrule )
				: RecurrenceService::regenerate_standalone_occurrences( $destination_id, $master->rrule );
		} elseif ( 'manual' === $master->recurrence_mode ) {
			$dates    = array_merge( array( $new_timing['start_date'] ), array_map( $shift, $source_rows ) );
			$expected = count( array_unique( $dates ) );
			$created  = RecurrenceService::set_manual_occurrences( $destination_id, $dates );
		} else {
			throw new \RuntimeException( 'recurrence-mode' );
		}

		if ( ! $expected || $created !== $expected ) {
			throw new \RuntimeException( 'recurrence' );
		}

		$by_anchor = EventDates::get_all_by_master_id( $destination_id );
		foreach ( $source_rows as $row ) {
			$destination = $by_anchor[ $shift( $row ) ] ?? null;
			if ( ! $destination || (int) $destination->id === (int) $destination_id ) {
				continue;
			}

			$update = array();
			if ( 'cancelled' === $row->status ) {
				$update['status'] = 'cancelled';
			}
			$own = $row->get_timing();
			if ( $row->timing_overrides['dates'] ) {
				$update['start_date']     = EventTiming::add_days( $own['start_date'], $day_shift );
				$update['end_date']       = EventTiming::add_days( $own['end_date'], $day_shift );
				$update['dates_override'] = 1;
			}
			if ( $row->timing_overrides['times'] ) {
				$update['start_time']     = $own['start_time'];
				$update['end_time']       = $own['end_time'];
				$update['all_day']        = $own['all_day'];
				$update['times_override'] = 1;
			}

			if ( $update && ! EventDates::update_by_id( $destination->id, $update ) ) {
				throw new \RuntimeException( 'occurrence' );
			}
		}
	}

	/**
	 * Remove every destination record owned by the copy attempt.
	 *
	 * @param int $event_date_id Destination event-date ID.
	 * @param int $post_id       Destination post ID.
	 * @return void
	 */
	private function cleanup( $event_date_id, $post_id ) {
		// Inserting a fair_event post can ensure an undated event row before
		// the copy reaches save_or_update_master(). Remove that row too when
		// a post-copy operation or the first checkpoint fails.
		if ( ! $event_date_id && $post_id ) {
			$ensured       = EventDates::get_by_event_id( $post_id );
			$event_date_id = $ensured ? (int) $ensured->id : 0;
		}
		if ( $event_date_id ) {
			( new EventTicketConfigurationCopier() )->cleanup( $event_date_id );
			EventDates::delete_by_id( $event_date_id );
		}
		if ( $post_id ) {
			wp_delete_post( $post_id, true );
		}
	}
}
