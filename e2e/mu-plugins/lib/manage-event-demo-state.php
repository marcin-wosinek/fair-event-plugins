<?php
/**
 * Site settings of a Manage Event screenshot run, and how to put them back
 * (#2816).
 *
 * The originals are stored in one option of the target site before the first
 * change, so the record always belongs to that site and is still there after
 * the run was killed. It is removed only once the demo is gone and every
 * setting is back. A value that was absent is recorded as null and made
 * absent again.
 *
 * Loaded by scripts/manage-event-demo.php.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- Reads and restores exact option rows, bypassing sanitizers.
 */

defined( 'ABSPATH' ) || exit;

const FAIR_E2E_DEMO_RECOVERY = 'fair_e2e_manage_event_demo_recovery';
const FAIR_E2E_DEMO_LOCK     = 'fair_e2e_manage_event_demo';

/**
 * Feature bundles every conditional tab and Overview section needs.
 */
const FAIR_E2E_DEMO_FEATURES = array(
	'fair_events_features'                => array( 'ticketing' ),
	'fair_events_experimental_features'   => array( 'ticketing', 'mailings', 'marketing-assets', 'organizers', 'team-members', 'event-images' ),
	'fair_audience_experimental_features' => array( 'groups', 'manage-event-ext' ),
);

/**
 * Experimental bundles that add Marketing and the optional Overview sections.
 */
const FAIR_E2E_DEMO_OPTIONAL_FEATURES = array( 'marketing-assets', 'organizers', 'team-members', 'event-images' );

/**
 * Wait for any other call of the fixture. A signal can end the WP-CLI client
 * while its PHP process keeps running in the container; cleanup must not
 * start before that process is done.
 *
 * @return void
 */
function fair_e2e_demo_lock() {
	global $wpdb;

	if ( 1 !== (int) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK( %s, %d )', FAIR_E2E_DEMO_LOCK . '_' . $wpdb->prefix, 120 ) ) ) {
		WP_CLI::error( 'Another Manage Event demo command is still running.' );
	}
}

/**
 * The stored row of an option, or null when there is none.
 *
 * @param string $name Option name.
 * @return array{value: string, autoload: string}|null
 */
function fair_e2e_demo_option_row( $name ) {
	global $wpdb;

	$row = $wpdb->get_row( $wpdb->prepare( 'SELECT option_value, autoload FROM %i WHERE option_name = %s', $wpdb->options, $name ) );

	return $row ? array(
		'value'    => (string) $row->option_value,
		'autoload' => (string) $row->autoload,
	) : null;
}

/**
 * The record of an unfinished run, or null.
 *
 * @return array|null
 */
function fair_e2e_demo_recovery() {
	$record = get_option( FAIR_E2E_DEMO_RECOVERY, null );

	return is_array( $record ) ? $record : null;
}

/**
 * Store the original settings, then switch the site to what the run needs.
 *
 * @param string $login Administrator the screenshots are taken as.
 * @return void
 */
function fair_e2e_demo_apply_settings( $login ) {
	$user = get_user_by( 'login', $login );
	if ( ! $user ) {
		WP_CLI::error( 'Unknown administrator: ' . $login );
	}

	$options = array();
	foreach ( array_merge( array_keys( FAIR_E2E_DEMO_FEATURES ), array( 'WPLANG', 'show_avatars', 'fair_e2e_block_external_http' ) ) as $name ) {
		$options[ $name ] = fair_e2e_demo_option_row( $name );
	}
	$record = array(
		'site'             => home_url(),
		'options'          => $options,
		'userId'           => (int) $user->ID,
		'userLocales'      => get_user_meta( $user->ID, 'locale', false ),
		'settingsRestored' => false,
	);
	if ( ! add_option( FAIR_E2E_DEMO_RECOVERY, $record, '', false ) ) {
		WP_CLI::error( 'The original settings could not be stored; nothing was changed.' );
	}

	foreach ( FAIR_E2E_DEMO_FEATURES as $name => $bundles ) {
		fair_e2e_demo_switch_bundles( $name, $bundles, true );
	}
	update_option( 'WPLANG', '' );
	update_user_meta( $user->ID, 'locale', '' );
	update_option( 'fair_e2e_block_external_http', '1' );
	// Avatars come from Gravatar, which the run must not contact.
	update_option( 'show_avatars', '0' );
}

/**
 * Turn bundles of one plugin on or off, keeping its other bundles.
 *
 * @param string   $name    Features option.
 * @param string[] $bundles Bundle keys.
 * @param bool     $enabled On or off.
 * @return void
 */
function fair_e2e_demo_switch_bundles( $name, array $bundles, $enabled ) {
	$features = get_option( $name, array() );
	$features = is_array( $features ) ? $features : array();

	update_option( $name, array_merge( $features, array_fill_keys( $bundles, $enabled ) ) );
}

/**
 * Put every recorded setting back exactly as it was stored.
 *
 * @param array $record Recovery record.
 * @return void
 * @throws RuntimeException When a setting could not be restored.
 */
function fair_e2e_demo_restore_settings( array $record ) {
	global $wpdb;

	foreach ( $record['options'] as $name => $row ) {
		if ( null === $row ) {
			$wpdb->delete( $wpdb->options, array( 'option_name' => $name ) );
		} else {
			$wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (option_name, option_value, autoload) VALUES (%s, %s, %s) ON DUPLICATE KEY UPDATE option_value = VALUES(option_value), autoload = VALUES(autoload)',
					$wpdb->options,
					$name,
					$row['value'],
					$row['autoload']
				)
			);
		}
		wp_cache_delete( $name, 'options' );
		if ( fair_e2e_demo_option_row( $name ) !== $row ) {
			throw new RuntimeException( 'The option ' . esc_html( $name ) . ' was not restored.' );
		}
	}
	wp_cache_delete( 'alloptions', 'options' );
	wp_cache_delete( 'notoptions', 'options' );

	delete_user_meta( $record['userId'], 'locale' );
	foreach ( $record['userLocales'] as $locale ) {
		add_user_meta( $record['userId'], 'locale', $locale );
	}
	if ( get_user_meta( $record['userId'], 'locale', false ) !== $record['userLocales'] ) {
		throw new RuntimeException( 'The administrator locale was not restored.' );
	}

	// Derived from the features: WordPress rebuilds it on the next request.
	delete_option( 'rewrite_rules' );
}

/**
 * Remove the demo and restore the settings of a started run. Both are tried
 * even when one fails; the record stays until both succeeded, so the next
 * call retries. Settings already restored are not written again.
 *
 * @return array<string,mixed>|null Removed row counts, or null when no run was started.
 * @throws RuntimeException When something is left to recover.
 */
function fair_e2e_demo_finish() {
	$record = fair_e2e_demo_recovery();
	if ( null === $record ) {
		return null;
	}

	$errors  = array();
	$removed = array();
	try {
		$removed = fair_e2e_demo_cleanup();
	} catch ( \Throwable $e ) {
		$errors[] = $e->getMessage();
	}
	if ( ! $record['settingsRestored'] ) {
		try {
			fair_e2e_demo_restore_settings( $record );
			$record['settingsRestored'] = true;
			update_option( FAIR_E2E_DEMO_RECOVERY, $record, false );
		} catch ( \Throwable $e ) {
			$errors[] = $e->getMessage();
		}
	}
	if ( $errors ) {
		throw new RuntimeException( esc_html( implode( ' ', $errors ) ) );
	}

	delete_option( FAIR_E2E_DEMO_RECOVERY );

	return $removed;
}
