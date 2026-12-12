/**
 * Marketing design review - pure helpers for the Marketing tab (#2631).
 *
 * @package FairEventsExperimental
 */

export const reviewsPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/marketing-reviews`;

/**
 * Feedback keyed by asset ID.
 *
 * @param {Object|null} data Organizer view from the API.
 * @return {Object} `{ [assetId]: { comments, reactions } }`.
 */
export function feedbackByAsset( data ) {
	const out = {};
	( data?.feedback || [] ).forEach( ( entry ) => {
		out[ entry.asset_id ] = {
			comments: entry.comments || [],
			reactions: entry.reactions || [],
		};
	} );
	return out;
}

/**
 * Add or remove an ID from a selection, keeping the order of first choice.
 *
 * @param {number[]} selected Selected IDs.
 * @param {number}   id       ID.
 * @param {boolean}  checked  Whether it is now selected.
 * @return {number[]} Selection.
 */
export function toggleId( selected, id, checked ) {
	const without = selected.filter( ( other ) => other !== id );
	return checked ? [ ...without, id ] : without;
}

/**
 * Why a request cannot be sent yet, or null when it can.
 *
 * @param {Object} request  `{ assetIds, memberIds }`.
 * @param {Object} messages `{ assets, members }` translated reasons.
 * @return {string|null} Reason.
 */
export function requestBlocker( request, messages ) {
	if ( request.assetIds.length === 0 ) {
		return messages.assets;
	}
	if ( request.memberIds.length === 0 ) {
		return messages.members;
	}
	return null;
}

/**
 * A team member's name.
 *
 * @param {Object|null} member `{ name, surname }`.
 * @return {string} Name.
 */
export function personName( member ) {
	return [ member?.name, member?.surname ]
		.filter( ( part ) => part && part.trim() )
		.join( ' ' );
}

/**
 * Asset IDs that are part of any request.
 *
 * @param {Object|null} data Organizer view.
 * @return {Set<number>} IDs.
 */
export function requestedAssetIds( data ) {
	const ids = new Set();
	( data?.reviews || [] ).forEach( ( review ) =>
		review.asset_ids.forEach( ( id ) => ids.add( id ) )
	);
	return ids;
}

/**
 * Approvals and rejections among an asset version's verdicts. Stored
 * reactions predate the wording (#2744): `love` counts as an approval and
 * `dislike` as a rejection.
 *
 * @param {Object[]} reactions `{ reaction }` rows.
 * @return {Object} `{ approve, reject }`.
 */
export function verdictCounts( reactions ) {
	const counts = { approve: 0, reject: 0 };
	( reactions || [] ).forEach( ( { reaction } ) => {
		if ( 'love' === reaction ) {
			counts.approve++;
		} else if ( 'dislike' === reaction ) {
			counts.reject++;
		}
	} );
	return counts;
}
