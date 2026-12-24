<?php
/**
 * Fixture for event notification configurations (#1919).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php reset <type>...
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php remove <id>...
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php state <id> [<type>]
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php run <id>
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php seed-feeds <suffix>
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php seed-many <feed-slug> <count> <label>
 *   wp eval-file wp-content/mu-plugins/scripts/notification-configurations-fixture.php remove-feeds <source-id>...
 *
 * `reset` puts the configuration a type started with (its ID is the type)
 * back to the type's defaults, turned off, without history, queued sends or
 * delivery records. `remove` deletes configurations a spec added and clears
 * what deleted ones left behind, without going through the deletion route.
 * `state` reports a configuration's queued sends, next send, history and
 * last sent week; given a type, it also reports a deleted configuration,
 * with `exists` false. `run` executes an
 * individual email configuration's cron callback for the current send week,
 * exactly as WP-Cron would. `state` also reports the stored settings, which
 * the routes return with defaults filled in.
 *
 * `seed-feeds` creates two enabled event feeds, North and South, each with
 * an individual email that sends its events (#2084), and reports the feeds
 * and the configuration IDs; `remove` deletes those configurations and
 * `remove-feeds` the feeds. `seed-many` adds individual emails of a feed,
 * named by the label and a two-digit number, for a list of several pages.
 *
 * Prints a single `E2E_NOTIFICATION_CONFIGURATIONS:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Database\EventSourceRepository;
use FairEvents\Notifications\BulkEmailDispatcher;
use FairEvents\Notifications\Configurations;
use FairEvents\Notifications\DeliveryLog;
use FairEvents\Notifications\IndividualEmailDispatcher;
use FairEvents\Notifications\ScheduledSends;

$fixture_action = $args[0] ?? '';
$fixture_ids    = array_slice( $args, 1 );
$fixture_hooks  = array(
	Configurations::TELEGRAM         => 'fair_events_notification_telegram',
	Configurations::BULK_EMAIL       => 'fair_events_notification_bulk_email',
	Configurations::INDIVIDUAL_EMAIL => 'fair_events_notification_individual_email',
);

// Everything a configuration keeps besides its record.
$fixture_clear = static function ( $config_id, $config_type ) use ( $fixture_hooks ) {
	global $wpdb;
	ScheduledSends::clear( $fixture_hooks[ $config_type ], $config_id );
	foreach ( array( 'next_run', 'runs', 'last_sent_week' ) as $suffix ) {
		delete_option( Configurations::option( $config_id, $suffix ) );
	}
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test teardown.
	$wpdb->delete( DeliveryLog::table_name(), array( 'config_id' => $config_id ), array( '%s' ) );
};

$out = array();
if ( 'reset' === $fixture_action ) {
	foreach ( $fixture_ids as $fixture_type ) {
		if ( ! isset( $fixture_hooks[ $fixture_type ] ) ) {
			WP_CLI::error( "Unknown type {$fixture_type}." );
		}
		$fixture_id = Configurations::legacy_id( $fixture_type );
		Configurations::create( $fixture_type, '', array(), $fixture_id );
		Configurations::update(
			$fixture_id,
			array(
				'name'     => '',
				'settings' => array(),
			)
		);
		$fixture_clear( $fixture_id, $fixture_type );
	}
	$out = array( 'reset' => $fixture_ids );
} elseif ( 'remove' === $fixture_action ) {
	$fixture_index = get_option( Configurations::INDEX_OPTION, array() );
	foreach ( $fixture_ids as $fixture_id ) {
		$fixture_record = Configurations::get( $fixture_id );
		if ( ! $fixture_record ) {
			// Deleted by a spec: its history stays by design; clear it here.
			if ( Configurations::valid_id( $fixture_id ) && ! in_array( $fixture_id, Configurations::TYPES, true ) ) {
				foreach ( array_keys( $fixture_hooks ) as $fixture_type ) {
					$fixture_clear( $fixture_id, $fixture_type );
				}
			}
			continue;
		}
		if ( Configurations::legacy_id( $fixture_record['type'] ) === $fixture_id ) {
			continue;
		}
		$fixture_clear( $fixture_id, $fixture_record['type'] );
		delete_option( Configurations::option( $fixture_id ) );
		$fixture_index = array_values(
			array_filter(
				$fixture_index,
				static function ( $entry ) use ( $fixture_id ) {
					return $entry['id'] !== $fixture_id;
				}
			)
		);
	}
	update_option( Configurations::INDEX_OPTION, $fixture_index, true );
	$out = array( 'removed' => $fixture_ids );
} elseif ( 'seed-feeds' === $fixture_action ) {
	$fixture_suffix  = sanitize_title( $fixture_ids[0] ?? (string) time() );
	$fixture_sources = new EventSourceRepository();
	$out             = array(
		'feeds'          => array(),
		'configurations' => array(),
	);
	foreach ( array(
		'north' => 'North',
		'south' => 'South',
	) as $fixture_key => $fixture_label ) {
		$fixture_slug = "{$fixture_key}-{$fixture_suffix}";
		$fixture_name = "{$fixture_label} feed {$fixture_suffix}";
		$fixture_feed = $fixture_sources->create( $fixture_name, $fixture_slug, array() );
		if ( ! $fixture_feed ) {
			WP_CLI::error( "Could not create the event feed {$fixture_slug}." );
		}
		$fixture_record = Configurations::create(
			Configurations::INDIVIDUAL_EMAIL,
			"{$fixture_label} digest {$fixture_suffix}",
			array(
				'recipient'       => "{$fixture_slug}@example.test",
				'event_selection' => $fixture_slug,
			)
		);
		if ( ! $fixture_record ) {
			WP_CLI::error( "Could not create the notification of {$fixture_slug}." );
		}
		$out['feeds'][ $fixture_key ] = array(
			'id'   => (int) $fixture_feed,
			'slug' => $fixture_slug,
			'name' => $fixture_name,
		);
		$out['configurations'][]      = $fixture_record['id'];
	}
} elseif ( 'seed-many' === $fixture_action ) {
	list( $fixture_slug, $fixture_count, $fixture_label ) = array_pad( $fixture_ids, 3, '' );
	$out = array( 'configurations' => array() );
	for ( $fixture_number = 1; $fixture_number <= (int) $fixture_count; $fixture_number++ ) {
		$fixture_record = Configurations::create(
			Configurations::INDIVIDUAL_EMAIL,
			sprintf( '%s %02d', $fixture_label, $fixture_number ),
			array(
				'recipient'       => 'paged@example.test',
				'event_selection' => $fixture_slug,
			)
		);
		if ( ! $fixture_record ) {
			WP_CLI::error( "Could not create notification {$fixture_number} of {$fixture_slug}." );
		}
		$out['configurations'][] = $fixture_record['id'];
	}
} elseif ( 'remove-feeds' === $fixture_action ) {
	$fixture_sources = new EventSourceRepository();
	foreach ( $fixture_ids as $fixture_id ) {
		$fixture_sources->delete( (int) $fixture_id );
	}
	$out = array( 'removedFeeds' => $fixture_ids );
} elseif ( 'run' === $fixture_action ) {
	IndividualEmailDispatcher::handle( BulkEmailDispatcher::iso_week( BulkEmailDispatcher::now() ), $fixture_ids[0] ?? '' );
	$out = array( 'ran' => $fixture_ids[0] ?? '' );
} elseif ( 'state' === $fixture_action ) {
	global $wpdb;
	$fixture_id     = $fixture_ids[0] ?? '';
	$fixture_record = Configurations::get( $fixture_id );
	$fixture_type   = $fixture_record ? $fixture_record['type'] : ( $fixture_ids[1] ?? '' );
	if ( ! isset( $fixture_hooks[ $fixture_type ] ) ) {
		WP_CLI::error( "Unknown configuration {$fixture_id}." );
	}
	$fixture_queued = array();
	foreach ( ScheduledSends::events( $fixture_hooks[ $fixture_type ] ) as list( $timestamp, $hook_args ) ) {
		if ( ( $hook_args[1] ?? '' ) === $fixture_id ) {
			$fixture_queued[] = array(
				'timestamp' => $timestamp,
				'week'      => $hook_args[0],
			);
		}
	}
	$out = array(
		'exists'       => (bool) $fixture_record,
		'queued'       => $fixture_queued,
		'nextRun'      => get_option( Configurations::option( $fixture_id, 'next_run' ), null ),
		'runs'         => array_values( (array) get_option( Configurations::option( $fixture_id, 'runs' ), array() ) ),
		'lastSentWeek' => BulkEmailDispatcher::last_sent_week( $fixture_id ),
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test inspection.
		'deliveries'   => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE config_id = %s', DeliveryLog::table_name(), $fixture_id ) ),
		'settings'     => (object) ( $fixture_record ? $fixture_record['settings'] : array() ),
	);
} else {
	WP_CLI::error( 'Expected reset <type>..., remove <id>..., state <id>, run <id>, seed-feeds <suffix>, seed-many <feed-slug> <count> <label> or remove-feeds <source-id>....' );
}

echo 'E2E_NOTIFICATION_CONFIGURATIONS:' . wp_json_encode( (object) $out ) . "\n";
