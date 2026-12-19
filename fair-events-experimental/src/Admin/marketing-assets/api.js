/**
 * Marketing Assets admin page - API helpers
 *
 * @package FairEventsExperimental
 */

import apiFetch from '@wordpress/api-fetch';

const BASE = '/fair-events/v1/marketing-occasions';

export const listOccasions = () => apiFetch( { path: BASE } );

export const loadOccasion = ( id ) => apiFetch( { path: `${ BASE }/${ id }` } );

export const createOccasion = ( data ) =>
	apiFetch( { path: BASE, method: 'POST', data } );

export const updateOccasion = ( id, data ) =>
	apiFetch( { path: `${ BASE }/${ id }`, method: 'PUT', data } );

export const deleteOccasion = ( id ) =>
	apiFetch( { path: `${ BASE }/${ id }`, method: 'DELETE' } );

export const listOverviewEvents = () =>
	apiFetch( { path: '/fair-events/v1/marketing-overview/events' } );

export const listPublications = ( page, perPage ) =>
	apiFetch( {
		path: `/fair-events/v1/marketing-publications?page=${ page }&per_page=${ perPage }`,
	} );

export const loadTeamMembers = () =>
	apiFetch( { path: '/fair-events/v1/team-members' } );

/**
 * Multipart body of an asset write. A replacement image travels with the
 * asset's fields, so one request saves both.
 *
 * @param {Object} form Form, `{ label, text, textFormat, imageFile, removeImage }`.
 * @return {FormData} Body.
 */
export function assetBody( form ) {
	const body = new window.FormData();
	body.append( 'label', form.label );
	body.append( 'text', form.text );
	body.append( 'text_format', form.textFormat );
	if ( form.imageFile ) {
		body.append( 'image', form.imageFile );
	} else if ( form.removeImage ) {
		body.append( 'remove_image', '1' );
	}
	return body;
}

export const createAsset = ( occasionId, form ) =>
	apiFetch( {
		path: `${ BASE }/${ occasionId }/assets`,
		method: 'POST',
		body: assetBody( form ),
	} );

// Updates are POSTs: PHP only reads a multipart body on POST.
export const updateAsset = ( occasionId, assetId, form ) =>
	apiFetch( {
		path: `${ BASE }/${ occasionId }/assets/${ assetId }`,
		method: 'POST',
		body: assetBody( form ),
	} );

export const deleteAsset = ( occasionId, assetId ) =>
	apiFetch( {
		path: `${ BASE }/${ occasionId }/assets/${ assetId }`,
		method: 'DELETE',
	} );

/**
 * Fetch an asset's image through the authenticated route.
 *
 * @param {number}  occasionId Occasion ID.
 * @param {number}  assetId    Asset ID.
 * @param {boolean} download   Ask for a download.
 * @return {Promise<Blob>} Image bytes.
 */
export async function fetchImage( occasionId, assetId, download = false ) {
	const response = await apiFetch( {
		path: `${ BASE }/${ occasionId }/assets/${ assetId }/image${
			download ? '?download=1' : ''
		}`,
		parse: false,
	} );
	return response.blob();
}
