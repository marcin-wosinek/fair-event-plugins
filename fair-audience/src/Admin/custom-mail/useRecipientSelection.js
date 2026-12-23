/**
 * WordPress dependencies
 */
import { useState } from '@wordpress/element';

/**
 * Whether the server would deliver to this recipient at all.
 *
 * @param {Object} recipient Recipient row from the preview endpoint.
 * @return {boolean} True when the recipient has an address and consent.
 */
export function isEligible( recipient ) {
	return recipient.has_valid_email && ! recipient.would_skip_marketing;
}

const getId = ( recipient ) => recipient.participant_id;

/**
 * Who of the previewed recipients the email goes to.
 *
 * Everyone eligible is included unless the organizer excluded them, so only
 * the exclusions are stored: people a refreshed preview adds are included,
 * and people it keeps stay excluded. The receiving list and the exclusions
 * sent to the server both come from that one set.
 *
 * `selection` is what `MultiParticipantSelector` needs to show the included
 * people as checked; it offers no bulk changes, so `showSelectAll` can't be
 * used with it.
 *
 * @param {Array} recipients Recipient rows of the current preview.
 * @return {Object} `selection`, `receiving` (rows), `excludedIds` (Set),
 *                  `retainExclusions( rows )` and `reset()`.
 */
export function useRecipientSelection( recipients ) {
	const [ search, setSearch ] = useState( '' );
	const [ excludedIds, setExcludedIds ] = useState( () => new Set() );

	const receiving = recipients.filter(
		( recipient ) =>
			isEligible( recipient ) && ! excludedIds.has( getId( recipient ) )
	);
	const receivingIds = new Set( receiving.map( getId ) );

	const toggle = ( recipient ) =>
		setExcludedIds( ( current ) => {
			const next = new Set( current );
			const id = getId( recipient );
			if ( ! next.delete( id ) ) {
				next.add( id );
			}
			return next;
		} );

	return {
		selection: {
			search,
			setSearch,
			selectedIds: receivingIds,
			selectedItems: receiving,
			getId,
			isSelected: ( id ) => receivingIds.has( id ),
			toggle,
		},
		receiving,
		excludedIds,
		// Exclusions only apply to people still on the list.
		retainExclusions: ( rows ) => {
			const ids = new Set( rows.map( getId ) );
			setExcludedIds(
				( current ) =>
					new Set( [ ...current ].filter( ( id ) => ids.has( id ) ) )
			);
		},
		reset: () => {
			setSearch( '' );
			setExcludedIds( new Set() );
		},
	};
}
