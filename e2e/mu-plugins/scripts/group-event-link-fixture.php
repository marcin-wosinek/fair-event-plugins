<?php
/**
 * Fixtures for the Group block event link spec (#2507).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/group-event-link-fixture.php <action> [args…]
 *
 * Actions:
 *   seed <suffix>                   An event with a two-entry schedule, one
 *                                   assigned team member, an older article
 *                                   with ordinary and nested Groups, a second
 *                                   article of the same event, an unrelated
 *                                   post, a recurring event with a secondary
 *                                   article, and an Editor account.
 *   remove-schedule-item <date> <item>  Save the schedule without that entry.
 *   unassign <date> <member>        Remove the member from the event's team.
 *   content <post>                  The post's saved content.
 *   unlock <post>…                  Release editing locks, so another user
 *                                   can open the posts without a takeover.
 *   cleanup <json>                  Delete everything `seed` created.
 *
 * Prints a single `E2E_GROUP_LINK:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test fixture, no cache to honour.

require_once __DIR__ . '/../lib/event-factory.php';

use FairEvents\Models\EventDates;
use FairEvents\Services\EventSchedule;
use FairEventsExperimental\Models\TeamMemberRepository;

$fair_e2e_group_action = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_group_args   = array_slice( $args, 1 );

$fair_e2e_group_out = static function ( array $data ) {
	echo 'E2E_GROUP_LINK:' . wp_json_encode( $data ) . "\n";
};

// Creating a fair_event post adds an undated placeholder date; drop it so
// the article belongs to exactly the dates the fixture adds.
$fair_e2e_group_drop_placeholders = static function ( $event_id ) {
	global $wpdb;
	$ids = $wpdb->get_col(
		$wpdb->prepare(
			'SELECT id FROM %i WHERE event_id = %d AND start_date IS NULL',
			$wpdb->prefix . 'fair_event_dates',
			$event_id
		)
	);
	foreach ( $ids as $placeholder_id ) {
		EventDates::delete_by_id( (int) $placeholder_id );
	}
};

$fair_e2e_group_schedule = static function ( $event_date_id, array $items ) {
	fair_e2e_set_event_date_setting( $event_date_id, 'schedule_enabled', '1' );
	$saved = EventSchedule::save( EventDates::get_by_id( $event_date_id ), $items );
	if ( is_wp_error( $saved ) ) {
		WP_CLI::error( 'Schedule: ' . $saved->get_error_message() );
	}
	return $saved['items'];
};

wp_set_current_user( 1 );

switch ( $fair_e2e_group_action ) {
	case 'seed':
		$suffix = isset( $fair_e2e_group_args[0] ) ? sanitize_key( $fair_e2e_group_args[0] ) : (string) time();

		// The older article: two top-level Groups, the second with a nested one.
		$content = '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Opening section</p><!-- /wp:paragraph --></div><!-- /wp:group -->'
			. '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Teacher section</p><!-- /wp:paragraph -->'
			. '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Nested section</p><!-- /wp:paragraph --></div><!-- /wp:group -->'
			. '</div><!-- /wp:group -->';

		$event_id = fair_e2e_create_event( "Group links {$suffix}", $content );
		$fair_e2e_group_drop_placeholders( $event_id );
		$event_date_id = fair_e2e_add_date_at( $event_id, '2035-07-01 10:00:00' );
		$items         = $fair_e2e_group_schedule(
			$event_date_id,
			array(
				array(
					'title'          => 'Opening workshop',
					'start_datetime' => '2035-07-01 10:00',
					'end_datetime'   => '2035-07-01 11:00',
				),
				array(
					'title'          => 'Evening social',
					'start_datetime' => '2035-07-01 11:00',
					'end_datetime'   => '2035-07-01 12:00',
				),
			)
		);

		$repository = new TeamMemberRepository();
		$member     = $repository->create(
			array(
				'name'    => "Ana{$suffix}",
				'surname' => 'Example',
			)
		);
		$repository->link( $event_date_id, (int) $member['id'] );

		$second_post = wp_insert_post(
			array(
				'post_type'    => 'post',
				'post_status'  => 'publish',
				'post_title'   => "Group links second {$suffix}",
				'post_content' => '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Second article section</p><!-- /wp:paragraph --></div><!-- /wp:group -->',
			)
		);
		EventDates::add_linked_post( $event_date_id, $second_post );

		$unrelated_post = wp_insert_post(
			array(
				'post_type'    => 'post',
				'post_status'  => 'publish',
				'post_title'   => "Group links unrelated {$suffix}",
				'post_content' => '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Unrelated section</p><!-- /wp:paragraph --></div><!-- /wp:group -->',
			)
		);

		// A recurring event whose secondary article links one occurrence.
		$series_event = fair_e2e_create_event( "Group links series {$suffix}", '' );
		$fair_e2e_group_drop_placeholders( $series_event );
		fair_e2e_add_date_at( $series_event, '2035-07-01 18:00:00' );
		$series_ids  = fair_e2e_add_series( $series_event, 3 );
		$series_item = $fair_e2e_group_schedule(
			$series_ids[0],
			array(
				array(
					'title'          => 'Series class',
					'start_datetime' => '2035-07-01 18:00',
					'end_datetime'   => '2035-07-01 19:00',
				),
			)
		);
		$series_post = wp_insert_post(
			array(
				'post_type'    => 'post',
				'post_status'  => 'publish',
				'post_title'   => "Group links series article {$suffix}",
				'post_content' => '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:paragraph --><p>Series section</p><!-- /wp:paragraph --></div><!-- /wp:group -->',
			)
		);
		EventDates::add_linked_post( $series_ids[1], $series_post );

		$editor_login = "e2e-group-editor-{$suffix}";
		$editor_id    = wp_insert_user(
			array(
				'user_login' => $editor_login,
				'user_pass'  => 'e2e-editor-password',
				'user_email' => "{$editor_login}@example.com",
				'role'       => 'editor',
			)
		);
		// A new account's first editor visit opens the Welcome Guide over
		// the sidebar; mark it seen, as for an account that used the editor.
		global $wpdb;
		update_user_meta(
			$editor_id,
			$wpdb->get_blog_prefix() . 'persisted_preferences',
			array(
				'core/edit-post' => array( 'welcomeGuide' => false ),
				'core'           => array( 'welcomeGuide' => false ),
				'_modified'      => gmdate( 'c' ),
			)
		);

		$fair_e2e_group_out(
			array(
				'eventId'         => $event_id,
				'eventDateId'     => $event_date_id,
				'scheduleItemIds' => array_map( 'intval', array_column( $items, 'id' ) ),
				'memberId'        => (int) $member['id'],
				'memberName'      => "Ana{$suffix} Example",
				'secondPostId'    => (int) $second_post,
				'unrelatedPostId' => (int) $unrelated_post,
				'seriesEventId'   => $series_event,
				'seriesDateIds'   => $series_ids,
				'seriesItemId'    => (int) $series_item[0]['id'],
				'seriesPostId'    => (int) $series_post,
				'editorId'        => (int) $editor_id,
				'editorLogin'     => $editor_login,
				'editorPassword'  => 'e2e-editor-password',
			)
		);
		break;

	case 'remove-schedule-item':
		$event_date_id = (int) $fair_e2e_group_args[0];
		$remove_id     = (int) $fair_e2e_group_args[1];
		$payload       = EventSchedule::get_payload( EventDates::get_by_id( $event_date_id ) );
		$kept          = array_values(
			array_filter(
				$payload['items'],
				static function ( $item ) use ( $remove_id ) {
					return (int) $item['id'] !== $remove_id;
				}
			)
		);
		$items         = $fair_e2e_group_schedule( $event_date_id, $kept );
		$fair_e2e_group_out( array( 'items' => array_map( 'intval', array_column( $items, 'id' ) ) ) );
		break;

	case 'unassign':
		( new TeamMemberRepository() )->unlink( (int) $fair_e2e_group_args[0], (int) $fair_e2e_group_args[1] );
		$fair_e2e_group_out( array( 'ok' => true ) );
		break;

	case 'content':
		$fair_e2e_group_out( array( 'content' => (string) get_post_field( 'post_content', (int) $fair_e2e_group_args[0], 'raw' ) ) );
		break;

	case 'unlock':
		foreach ( $fair_e2e_group_args as $fair_e2e_group_post ) {
			delete_post_meta( (int) $fair_e2e_group_post, '_edit_lock' );
		}
		$fair_e2e_group_out( array( 'ok' => true ) );
		break;

	case 'cleanup':
		$data = json_decode( (string) ( $fair_e2e_group_args[0] ?? '' ), true );
		if ( ! is_array( $data ) ) {
			WP_CLI::error( 'cleanup needs the seed JSON.' );
		}
		foreach ( array_merge( array( $data['eventDateId'] ?? 0 ), $data['seriesDateIds'] ?? array() ) as $fair_e2e_group_date ) {
			if ( $fair_e2e_group_date ) {
				EventDates::delete_by_id( (int) $fair_e2e_group_date );
			}
		}
		foreach ( array( 'eventId', 'secondPostId', 'unrelatedPostId', 'seriesEventId', 'seriesPostId' ) as $key ) {
			if ( ! empty( $data[ $key ] ) ) {
				wp_delete_post( (int) $data[ $key ], true );
			}
		}
		if ( ! empty( $data['memberId'] ) ) {
			( new TeamMemberRepository() )->delete( (int) $data['memberId'] );
		}
		if ( ! empty( $data['editorId'] ) ) {
			require_once ABSPATH . 'wp-admin/includes/user.php';
			wp_delete_user( (int) $data['editorId'] );
		}
		$fair_e2e_group_out( array( 'ok' => true ) );
		break;

	default:
		WP_CLI::error( "Unknown action: {$fair_e2e_group_action}" );
}
