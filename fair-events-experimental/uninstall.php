<?php
/**
 * Fair Events Experimental uninstall.
 *
 * Removes only the marker added to keep requests free of missing-option
 * queries (#2525): the team members version of a site that never installed
 * the team tables. A site with team tables keeps its version, profiles and
 * assignments, like every other table and option.
 *
 * @package FairEventsExperimental
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

/**
 * Delete this plugin's marker on the current site.
 *
 * @return void
 */
function fair_events_experimental_uninstall_site() {
	// Same as TeamMemberRepository::DB_VERSION_OPTION and ::NOT_INSTALLED; the plugin isn't loaded here.
	if ( '0' === (string) get_option( 'fair_events_experimental_team_members_db_version', '' ) ) {
		delete_option( 'fair_events_experimental_team_members_db_version' );
	}
}

if ( is_multisite() ) {
	foreach ( get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	) as $fair_events_experimental_site_id ) {
		switch_to_blog( $fair_events_experimental_site_id );
		fair_events_experimental_uninstall_site();
		restore_current_blog();
	}
} else {
	fair_events_experimental_uninstall_site();
}
