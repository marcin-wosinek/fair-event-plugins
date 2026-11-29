<?php
/**
 * Fair Events uninstall.
 *
 * Removes only the state that is now kept as a preloaded default (#2525):
 * the pause alert incidents, stored even when none is open. Events,
 * settings, history and every other table and option stay, as before.
 *
 * @package FairEvents
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

/**
 * Delete this plugin's preloaded defaults on the current site.
 *
 * @return void
 */
function fair_events_uninstall_site() {
	// Same name as FairEvents\Core\PauseAlert::OPTION; the plugin isn't loaded here.
	delete_option( 'fair_events_pause_alert' );
}

if ( is_multisite() ) {
	foreach ( get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	) as $fair_events_site_id ) {
		switch_to_blog( $fair_events_site_id );
		fair_events_uninstall_site();
		restore_current_blog();
	}
} else {
	fair_events_uninstall_site();
}
