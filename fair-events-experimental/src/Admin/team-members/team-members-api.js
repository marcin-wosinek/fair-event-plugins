/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';

/**
 * List every team member profile, by name.
 *
 * @return {Promise<Object[]>} Profiles.
 */
export function loadTeamMembers() {
	return apiFetch( { path: '/fair-events/v1/team-members' } );
}

/**
 * Read one profile with the events it is linked to.
 *
 * @param {number} id Profile ID.
 * @return {Promise<Object>} Profile with `events`.
 */
export function loadTeamMember( id ) {
	return apiFetch( { path: `/fair-events/v1/team-members/${ id }` } );
}

/**
 * Create a profile.
 *
 * @param {Object} data Profile fields.
 * @return {Promise<Object>} The created profile.
 */
export function createTeamMember( data ) {
	return apiFetch( {
		path: '/fair-events/v1/team-members',
		method: 'POST',
		data,
	} );
}

/**
 * Update a profile's fields.
 *
 * @param {number} id   Profile ID.
 * @param {Object} data Profile fields.
 * @return {Promise<Object>} The updated profile.
 */
export function updateTeamMember( id, data ) {
	return apiFetch( {
		path: `/fair-events/v1/team-members/${ id }`,
		method: 'PUT',
		data,
	} );
}

/**
 * Delete a profile that no event links to.
 *
 * @param {number} id Profile ID.
 * @return {Promise<Object>} `{ deleted, id }`.
 */
export function deleteTeamMember( id ) {
	return apiFetch( {
		path: `/fair-events/v1/team-members/${ id }`,
		method: 'DELETE',
	} );
}

/**
 * Preview URL of a Media Library image.
 *
 * @param {number} attachmentId Attachment ID.
 * @return {Promise<string|null>} Its URL, or null when it can't be read
 *                                (deleted, trashed or not an attachment).
 */
export function loadAttachmentUrl( attachmentId ) {
	return apiFetch( { path: `/wp/v2/media/${ attachmentId }` } )
		.then( ( media ) => media?.source_url || null )
		.catch( () => null );
}

/**
 * Read a member's private preferences link and chosen channels.
 *
 * @param {number} id Profile ID.
 * @return {Promise<Object>} Link.
 */
export function loadPreferencesLink( id ) {
	return apiFetch( {
		path: `/fair-events/v1/team-members/${ id }/preferences-link`,
	} );
}

/**
 * Create a member's private preferences link.
 *
 * @param {number}  id      Profile ID.
 * @param {boolean} replace Whether to replace a link that still works.
 * @return {Promise<Object>} The new link.
 */
export function issuePreferencesLink( id, replace ) {
	return apiFetch( {
		path: `/fair-events/v1/team-members/${ id }/preferences-link`,
		method: 'POST',
		data: { replace },
	} );
}
