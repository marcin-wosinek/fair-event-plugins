<?php
/**
 * Teardown of the marketing asset API specs (#2538), in one WordPress boot.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/marketing-fixtures-cleanup.php \
 *     event_dates=1,2 posts=3 attachments=4 members=5 users=6
 *
 * Each argument lists the IDs of one kind of record the spec created; every
 * argument is optional. Only those records are removed:
 *
 * - event dates through `EventDates::delete_by_id()`, generated occurrences
 *   before their masters, so each fires `fair_events_event_date_deleted` and
 *   its marketing assets, marketing deliverables (#2733) and team
 *   assignments go too (also with the bundles off);
 * - posts and attachments force-deleted through WordPress, so attachment
 *   files and metadata go too, after the undated event date Fair Events
 *   created for each post;
 * - team member profiles, after their remaining assignments;
 * - users through `wp_delete_user()`.
 *
 * Finally the `marketing-assets` and `team-members` bundles are turned off,
 * keeping every other bundle key. Records already gone count as cleaned up.
 * Each step runs even when an earlier one failed, and the result is checked
 * against the database afterwards.
 *
 * Prints `E2E_MARKETING_CLEANUP_STEP:<step>` before each step and a final
 * `E2E_MARKETING_CLEANUP:{"errors":[{step,id,message}…]}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

require_once ABSPATH . 'wp-admin/includes/user.php';

use FairEvents\Models\EventDates;
use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\TeamMemberRepository;

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off teardown script, no cache to honour.
// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholders come from $fair_e2e_mc_in, a list of %d.

$fair_e2e_mc_ids = array(
	'event_dates' => array(),
	'posts'       => array(),
	'attachments' => array(),
	'members'     => array(),
	'users'       => array(),
);
foreach ( (array) $args as $fair_e2e_mc_arg ) {
	$fair_e2e_mc_parts = explode( '=', (string) $fair_e2e_mc_arg, 2 );
	if ( 2 !== count( $fair_e2e_mc_parts ) || ! array_key_exists( $fair_e2e_mc_parts[0], $fair_e2e_mc_ids )
		|| ! preg_match( '/^[1-9][0-9]*(,[1-9][0-9]*)*$/', $fair_e2e_mc_parts[1] ) ) {
		WP_CLI::error( 'Invalid argument: ' . $fair_e2e_mc_arg );
	}
	$fair_e2e_mc_ids[ $fair_e2e_mc_parts[0] ] = array_values(
		array_unique( array_map( 'intval', explode( ',', $fair_e2e_mc_parts[1] ) ) )
	);
}

$fair_e2e_mc_errors = array();

/**
 * Run one cleanup step, recording a thrown error instead of stopping.
 *
 * @param string   $step   Step name.
 * @param int|null $id     Record ID, or null for a step without one.
 * @param callable $action Returns true, or a failure message.
 * @return void
 */
$fair_e2e_mc_run = static function ( $step, $id, $action ) use ( &$fair_e2e_mc_errors ) {
	global $wpdb;

	WP_CLI::line( 'E2E_MARKETING_CLEANUP_STEP:' . $step . ( null === $id ? '' : ' ' . $id ) );
	$wpdb->last_error = '';
	try {
		$result = $action();
	} catch ( \Throwable $e ) {
		$result = get_class( $e ) . ': ' . $e->getMessage();
	}
	if ( true !== $result ) {
		$message = is_string( $result ) ? $result : 'failed';
		if ( '' !== $wpdb->last_error ) {
			$message .= ' (' . $wpdb->last_error . ')';
		}
		$fair_e2e_mc_errors[] = array(
			'step'    => $step,
			'id'      => $id,
			'message' => $message,
		);
	}
};

/**
 * `IN (…)` placeholders for a list of IDs.
 *
 * @param int[] $ids IDs, not empty.
 * @return string
 */
$fair_e2e_mc_in = static function ( array $ids ) {
	return implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
};

/**
 * IDs of the given rows that still exist, or a message on a query error.
 *
 * @param string $table  Table name.
 * @param string $column Column the IDs are matched against.
 * @param int[]  $ids    IDs, not empty.
 * @return int[]|string
 */
$fair_e2e_mc_remaining = static function ( $table, $column, array $ids ) use ( $fair_e2e_mc_in ) {
	global $wpdb;

	$placeholders = $fair_e2e_mc_in( $ids );
	$found        = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT %i FROM %i WHERE %i IN ({$placeholders})",
			array_merge( array( $column, $table, $column ), $ids )
		)
	);
	if ( '' !== $wpdb->last_error ) {
		return 'query failed';
	}
	return array_map( 'intval', $found );
};

global $wpdb;

$fair_e2e_mc_dates_table = $wpdb->prefix . 'fair_event_dates';

// Event dates: generated occurrences first, so each fires its own deletion
// hook instead of disappearing in its master's cascade.
$fair_e2e_mc_event_dates = $fair_e2e_mc_ids['event_dates'];
if ( $fair_e2e_mc_event_dates ) {
	$fair_e2e_mc_placeholders = $fair_e2e_mc_in( $fair_e2e_mc_event_dates );
	$fair_e2e_mc_generated    = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT id FROM %i WHERE occurrence_type = %s AND id IN ({$fair_e2e_mc_placeholders})",
			array_merge( array( $fair_e2e_mc_dates_table, 'generated' ), $fair_e2e_mc_event_dates )
		)
	);
	$fair_e2e_mc_generated    = array_map( 'intval', $fair_e2e_mc_generated );
	$fair_e2e_mc_event_dates  = array_merge(
		array_values( array_intersect( $fair_e2e_mc_event_dates, $fair_e2e_mc_generated ) ),
		array_values( array_diff( $fair_e2e_mc_event_dates, $fair_e2e_mc_generated ) )
	);
}
foreach ( $fair_e2e_mc_event_dates as $fair_e2e_mc_id ) {
	$fair_e2e_mc_run(
		'delete event date',
		$fair_e2e_mc_id,
		static function () use ( $fair_e2e_mc_id ) {
			// A row already gone still fires the hook, clearing any links left.
			return EventDates::delete_by_id( $fair_e2e_mc_id ) ? true : 'delete_by_id returned false';
		}
	);
}

// A new fair_event post gets an undated event date of its own, which its
// deletion only unlinks.
foreach ( $fair_e2e_mc_ids['posts'] as $fair_e2e_mc_id ) {
	$fair_e2e_mc_run(
		'delete post placeholder date',
		$fair_e2e_mc_id,
		static function () use ( $fair_e2e_mc_id, $fair_e2e_mc_dates_table ) {
			global $wpdb;

			$placeholders = $wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE event_id = %d AND start_date IS NULL AND occurrence_type = %s',
					$fair_e2e_mc_dates_table,
					$fair_e2e_mc_id,
					'single'
				)
			);
			foreach ( $placeholders as $placeholder ) {
				if ( ! EventDates::delete_by_id( (int) $placeholder ) ) {
					return 'delete_by_id ' . $placeholder . ' returned false';
				}
			}
			return true;
		}
	);
}

foreach ( array_merge( $fair_e2e_mc_ids['posts'], $fair_e2e_mc_ids['attachments'] ) as $fair_e2e_mc_id ) {
	$fair_e2e_mc_run(
		'delete post',
		$fair_e2e_mc_id,
		static function () use ( $fair_e2e_mc_id ) {
			$post = get_post( $fair_e2e_mc_id );
			if ( ! $post ) {
				return true;
			}
			$deleted = 'attachment' === $post->post_type
				? wp_delete_attachment( $fair_e2e_mc_id, true )
				: wp_delete_post( $fair_e2e_mc_id, true );
			return $deleted ? true : 'WordPress refused the deletion';
		}
	);
}

$fair_e2e_mc_team_installed = TeamMemberRepository::is_installed();
if ( $fair_e2e_mc_team_installed ) {
	$fair_e2e_mc_repository = new TeamMemberRepository();
	foreach ( $fair_e2e_mc_ids['members'] as $fair_e2e_mc_id ) {
		$fair_e2e_mc_run(
			'delete team member',
			$fair_e2e_mc_id,
			static function () use ( $fair_e2e_mc_id, $fair_e2e_mc_repository ) {
				global $wpdb;

				$unlinked = $wpdb->delete( TeamMemberRepository::memberships_table(), array( 'member_id' => $fair_e2e_mc_id ), array( '%d' ) );
				if ( false === $unlinked ) {
					return 'removing the memberships failed';
				}
				if ( MarketingAssetRepository::is_installed() ) {
					$unlinked = $wpdb->delete( MarketingAssetRepository::members_table(), array( 'member_id' => $fair_e2e_mc_id ), array( '%d' ) );
					if ( false === $unlinked ) {
						return 'removing the asset links failed';
					}
				}
				$deleted = $fair_e2e_mc_repository->delete( $fair_e2e_mc_id );
				return true === $deleted || 'not_found' === $deleted ? true : 'profile deletion: ' . $deleted;
			}
		);
	}
}

foreach ( $fair_e2e_mc_ids['users'] as $fair_e2e_mc_id ) {
	$fair_e2e_mc_run(
		'delete user',
		$fair_e2e_mc_id,
		static function () use ( $fair_e2e_mc_id ) {
			if ( ! get_userdata( $fair_e2e_mc_id ) ) {
				return true;
			}
			return wp_delete_user( $fair_e2e_mc_id ) ? true : 'wp_delete_user returned false';
		}
	);
}

// Explicit, since omitted keys keep their stored value.
$fair_e2e_mc_run(
	'turn bundles off',
	null,
	static function () {
		$features = get_option( 'fair_events_experimental_features', array() );
		$features = is_array( $features ) ? $features : array();

		$features['marketing-assets'] = false;
		$features['team-members']     = false;
		update_option( 'fair_events_experimental_features', $features );

		$stored = get_option( 'fair_events_experimental_features', array() );
		return empty( $stored['marketing-assets'] ) && empty( $stored['team-members'] )
			? true
			: 'a bundle is still on';
	}
);

// Verify: the lifecycle hooks report nothing back, so check the tables.
$fair_e2e_mc_checks = array();
if ( $fair_e2e_mc_ids['event_dates'] ) {
	$fair_e2e_mc_checks[] = array( 'event dates', $fair_e2e_mc_dates_table, 'id', $fair_e2e_mc_ids['event_dates'] );
	$fair_e2e_mc_checks[] = array( 'generated occurrences', $fair_e2e_mc_dates_table, 'master_id', $fair_e2e_mc_ids['event_dates'] );
	if ( MarketingAssetRepository::is_installed() ) {
		$fair_e2e_mc_checks[] = array( 'marketing assets', MarketingAssetRepository::assets_table(), 'event_date_id', $fair_e2e_mc_ids['event_dates'] );
	}
	if ( MarketingWorkflowRepository::is_installed() ) {
		$fair_e2e_mc_checks[] = array( 'marketing deliverables', MarketingWorkflowRepository::table( MarketingWorkflowRepository::DELIVERABLES_TABLE ), 'owner_id', $fair_e2e_mc_ids['event_dates'] );
	}
	if ( $fair_e2e_mc_team_installed ) {
		$fair_e2e_mc_checks[] = array( 'event team assignments', TeamMemberRepository::memberships_table(), 'owner_event_date_id', $fair_e2e_mc_ids['event_dates'] );
	}
}
if ( $fair_e2e_mc_ids['members'] && $fair_e2e_mc_team_installed ) {
	$fair_e2e_mc_checks[] = array( 'team members', TeamMemberRepository::members_table(), 'id', $fair_e2e_mc_ids['members'] );
	$fair_e2e_mc_checks[] = array( 'member assignments', TeamMemberRepository::memberships_table(), 'member_id', $fair_e2e_mc_ids['members'] );
	if ( MarketingAssetRepository::is_installed() ) {
		$fair_e2e_mc_checks[] = array( 'member asset links', MarketingAssetRepository::members_table(), 'member_id', $fair_e2e_mc_ids['members'] );
	}
}
$fair_e2e_mc_post_ids = array_merge( $fair_e2e_mc_ids['posts'], $fair_e2e_mc_ids['attachments'] );
if ( $fair_e2e_mc_post_ids ) {
	$fair_e2e_mc_checks[] = array( 'posts', $wpdb->posts, 'ID', $fair_e2e_mc_post_ids );
}
if ( $fair_e2e_mc_ids['posts'] ) {
	$fair_e2e_mc_checks[] = array( 'post event dates', $fair_e2e_mc_dates_table, 'event_id', $fair_e2e_mc_ids['posts'] );
}
if ( $fair_e2e_mc_ids['users'] ) {
	$fair_e2e_mc_checks[] = array( 'users', $wpdb->users, 'ID', $fair_e2e_mc_ids['users'] );
}
foreach ( $fair_e2e_mc_checks as $fair_e2e_mc_check ) {
	list( $fair_e2e_mc_label, $fair_e2e_mc_table, $fair_e2e_mc_column, $fair_e2e_mc_check_ids ) = $fair_e2e_mc_check;
	$fair_e2e_mc_run(
		'verify ' . $fair_e2e_mc_label,
		null,
		static function () use ( $fair_e2e_mc_remaining, $fair_e2e_mc_table, $fair_e2e_mc_column, $fair_e2e_mc_check_ids ) {
			$remaining = $fair_e2e_mc_remaining( $fair_e2e_mc_table, $fair_e2e_mc_column, $fair_e2e_mc_check_ids );
			if ( is_string( $remaining ) ) {
				return $remaining;
			}
			return $remaining ? 'still present: ' . implode( ', ', array_unique( $remaining ) ) : true;
		}
	);
}

// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

echo 'E2E_MARKETING_CLEANUP:' . wp_json_encode( array( 'errors' => $fair_e2e_mc_errors ) ) . "\n";
