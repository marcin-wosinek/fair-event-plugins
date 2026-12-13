<?php
/**
 * Drive the Fair Events 3.65.0 program-first upgrade (#2703) on a real site.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/program-migration.php <mode> [args]
 *
 * Modes:
 * - `seed <eventDateId>`: restores the retired schedule columns, rewrites the
 *   event's schedule as a pre-upgrade site stored it (a standalone item, a
 *   workshop with its own title, untitled workshops in both legacy booking
 *   states, retired descriptions and rooms), adds photo lists sharing an
 *   attachment with different focal regions and programme assignments when
 *   Experimental's tables exist, rewinds the schema version, then runs the
 *   upgrade with a failure injected after its first committed batch.
 *   Prints `E2E:{json}` with the seeded IDs and the interrupted state.
 * - `seed-unresolved <eventDateId>`: like `seed`, plus a workshop whose
 *   ticket option is gone, without interruption.
 * - `repair <scheduleItemId>`: gives that row a title.
 * - `state <eventDateId>`: runs the upgrades a page load would, then prints
 *   `E2E:{json}` with the schedule, options, columns, photos and assignments.
 * - `cleanup <attachmentIds>`: deletes the seeded attachments.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

global $wpdb;

$fair_e2e_mode  = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_items = $wpdb->prefix . 'fair_events_schedule_items';
$fair_e2e_opts  = $wpdb->prefix . 'fair_events_ticket_options';

/**
 * Whether a column exists.
 *
 * @param string $table  Table.
 * @param string $column Column.
 * @return bool
 */
function fair_e2e_pm_has_column( $table, $column ) {
	global $wpdb;
	return null !== $wpdb->get_var( $wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $table, $column ) );
}

/**
 * Restore the retired columns, as a 3.64.0 site has them. Every other row
 * keeps its booking state: bookable, as nothing marked it otherwise.
 *
 * @return void
 */
function fair_e2e_pm_restore_legacy_columns() {
	global $wpdb;
	$table = $wpdb->prefix . 'fair_events_schedule_items';
	if ( ! fair_e2e_pm_has_column( $table, 'bookable' ) ) {
		$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ADD COLUMN bookable TINYINT(1) NOT NULL DEFAULT 0 AFTER ticket_option_id', $table ) );
		$wpdb->query( $wpdb->prepare( 'UPDATE %i SET bookable = 1', $table ) );
	}
	if ( ! fair_e2e_pm_has_column( $table, 'description' ) ) {
		$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ADD COLUMN description TEXT AFTER end_datetime', $table ) );
	}
	if ( ! fair_e2e_pm_has_column( $table, 'location' ) ) {
		$wpdb->query( $wpdb->prepare( "ALTER TABLE %i ADD COLUMN location VARCHAR(255) NOT NULL DEFAULT '' AFTER description", $table ) );
	}
}

/**
 * Rewrite an event's schedule as a pre-upgrade site stored it.
 *
 * @param int $event_date_id Event date with options Acro, Juggling, Spare.
 * @return array Seeded IDs.
 */
function fair_e2e_pm_seed( $event_date_id ) {
	global $wpdb;
	$items_table = $wpdb->prefix . 'fair_events_schedule_items';

	fair_e2e_pm_restore_legacy_columns();

	$options = array();
	foreach ( \FairEvents\Models\TicketOption::get_all_by_event_date_id( $event_date_id ) as $option ) {
		$options[ $option->name ] = (int) $option->id;
	}
	$wpdb->query( $wpdb->prepare( 'UPDATE %i SET booking_closed = 0 WHERE event_date_id = %d', $wpdb->prefix . 'fair_events_ticket_options', $event_date_id ) );
	$wpdb->delete( $items_table, array( 'event_date_id' => $event_date_id ) );

	$rows = array(
		'welcome'  => array( null, 0, 'Welcome', '2035-12-01 10:00:00', '2035-12-01 10:30:00', 'Coffee first.', 'Foyer' ),
		'acro'     => array( $options['Acro'], 1, 'Partner acro', '2035-12-01 10:30:00', '2035-12-01 12:00:00', 'Bring a partner.', 'Main hall' ),
		// Same start as Acro: the stored order decides.
		'juggling' => array( $options['Juggling'], 1, '', '2035-12-01 10:30:00', '2035-12-01 12:00:00', '', 'Room B' ),
		'spare'    => array( $options['Spare'], 0, '', '2035-12-01 13:00:00', '2035-12-01 14:00:00', '', '' ),
	);
	$ids  = array();
	$sort = 0;
	foreach ( $rows as $key => $row ) {
		$wpdb->insert(
			$items_table,
			array(
				'event_date_id'    => $event_date_id,
				'ticket_option_id' => $row[0],
				'bookable'         => $row[1],
				'title'            => $row[2],
				'start_datetime'   => $row[3],
				'end_datetime'     => $row[4],
				'description'      => $row[5],
				'location'         => $row[6],
				'sort_order'       => $sort++,
			)
		);
		$ids[ $key ] = (int) $wpdb->insert_id;
	}

	// Photo lists sharing an attachment, each with its own focal region.
	$attachments = array();
	$images      = $wpdb->prefix . 'fair_events_experimental_event_images';
	// Installed whether or not their features are on, as a site that used them has them.
	\FairEventsExperimental\EventImages\Store::install();
	if ( ! \FairEventsExperimental\Models\TeamMemberRepository::is_installed() ) {
		\FairEventsExperimental\Models\TeamMemberRepository::install();
	}
	if ( null !== $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $images ) ) ) {
		foreach ( array( 'first', 'shared', 'last' ) as $name ) {
			$attachments[ $name ] = (int) wp_insert_attachment(
				array(
					'post_title'     => 'E2E program migration ' . $name,
					'post_mime_type' => 'image/jpeg',
					'post_status'    => 'inherit',
				)
			);
		}
		$now   = current_time( 'mysql', true );
		$lists = array(
			$ids['acro']     => array( array( 'first', 0.2, 0.3, 0.1 ), array( 'shared', 0.5, 0.5, 0.25 ) ),
			$ids['juggling'] => array( array( 'shared', 0.8, 0.1, 0.2 ), array( 'last', null, null, null ) ),
		);
		foreach ( $lists as $item_id => $list ) {
			foreach ( $list as $position => $photo ) {
				$wpdb->insert(
					$images,
					array(
						'event_date_id'    => $event_date_id,
						'schedule_item_id' => $item_id,
						'attachment_id'    => $attachments[ $photo[0] ],
						'position'         => $position,
						'center_x'         => $photo[1],
						'center_y'         => $photo[2],
						'radius'           => $photo[3],
						'source_revision'  => 'e2e',
						'created_at'       => $now,
						'updated_at'       => $now,
					)
				);
			}
		}
	}

	// A team member on the event and on a programme item.
	$member_id = 0;
	if ( class_exists( \FairEventsExperimental\Models\TeamMemberRepository::class ) && \FairEventsExperimental\Models\TeamMemberRepository::is_installed() ) {
		$repository = new \FairEventsExperimental\Models\TeamMemberRepository();
		$member     = $repository->create(
			array(
				'name'    => 'Program',
				'surname' => 'Migration',
			)
		);
		$member_id  = $member ? (int) $member['id'] : 0;
		if ( $member_id ) {
			$repository->add_assignment( $event_date_id, 0, $member_id, '' );
			$repository->add_assignment( $event_date_id, $ids['acro'], $member_id, 'teacher' );
			delete_option( \FairEventsExperimental\Models\TeamMemberRepository::PROGRAMME_ASSIGNMENTS_RETIRED_OPTION );
		}
	}

	update_option( 'fair_events_db_version', '3.64.0' );

	return array(
		'items'       => $ids,
		'options'     => $options,
		'attachments' => array_values( $attachments ),
		'memberId'    => $member_id,
	);
}

/**
 * The event's schedule rows and related state.
 *
 * @param int $event_date_id Event date ID.
 * @return array
 */
function fair_e2e_pm_state( $event_date_id ) {
	global $wpdb;
	$items_table = $wpdb->prefix . 'fair_events_schedule_items';

	$columns = array();
	foreach ( array( 'bookable', 'description', 'location' ) as $column ) {
		$columns[ $column ] = fair_e2e_pm_has_column( $items_table, $column );
	}

	$images = $wpdb->prefix . 'fair_events_experimental_event_images';
	$photos = null;
	if ( null !== $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $images ) ) ) {
		$photos = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT schedule_item_id, attachment_id, position, center_x, center_y, radius FROM %i WHERE event_date_id = %d ORDER BY schedule_item_id, position, id',
				$images,
				$event_date_id
			),
			ARRAY_A
		);
	}

	$assignments = null;
	if ( class_exists( \FairEventsExperimental\Models\TeamMemberRepository::class ) && \FairEventsExperimental\Models\TeamMemberRepository::is_installed() ) {
		$assignments = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT schedule_item_id, member_id, role FROM %i WHERE owner_event_date_id = %d ORDER BY schedule_item_id, id',
				\FairEventsExperimental\Models\TeamMemberRepository::memberships_table(),
				$event_date_id
			),
			ARRAY_A
		);
	}

	return array(
		'version'     => get_option( 'fair_events_db_version' ),
		'target'      => \FairEvents\Database\Schema::DB_VERSION,
		'columns'     => $columns,
		'unresolved'  => get_option( \FairEvents\Database\Installer::PROGRAM_UNRESOLVED_OPTION, null ),
		'items'       => $wpdb->get_results(
			$wpdb->prepare(
				'SELECT id, ticket_option_id, title, start_datetime, end_datetime, sort_order FROM %i WHERE event_date_id = %d ORDER BY start_datetime, sort_order, id',
				$items_table,
				$event_date_id
			),
			ARRAY_A
		),
		'closed'      => \FairEvents\Models\TicketOption::get_booking_closed_ids_by_event_date_id( $event_date_id ),
		'photos'      => $photos,
		'assignments' => $assignments,
	);
}

switch ( $fair_e2e_mode ) {
	case 'seed':
		$fair_e2e_seed = fair_e2e_pm_seed( (int) $args[1] );

		// Interrupt the upgrade right after the committed batch that fills
		// Juggling's title (one row per batch; other events' rows come in
		// their own batches), before Spare's.
		$fair_e2e_stop_at = (int) $fair_e2e_seed['items']['juggling'];
		add_filter(
			'fair_events_program_migration_batch_size',
			static function () {
				return 1;
			}
		);
		add_action(
			'fair_events_program_migration_batch_done',
			static function ( $cursor ) use ( $fair_e2e_stop_at ) {
				if ( (int) $cursor === $fair_e2e_stop_at ) {
					throw new RuntimeException( 'E2E interruption' );
				}
			}
		);
		$fair_e2e_interrupted = false;
		try {
			\FairEvents\Database\Installer::maybe_upgrade();
		} catch ( RuntimeException $e ) {
			$fair_e2e_interrupted = 'E2E interruption' === $e->getMessage();
		}
		\FairEventsExperimental\Models\TeamMemberRepository::maybe_upgrade();

		echo 'E2E:' . wp_json_encode(
			array_merge(
				$fair_e2e_seed,
				array(
					'interrupted' => $fair_e2e_interrupted,
					'partial'     => fair_e2e_pm_state( (int) $args[1] ),
				)
			)
		);
		break;

	case 'seed-unresolved':
		$fair_e2e_seed = fair_e2e_pm_seed( (int) $args[1] );
		$wpdb->insert(
			$fair_e2e_items,
			array(
				'event_date_id'    => (int) $args[1],
				'ticket_option_id' => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COALESCE(MAX(id), 0) + 1000 FROM %i', $fair_e2e_opts ) ),
				'bookable'         => 1,
				'title'            => '',
				'start_datetime'   => '2035-12-01 15:00:00',
				'end_datetime'     => '2035-12-01 16:00:00',
				'sort_order'       => 9,
			)
		);
		$fair_e2e_seed['items']['orphan'] = (int) $wpdb->insert_id;
		echo 'E2E:' . wp_json_encode( $fair_e2e_seed );
		break;

	case 'repair':
		$wpdb->update( $fair_e2e_items, array( 'title' => 'Recovered workshop' ), array( 'id' => (int) $args[1] ) );
		echo 'E2E:' . wp_json_encode( array( 'ok' => '' === $wpdb->last_error ) );
		break;

	case 'state':
		// What the next page load runs (Fair Events, then Experimental).
		\FairEvents\Database\Installer::maybe_upgrade();
		if ( class_exists( \FairEventsExperimental\Models\TeamMemberRepository::class ) ) {
			\FairEventsExperimental\Models\TeamMemberRepository::maybe_upgrade();
		}
		echo 'E2E:' . wp_json_encode( fair_e2e_pm_state( (int) $args[1] ) );
		break;

	case 'cleanup':
		foreach ( array_filter( array_map( 'intval', explode( ',', (string) ( $args[1] ?? '' ) ) ) ) as $attachment_id ) {
			wp_delete_attachment( $attachment_id, true );
		}
		echo 'E2E:' . wp_json_encode( array( 'ok' => true ) );
		break;

	default:
		echo 'E2E:' . wp_json_encode( array( 'error' => 'unknown mode' ) );
}
