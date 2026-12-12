/**
 * Production tab - model helpers
 *
 * @package FairEventsExperimental
 */

/**
 * REST base path of a date's production assets.
 *
 * @param {number} eventDateId Event date ID.
 * @return {string} Path.
 */
export const basePath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/production-assets`;

/**
 * REST path of a date's production review requests.
 *
 * @param {number} eventDateId Event date ID.
 * @return {string} Path.
 */
export const reviewsPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/production-reviews`;

/**
 * The assets a review request can include, as the request card lists
 * them: the video first, then the stills.
 *
 * @param {Object[]} assets Production assets of the date.
 * @return {Object[]} `{ id, label, thumb }`.
 */
export const reviewItems = ( assets ) =>
	( assets || [] ).map( ( asset ) => ( {
		id: asset.id,
		label: asset.title,
		thumb: asset.image?.available ? asset.image.url : null,
	} ) );

/**
 * The asset of a kind, if any.
 *
 * @param {Object[]} assets Assets.
 * @param {string}   kind   `video` or `still`.
 * @return {Object[]} Matching assets.
 */
export const ofKind = ( assets, kind ) =>
	( assets || [] ).filter( ( asset ) => kind === asset.kind );

/**
 * The feedback written on one revision of a video.
 *
 * @param {Object} asset    Video asset with `comments`.
 * @param {Object} revision Revision with `id`.
 * @return {Object[]} Comments.
 */
export const commentsOfRevision = ( asset, revision ) =>
	( asset.comments || [] ).filter(
		( comment ) => comment.revision_id === revision.id
	);

/**
 * The verdicts given on a still (`revision` null) or on one revision of a
 * video. A verdict stays on the revision it was given on (#2744).
 *
 * @param {Object}      asset    Asset with `verdicts`.
 * @param {Object|null} revision Revision with `id`, or null for a still.
 * @return {Object[]} Verdicts.
 */
export const verdictsOf = ( asset, revision ) =>
	( asset.verdicts || [] ).filter(
		( verdict ) =>
			( verdict.revision_id ?? null ) === ( revision?.id ?? null )
	);

/**
 * Approvals and rejections among verdicts.
 *
 * @param {Object[]} verdicts `{ verdict }` rows.
 * @return {Object} `{ approve, reject }`.
 */
export function verdictCounts( verdicts ) {
	const counts = { approve: 0, reject: 0 };
	( verdicts || [] ).forEach( ( { verdict } ) => {
		if ( 'approve' === verdict || 'reject' === verdict ) {
			counts[ verdict ]++;
		}
	} );
	return counts;
}

/**
 * Marketing versions that can become a still: they have a PNG or an SVG
 * source, and are not already production stills.
 *
 * @param {Object[]} versions Marketing assets of the date.
 * @param {Object[]} assets   Production assets.
 * @return {Object[]} Versions to offer.
 */
export function linkableVersions( versions, assets ) {
	const used = new Set(
		( assets || [] )
			.map( ( asset ) => asset.marketing_asset_id )
			.filter( Boolean )
	);
	return ( versions || [] ).filter(
		( version ) =>
			! used.has( version.id ) &&
			( version.attachment_id || version.source_attachment_id )
	);
}

/**
 * Whether a still can be added: it is named and has a PNG, an SVG, or both.
 *
 * @param {Object} form `{ title, png, svg }`; files are File objects or uploaded IDs.
 * @return {boolean} Whether.
 */
export function canAddStill( form ) {
	return '' !== form.title.trim() && !! ( form.png || form.svg );
}

/**
 * Where a failed save left each uploaded file, so a retry does not upload
 * it again: the IDs of the files that already reached the Media Library.
 *
 * @param {Object} uploaded `{ png, svg }` IDs.
 * @param {string} kind     `png` or `svg`.
 * @param {number} id       Attachment ID.
 * @return {Object} Updated record.
 */
export function rememberUpload( uploaded, kind, id ) {
	return { ...uploaded, [ kind ]: id };
}

/**
 * The message of an API error, with its per-field errors.
 *
 * @param {Object} err      Error from apiFetch.
 * @param {string} fallback Message when there is none.
 * @return {string} Message.
 */
export function errorText( err, fallback ) {
	const fields = err?.data?.errors ? Object.values( err.data.errors ) : [];
	if ( fields.length ) {
		return fields.join( ' ' );
	}
	return err?.message || fallback;
}

/**
 * Human-readable file size.
 *
 * @param {number} bytes Bytes.
 * @return {string} Text such as `64 MB`.
 */
export function formatBytes( bytes ) {
	if ( ! bytes ) {
		return '';
	}
	const mb = bytes / ( 1024 * 1024 );
	return mb >= 1
		? `${ Math.round( mb ) } MB`
		: `${ Math.round( bytes / 1024 ) } KB`;
}
