<?php
/**
 * Snapshot and teardown of the fair-events-experimental API specs that
 * create fixtures and change settings (#2553), each in one WordPress boot.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/api-spec-teardown.php \
 *     snapshot|teardown <base64 JSON payload>
 *
 * `snapshot` reads the state a spec is about to change and prints
 * `E2E_API_SPEC_SNAPSHOT:<json>`. Payload keys, all optional:
 *
 * - `options`: option names; each is reported as `{exists, value, autoload}`,
 *   so an absent option stays distinct from an empty or false one;
 * - `transients`: transient names, reported as `{exists, value, ttl}`;
 * - `user_meta`: `[{login, key}]`, reported with the user's ID;
 * - `cron`: `{hook, keys}`, the scheduled events of that hook whose second
 *   argument is one of the report keys;
 * - `deliveries`: `{table_suffix}`, reporting the highest row ID.
 *
 * `teardown` takes the snapshot (and the records the spec tracked) and
 * removes or restores everything in one run:
 *
 * - `event_dates`, then `posts`, `signups`, `users`: removed through
 *   WordPress and Fair Events APIs. Generated occurrences go before their
 *   masters, so each fires `fair_events_event_date_deleted`; the undated
 *   date Fair Events creates for a post goes before the post; signups are
 *   deleted by ID only; users are deleted with their content reassigned to
 *   user ID 1;
 * - `cron`: `{hook, remove_keys, restore}`, drops the hook's events of the
 *   listed report keys and re-creates the snapshotted ones;
 * - `deliveries`: `{table_suffix, after_id, config_ids, providers}`, deletes
 *   the rows past `after_id` of those configurations and providers;
 * - `user_meta` and `transients`: restored from their snapshots;
 * - `options`: `{name: {exists, value, autoload}}`, restored last, so a
 *   removed record's index is back before anything reads it. An option that
 *   was absent is deleted.
 *
 * Records already gone count as cleaned up. Every step runs even when an
 * earlier one failed, and the result is checked afterwards. Option values
 * never reach the output: failures name the step and the record or key.
 *
 * Prints `E2E_API_SPEC_STEP:<step>` before each step and a final
 * `E2E_API_SPEC_TEARDOWN:{"errors":[{step,id,message}…]}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

require_once ABSPATH . 'wp-admin/includes/user.php';

use FairEvents\Models\EventDates;

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off teardown script, no cache to honour.
// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholders come from $fair_e2e_as_in, a list of %d or %s.

$fair_e2e_as_mode    = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_as_payload = isset( $args[1] ) ? json_decode( (string) base64_decode( (string) $args[1], true ), true ) : null; // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- shell-safe transport of the spec's JSON.

if ( ! is_array( $fair_e2e_as_payload ) || ! in_array( $fair_e2e_as_mode, array( 'snapshot', 'teardown' ), true ) ) {
	WP_CLI::error( 'Usage: api-spec-teardown.php snapshot|teardown <base64 json>' );
}

global $wpdb;

/**
 * Autoload flag as stored, or null for an absent option.
 *
 * @param string $name Option name.
 * @return string|null
 */
$fair_e2e_as_autoload = static function ( $name ) {
	global $wpdb;

	return $wpdb->get_var( $wpdb->prepare( 'SELECT autoload FROM %i WHERE option_name = %s', $wpdb->options, $name ) );
};

/**
 * Scheduled events of a hook for the given report keys.
 *
 * @param string   $hook Hook name.
 * @param string[] $keys Report keys, second event argument.
 * @return array<int, array{timestamp:int, args:array}>
 */
$fair_e2e_as_events = static function ( $hook, array $keys ) {
	$found = array();
	foreach ( (array) _get_cron_array() as $timestamp => $hooks ) {
		foreach ( (array) ( $hooks[ $hook ] ?? array() ) as $event ) {
			$event_args = (array) ( $event['args'] ?? array() );
			if ( isset( $event_args[1] ) && in_array( $event_args[1], $keys, true ) ) {
				$found[] = array(
					'timestamp' => (int) $timestamp,
					'args'      => $event_args,
				);
			}
		}
	}
	return $found;
};

if ( 'snapshot' === $fair_e2e_as_mode ) {
	$fair_e2e_as_snapshot = array();

	foreach ( (array) ( $fair_e2e_as_payload['options'] ?? array() ) as $fair_e2e_as_name ) {
		$fair_e2e_as_missing = new stdClass();
		$fair_e2e_as_value   = get_option( (string) $fair_e2e_as_name, $fair_e2e_as_missing );
		$fair_e2e_as_snapshot['options'][ (string) $fair_e2e_as_name ] = $fair_e2e_as_value === $fair_e2e_as_missing
			? array( 'exists' => false )
			: array(
				'exists'   => true,
				'value'    => $fair_e2e_as_value,
				'autoload' => $fair_e2e_as_autoload( (string) $fair_e2e_as_name ),
			);
	}

	foreach ( (array) ( $fair_e2e_as_payload['transients'] ?? array() ) as $fair_e2e_as_name ) {
		$fair_e2e_as_value   = get_transient( (string) $fair_e2e_as_name );
		$fair_e2e_as_timeout = (int) get_option( '_transient_timeout_' . $fair_e2e_as_name, 0 );
		$fair_e2e_as_snapshot['transients'][ (string) $fair_e2e_as_name ] = false === $fair_e2e_as_value
			? array( 'exists' => false )
			: array(
				'exists' => true,
				'value'  => $fair_e2e_as_value,
				'ttl'    => $fair_e2e_as_timeout ? max( 1, $fair_e2e_as_timeout - time() ) : 0,
			);
	}

	foreach ( (array) ( $fair_e2e_as_payload['user_meta'] ?? array() ) as $fair_e2e_as_item ) {
		$fair_e2e_as_user                    = get_user_by( 'login', (string) ( $fair_e2e_as_item['login'] ?? '' ) );
		$fair_e2e_as_uid                     = $fair_e2e_as_user ? (int) $fair_e2e_as_user->ID : 0;
		$fair_e2e_as_key                     = (string) ( $fair_e2e_as_item['key'] ?? '' );
		$fair_e2e_as_exists                  = $fair_e2e_as_uid && metadata_exists( 'user', $fair_e2e_as_uid, $fair_e2e_as_key );
		$fair_e2e_as_snapshot['user_meta'][] = array(
			'user'   => $fair_e2e_as_uid,
			'key'    => $fair_e2e_as_key,
			'exists' => (bool) $fair_e2e_as_exists,
			'value'  => $fair_e2e_as_exists ? get_user_meta( $fair_e2e_as_uid, $fair_e2e_as_key, true ) : null,
		);
	}

	if ( isset( $fair_e2e_as_payload['cron'] ) ) {
		$fair_e2e_as_snapshot['cron'] = array(
			'hook'    => (string) $fair_e2e_as_payload['cron']['hook'],
			'restore' => $fair_e2e_as_events( (string) $fair_e2e_as_payload['cron']['hook'], (array) $fair_e2e_as_payload['cron']['keys'] ),
		);
	}

	if ( isset( $fair_e2e_as_payload['deliveries'] ) ) {
		$fair_e2e_as_snapshot['deliveries'] = array(
			'after_id' => (int) $wpdb->get_var(
				$wpdb->prepare( 'SELECT COALESCE( MAX( id ), 0 ) FROM %i', $wpdb->prefix . (string) $fair_e2e_as_payload['deliveries']['table_suffix'] )
			),
		);
	}

	echo 'E2E_API_SPEC_SNAPSHOT:' . wp_json_encode( (object) $fair_e2e_as_snapshot ) . "\n";
	return;
}

$fair_e2e_as_errors = array();

/**
 * Run one cleanup step, recording a thrown error instead of stopping.
 *
 * @param string          $step   Step name.
 * @param int|string|null $id     Record ID or key, or null for a step without one.
 * @param callable        $action Returns true, or a failure message.
 * @return void
 */
$fair_e2e_as_run = static function ( $step, $id, $action ) use ( &$fair_e2e_as_errors ) {
	global $wpdb;

	WP_CLI::line( 'E2E_API_SPEC_STEP:' . $step . ( null === $id ? '' : ' ' . $id ) );
	$wpdb->last_error = '';
	try {
		$result = $action();
	} catch ( \Throwable $e ) {
		// The class only: a message could quote a value.
		$result = get_class( $e ) . ' thrown';
	}
	if ( true !== $result ) {
		$message = is_string( $result ) ? $result : 'failed';
		if ( '' !== $wpdb->last_error ) {
			$message .= ' (' . $wpdb->last_error . ')';
		}
		$fair_e2e_as_errors[] = array(
			'step'    => $step,
			'id'      => $id,
			'message' => $message,
		);
	}
};

/**
 * Positive integer IDs of one payload key.
 *
 * @param string $key Payload key.
 * @return int[]
 */
$fair_e2e_as_ids = static function ( $key ) use ( $fair_e2e_as_payload ) {
	return array_values( array_unique( array_filter( array_map( 'intval', (array) ( $fair_e2e_as_payload[ $key ] ?? array() ) ) ) ) );
};

/**
 * Placeholders for a list.
 *
 * @param array  $values Values, not empty.
 * @param string $token `%d` or `%s`.
 * @return string
 */
$fair_e2e_as_in = static function ( array $values, $token = '%d' ) {
	return implode( ', ', array_fill( 0, count( $values ), $token ) );
};

/**
 * IDs of the given rows that still exist, or a message on a query error.
 *
 * @param string $table  Table name.
 * @param string $column Column the IDs are matched against.
 * @param int[]  $ids    IDs, not empty.
 * @return int[]|string
 */
$fair_e2e_as_remaining = static function ( $table, $column, array $ids ) use ( $fair_e2e_as_in ) {
	global $wpdb;

	$placeholders = $fair_e2e_as_in( $ids );
	$found        = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT %i FROM %i WHERE %i IN ({$placeholders})",
			array_merge( array( $column, $table, $column ), $ids )
		)
	);
	return '' !== $wpdb->last_error ? 'query failed' : array_map( 'intval', $found );
};

$fair_e2e_as_dates_table = $wpdb->prefix . 'fair_event_dates';
$fair_e2e_as_cron        = (array) ( $fair_e2e_as_payload['cron'] ?? array() );

// Scheduled sends of the removed and restored reports first, so nothing
// fires while the rest is torn down.
if ( $fair_e2e_as_cron ) {
	$fair_e2e_as_run(
		'unschedule events',
		null,
		static function () use ( $fair_e2e_as_cron, $fair_e2e_as_events ) {
			$events = $fair_e2e_as_events( (string) $fair_e2e_as_cron['hook'], (array) ( $fair_e2e_as_cron['remove_keys'] ?? array() ) );
			foreach ( $events as $event ) {
				wp_unschedule_event( $event['timestamp'], (string) $fair_e2e_as_cron['hook'], $event['args'] );
			}
			return true;
		}
	);
}

// Event dates: generated occurrences first, so each fires its own deletion
// hook instead of disappearing in its master's cascade.
$fair_e2e_as_event_dates = $fair_e2e_as_ids( 'event_dates' );
if ( $fair_e2e_as_event_dates ) {
	$fair_e2e_as_placeholders = $fair_e2e_as_in( $fair_e2e_as_event_dates );
	$fair_e2e_as_generated    = array_map(
		'intval',
		$wpdb->get_col(
			$wpdb->prepare(
				"SELECT id FROM %i WHERE occurrence_type = %s AND id IN ({$fair_e2e_as_placeholders})",
				array_merge( array( $fair_e2e_as_dates_table, 'generated' ), $fair_e2e_as_event_dates )
			)
		)
	);
	$fair_e2e_as_event_dates  = array_merge(
		array_values( array_intersect( $fair_e2e_as_event_dates, $fair_e2e_as_generated ) ),
		array_values( array_diff( $fair_e2e_as_event_dates, $fair_e2e_as_generated ) )
	);
}
foreach ( $fair_e2e_as_event_dates as $fair_e2e_as_id ) {
	$fair_e2e_as_run(
		'delete event date',
		$fair_e2e_as_id,
		static function () use ( $fair_e2e_as_id ) {
			// A row already gone still fires the hook, clearing any links left.
			return EventDates::delete_by_id( $fair_e2e_as_id ) ? true : 'delete_by_id returned false';
		}
	);
}

// A new fair_event post gets an undated event date of its own, which its
// deletion only unlinks.
foreach ( $fair_e2e_as_ids( 'posts' ) as $fair_e2e_as_id ) {
	$fair_e2e_as_run(
		'delete post placeholder date',
		$fair_e2e_as_id,
		static function () use ( $fair_e2e_as_id, $fair_e2e_as_dates_table ) {
			global $wpdb;

			$placeholders = $wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE event_id = %d AND start_date IS NULL AND occurrence_type = %s',
					$fair_e2e_as_dates_table,
					$fair_e2e_as_id,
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
	$fair_e2e_as_run(
		'delete post',
		$fair_e2e_as_id,
		static function () use ( $fair_e2e_as_id ) {
			if ( ! get_post( $fair_e2e_as_id ) ) {
				return true;
			}
			return wp_delete_post( $fair_e2e_as_id, true ) ? true : 'WordPress refused the deletion';
		}
	);
}

// Signups by ID only: unrelated rows may share the fixture's email.
foreach ( $fair_e2e_as_ids( 'signups' ) as $fair_e2e_as_id ) {
	$fair_e2e_as_run(
		'delete signup',
		$fair_e2e_as_id,
		static function () use ( $fair_e2e_as_id ) {
			global $wpdb;

			$deleted = $wpdb->delete( $wpdb->prefix . 'fair_events_signups', array( 'id' => $fair_e2e_as_id ), array( '%d' ) );
			return false === $deleted ? 'delete failed' : true;
		}
	);
}

foreach ( $fair_e2e_as_ids( 'users' ) as $fair_e2e_as_id ) {
	$fair_e2e_as_run(
		'delete user',
		$fair_e2e_as_id,
		static function () use ( $fair_e2e_as_id ) {
			if ( ! get_userdata( $fair_e2e_as_id ) ) {
				return true;
			}
			return wp_delete_user( $fair_e2e_as_id, 1 ) ? true : 'wp_delete_user returned false';
		}
	);
}

$fair_e2e_as_deliveries = (array) ( $fair_e2e_as_payload['deliveries'] ?? array() );
if ( $fair_e2e_as_deliveries && ! empty( $fair_e2e_as_deliveries['config_ids'] ) && ! empty( $fair_e2e_as_deliveries['providers'] ) ) {
	$fair_e2e_as_run(
		'delete deliveries',
		null,
		static function () use ( $fair_e2e_as_deliveries, $fair_e2e_as_in ) {
			global $wpdb;

			$configs   = array_map( 'strval', $fair_e2e_as_deliveries['config_ids'] );
			$providers = array_map( 'strval', $fair_e2e_as_deliveries['providers'] );
			$in_config = $fair_e2e_as_in( $configs, '%s' );
			$in_prov   = $fair_e2e_as_in( $providers, '%s' );
			$wpdb->query(
				$wpdb->prepare(
					"DELETE FROM %i WHERE id > %d AND config_id IN ({$in_config}) AND provider IN ({$in_prov})",
					array_merge(
						array( $wpdb->prefix . (string) $fair_e2e_as_deliveries['table_suffix'], (int) $fair_e2e_as_deliveries['after_id'] ),
						$configs,
						$providers
					)
				)
			);
			return '' === $wpdb->last_error ? true : 'delete failed';
		}
	);
}

foreach ( (array) ( $fair_e2e_as_payload['user_meta'] ?? array() ) as $fair_e2e_as_item ) {
	$fair_e2e_as_run(
		'restore user meta',
		(string) ( $fair_e2e_as_item['key'] ?? '' ),
		static function () use ( $fair_e2e_as_item ) {
			$user = (int) ( $fair_e2e_as_item['user'] ?? 0 );
			$key  = (string) ( $fair_e2e_as_item['key'] ?? '' );
			if ( ! $user || ! get_userdata( $user ) ) {
				return 'unknown user';
			}
			delete_user_meta( $user, $key );
			if ( ! empty( $fair_e2e_as_item['exists'] ) ) {
				add_user_meta( $user, $key, $fair_e2e_as_item['value'], true );
			}
			return metadata_exists( 'user', $user, $key ) === ! empty( $fair_e2e_as_item['exists'] ) ? true : 'state differs from the snapshot';
		}
	);
}

foreach ( (array) ( $fair_e2e_as_payload['transients'] ?? array() ) as $fair_e2e_as_name => $fair_e2e_as_state ) {
	$fair_e2e_as_run(
		'restore transient',
		(string) $fair_e2e_as_name,
		static function () use ( $fair_e2e_as_name, $fair_e2e_as_state ) {
			delete_transient( (string) $fair_e2e_as_name );
			if ( ! empty( $fair_e2e_as_state['exists'] ) ) {
				set_transient( (string) $fair_e2e_as_name, $fair_e2e_as_state['value'], (int) ( $fair_e2e_as_state['ttl'] ?? 0 ) );
			}
			return ( false !== get_transient( (string) $fair_e2e_as_name ) ) === ! empty( $fair_e2e_as_state['exists'] ) ? true : 'state differs from the snapshot';
		}
	);
}

// Deleted then added, so a sanitizer cannot merge the stored value with the
// one being restored.
foreach ( (array) ( $fair_e2e_as_payload['options'] ?? array() ) as $fair_e2e_as_name => $fair_e2e_as_state ) {
	$fair_e2e_as_run(
		'restore option',
		(string) $fair_e2e_as_name,
		static function () use ( $fair_e2e_as_name, $fair_e2e_as_state, $fair_e2e_as_autoload ) {
			$name    = (string) $fair_e2e_as_name;
			$missing = new stdClass();
			delete_option( $name );
			if ( ! empty( $fair_e2e_as_state['exists'] ) ) {
				$autoload = isset( $fair_e2e_as_state['autoload'] ) ? (string) $fair_e2e_as_state['autoload'] : 'yes';
				add_option( $name, $fair_e2e_as_state['value'], '', $autoload );
			}
			$stored = get_option( $name, $missing );
			if ( empty( $fair_e2e_as_state['exists'] ) ) {
				return $stored === $missing ? true : 'still present';
			}
			if ( $stored === $missing ) {
				return 'not restored';
			}
			return wp_json_encode( $stored ) === wp_json_encode( $fair_e2e_as_state['value'] ) ? true : 'value differs from the snapshot';
		}
	);
}

// Last, after the options the reports read are back.
foreach ( (array) ( $fair_e2e_as_cron['restore'] ?? array() ) as $fair_e2e_as_event ) {
	$fair_e2e_as_run(
		'restore event',
		(string) ( $fair_e2e_as_event['args'][1] ?? '' ),
		static function () use ( $fair_e2e_as_cron, $fair_e2e_as_event ) {
			$hook = (string) $fair_e2e_as_cron['hook'];
			$args = (array) $fair_e2e_as_event['args'];
			if ( wp_next_scheduled( $hook, $args ) ) {
				return true;
			}
			return false === wp_schedule_single_event( (int) $fair_e2e_as_event['timestamp'], $hook, $args ) ? 'scheduling failed' : true;
		}
	);
}

// Verify: the lifecycle hooks report nothing back, so check the tables.
$fair_e2e_as_checks = array();
if ( $fair_e2e_as_ids( 'event_dates' ) ) {
	$fair_e2e_as_checks[] = array( 'event dates', $fair_e2e_as_dates_table, 'id', $fair_e2e_as_ids( 'event_dates' ) );
	$fair_e2e_as_checks[] = array( 'generated occurrences', $fair_e2e_as_dates_table, 'master_id', $fair_e2e_as_ids( 'event_dates' ) );
}
if ( $fair_e2e_as_ids( 'posts' ) ) {
	$fair_e2e_as_checks[] = array( 'posts', $wpdb->posts, 'ID', $fair_e2e_as_ids( 'posts' ) );
	$fair_e2e_as_checks[] = array( 'post event dates', $fair_e2e_as_dates_table, 'event_id', $fair_e2e_as_ids( 'posts' ) );
}
if ( $fair_e2e_as_ids( 'signups' ) ) {
	$fair_e2e_as_checks[] = array( 'signups', $wpdb->prefix . 'fair_events_signups', 'id', $fair_e2e_as_ids( 'signups' ) );
}
if ( $fair_e2e_as_ids( 'users' ) ) {
	$fair_e2e_as_checks[] = array( 'users', $wpdb->users, 'ID', $fair_e2e_as_ids( 'users' ) );
}
foreach ( $fair_e2e_as_checks as $fair_e2e_as_check ) {
	list( $fair_e2e_as_label, $fair_e2e_as_table, $fair_e2e_as_column, $fair_e2e_as_check_ids ) = $fair_e2e_as_check;
	$fair_e2e_as_run(
		'verify ' . $fair_e2e_as_label,
		null,
		static function () use ( $fair_e2e_as_remaining, $fair_e2e_as_table, $fair_e2e_as_column, $fair_e2e_as_check_ids ) {
			$remaining = $fair_e2e_as_remaining( $fair_e2e_as_table, $fair_e2e_as_column, $fair_e2e_as_check_ids );
			if ( is_string( $remaining ) ) {
				return $remaining;
			}
			return $remaining ? 'still present: ' . implode( ', ', array_unique( $remaining ) ) : true;
		}
	);
}
if ( $fair_e2e_as_cron ) {
	$fair_e2e_as_run(
		'verify scheduled events',
		null,
		static function () use ( $fair_e2e_as_cron, $fair_e2e_as_events ) {
			$hook   = (string) $fair_e2e_as_cron['hook'];
			$keys   = array_merge( (array) ( $fair_e2e_as_cron['remove_keys'] ?? array() ), (array) ( $fair_e2e_as_cron['restore_keys'] ?? array() ) );
			$found  = $fair_e2e_as_events( $hook, $keys );
			$expect = (array) ( $fair_e2e_as_cron['restore'] ?? array() );
			$norm   = static function ( array $events ) {
				$flat = array_map(
					static function ( $event ) {
						return wp_json_encode( array( (int) $event['timestamp'], array_values( (array) $event['args'] ) ) );
					},
					$events
				);
				sort( $flat );
				return $flat;
			};
			return $norm( $found ) === $norm( $expect ) ? true : 'scheduled events differ from the snapshot';
		}
	);
}

// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

echo 'E2E_API_SPEC_TEARDOWN:' . wp_json_encode( array( 'errors' => $fair_e2e_as_errors ) ) . "\n";
