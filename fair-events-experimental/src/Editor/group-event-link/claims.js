/**
 * Which Group claims each event link target in the edited article (#2507).
 *
 * A target is one schedule item or team member of an event. Each target may
 * be linked from one Group per article. The claimant is tracked by block
 * client ID during the editor session, so a duplicated or pasted copy never
 * takes the claim from the original, wherever it lands in the document.
 */

export const ATTRIBUTE = 'fairEventsExperimentalEventLink';

export const TYPE_SCHEDULE = 'schedule';
export const TYPE_TEAM = 'team';

/**
 * Normalize a stored link attribute.
 *
 * @param {*} value Attribute value.
 * @return {{eventId: number, type: string, id: number}|null} The link, or null when absent or malformed.
 */
export function readLink( value ) {
	if ( ! value || 'object' !== typeof value ) {
		return null;
	}
	const eventId = Number( value.eventId );
	const id = Number( value.id );
	if (
		! Number.isInteger( eventId ) ||
		eventId <= 0 ||
		! Number.isInteger( id ) ||
		id <= 0 ||
		( TYPE_SCHEDULE !== value.type && TYPE_TEAM !== value.type )
	) {
		return null;
	}
	return { eventId, type: value.type, id };
}

/**
 * Claim key of a link: scoped by event, target type and target ID, so equal
 * numeric IDs of a schedule item and a team member stay distinct.
 *
 * @param {{eventId: number, type: string, id: number}|null} link Link.
 * @return {string|null} Key, or null without a link.
 */
export function linkKey( link ) {
	return link ? `${ link.eventId }:${ link.type }:${ link.id }` : null;
}

/**
 * Walk a block tree in document order, nested blocks included.
 *
 * @param {Object[]} blocks Blocks from the block editor store.
 * @return {{allIds: string[], groups: {clientId: string, key: string}[]}} Every client ID, and the linked Groups.
 */
export function collectLinkedGroups( blocks ) {
	const allIds = [];
	const groups = [];
	const visit = ( list ) => {
		for ( const block of list || [] ) {
			allIds.push( block.clientId );
			if ( 'core/group' === block.name ) {
				const key = linkKey(
					readLink( block.attributes?.[ ATTRIBUTE ] )
				);
				if ( key ) {
					groups.push( { clientId: block.clientId, key } );
				}
			}
			visit( block.innerBlocks );
		}
	};
	visit( blocks );
	return { allIds, groups };
}

/**
 * Reconcile claims with the current block tree.
 *
 * - A claimant that is still present and still has the same link keeps it.
 * - A Group that appeared since the previous pass (duplicate, paste) and
 *   links an already claimed target is returned in `toClear`: its link is
 *   removed and the original keeps the claim.
 * - On a fresh tree (the article was loaded or reset, so none of the
 *   previously known blocks remain), the first Group in document order
 *   claims each target and later ones stay as they are, flagged as
 *   duplicates for the editor to repair. Loading never changes content.
 * - A target whose claimant is gone goes to the first remaining Group that
 *   links it.
 *
 * @param {Object}                previous          Previous pass.
 * @param {Object<string,string>} previous.claims   Claim key → client ID.
 * @param {Set<string>}           previous.knownIds Client IDs present in the previous pass.
 * @param {Object[]}              blocks            Current block tree.
 * @return {{claims: Object<string,string>, knownIds: Set<string>, toClear: string[]}} Next pass.
 */
export function reconcileClaims( previous, blocks ) {
	const { allIds, groups } = collectLinkedGroups( blocks );
	const present = new Set( allIds );
	const knownIds = previous.knownIds || new Set();
	const isFresh =
		0 === knownIds.size || ! allIds.some( ( id ) => knownIds.has( id ) );

	const keyOf = new Map( groups.map( ( g ) => [ g.clientId, g.key ] ) );
	const claims = {};
	if ( ! isFresh ) {
		for ( const [ key, clientId ] of Object.entries(
			previous.claims || {}
		) ) {
			if ( present.has( clientId ) && keyOf.get( clientId ) === key ) {
				claims[ key ] = clientId;
			}
		}
	}

	const toClear = [];
	for ( const { clientId, key } of groups ) {
		const claimant = claims[ key ];
		if ( claimant === clientId ) {
			continue;
		}
		if ( claimant ) {
			if ( ! isFresh && ! knownIds.has( clientId ) ) {
				toClear.push( clientId );
			}
			continue;
		}
		claims[ key ] = clientId;
	}

	return { claims, knownIds: present, toClear };
}

/**
 * Whether two claim maps are equal.
 *
 * @param {Object<string,string>} a Claims.
 * @param {Object<string,string>} b Claims.
 * @return {boolean} Equal.
 */
export function sameClaims( a, b ) {
	const aKeys = Object.keys( a );
	if ( aKeys.length !== Object.keys( b ).length ) {
		return false;
	}
	return aKeys.every( ( key ) => a[ key ] === b[ key ] );
}
