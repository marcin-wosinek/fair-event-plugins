/**
 * Marketing feedback requests - pure helpers for the Marketing tab (#2631,
 * revisions since #2733).
 *
 * @package FairEventsExperimental
 */

export const reviewsPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/marketing-reviews`;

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
 * @param {Object} request  `{ revisionIds, memberIds }`.
 * @param {Object} messages `{ revisions, members }` translated reasons.
 * @return {string|null} Reason.
 */
export function requestBlocker( request, messages ) {
	if ( request.revisionIds.length === 0 ) {
		return messages.revisions;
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
 * Every revision of the date's deliverables as a review request names it,
 * and those a new request offers: the latest revision of each alternative.
 *
 * @param {Object[]} deliverables Deliverables from the workflow API.
 * @param {Function} label        `( deliverable, alternative, index, revision ) => string`.
 * @return {Object} `{ items, names }`, each `[ { id, label, thumb } ]`.
 */
export function reviewableRevisions( deliverables, label ) {
	const items = [];
	const names = [];
	( deliverables || [] ).forEach( ( deliverable ) =>
		( deliverable.alternatives || [] ).forEach( ( alternative, index ) => {
			const revisions = alternative.revisions || [];
			revisions.forEach( ( revision, position ) => {
				const thumb = ( revision.media || [] ).find(
					( item ) =>
						[ 'image', 'frame', 'still' ].includes( item.role ) &&
						item.file?.available
				);
				const entry = {
					id: revision.id,
					label: label( deliverable, alternative, index, revision ),
					thumb: thumb ? thumb.file.url : null,
				};
				names.push( entry );
				if ( position === revisions.length - 1 ) {
					items.push( entry );
				}
			} );
		} )
	);
	return { items, names };
}
