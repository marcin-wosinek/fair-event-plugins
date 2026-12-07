/**
 * Teardown of the records an event-team E2E spec creates: the event date,
 * a team member profile with its memberships, a user and the attachments
 * whose title contains a marker. Each step tolerates a record that was
 * never created or is already gone.
 */

import { wpCli } from './wp-cli.js';

/**
 * Remove the records of an event-team spec.
 *
 * @param {Object} fixtures
 * @param {number} [fixtures.eventDateId]      Event date ID.
 * @param {number} [fixtures.memberId]         Team member ID.
 * @param {number} [fixtures.userId]           User ID.
 * @param {string} [fixtures.attachmentMarker] Text in the attachments' titles.
 */
export function removeEventTeamFixtures( {
	eventDateId,
	memberId,
	userId,
	attachmentMarker,
} ) {
	const evalPhp = ( php ) =>
		wpCli( `eval '${ php }'`, { allowFailure: true } );

	if ( eventDateId ) {
		evalPhp(
			`FairEvents\\Models\\EventDates::delete_by_id( ${ Number( eventDateId ) } );`
		);
	}
	if ( memberId ) {
		const id = Number( memberId );
		evalPhp(
			`global $wpdb; foreach ( array( "fair_events_team_memberships" => "member_id", "fair_events_team_members" => "id" ) as $table => $column ) { $wpdb->delete( $wpdb->prefix . $table, array( $column => ${ id } ) ); }`
		);
	}
	if ( userId ) {
		wpCli( `user delete ${ Number( userId ) } --yes`, {
			allowFailure: true,
		} );
	}
	if ( attachmentMarker ) {
		evalPhp(
			`foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "s" => "${ attachmentMarker }", "fields" => "ids", "posts_per_page" => -1 ) ) as $id ) { wp_delete_attachment( $id, true ); }`
		);
	}
}
