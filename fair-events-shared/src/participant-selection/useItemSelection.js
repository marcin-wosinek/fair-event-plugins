/**
 * Search and multiple-selection state for one selector instance.
 */

import { useMemo, useState } from '@wordpress/element';

const defaultGetId = ( item ) => item.id;

/**
 * Search text and selected items, tracked by stable ID.
 *
 * The selection keeps each selected item itself, not only its ID, so its
 * identity stays available after a new search or filter drops it from the
 * shown results.
 *
 * @param {Object}   [options]       Options.
 * @param {Function} [options.getId] Item → stable ID; defaults to `item.id`.
 * @return {Object} `search`, `setSearch`, `selectedIds` (Set), `selectedItems`,
 *                  `isSelected`, `toggle`, `select`, `deselect`, `reset`, `getId`.
 */
export function useItemSelection( { getId = defaultGetId } = {} ) {
	const [ search, setSearch ] = useState( '' );
	const [ selected, setSelected ] = useState( () => new Map() );

	const selectedIds = useMemo(
		() => new Set( selected.keys() ),
		[ selected ]
	);
	const selectedItems = useMemo(
		() => Array.from( selected.values() ),
		[ selected ]
	);

	const update = ( change ) =>
		setSelected( ( previous ) => {
			const next = new Map( previous );
			change( next );
			return next;
		} );

	return {
		search,
		setSearch,
		selectedIds,
		selectedItems,
		getId,
		isSelected: ( id ) => selected.has( id ),
		toggle: ( item ) =>
			update( ( next ) => {
				const id = getId( item );
				if ( next.has( id ) ) {
					next.delete( id );
				} else {
					next.set( id, item );
				}
			} ),
		select: ( items ) =>
			update( ( next ) =>
				items.forEach( ( item ) => next.set( getId( item ), item ) )
			),
		deselect: ( items ) =>
			update( ( next ) =>
				items.forEach( ( item ) => next.delete( getId( item ) ) )
			),
		reset: () => {
			setSearch( '' );
			setSelected( new Map() );
		},
	};
}

/**
 * The selected items an operation can act on: selected, still among the
 * candidates (when the caller knows them), and eligible. An item hidden only
 * by a search or filter still counts; one that left the candidates or became
 * ineligible does not.
 *
 * Use the result both for the count a dialog shows and for the IDs it
 * submits, so the two always agree.
 *
 * @param {Object}   selection                     State from `useItemSelection()`.
 * @param {Object}   [options]                     Options.
 * @param {Array}    [options.candidates]          Every item the operation may take, before searches and filters; candidate order is kept.
 * @param {Function} [options.getIneligibleReason] Item → reason it can't be selected, or null.
 * @return {Array} Items to act on.
 */
export function eligibleSelection(
	selection,
	{ candidates, getIneligibleReason } = {}
) {
	const items = candidates
		? candidates.filter( ( item ) =>
				selection.isSelected( selection.getId( item ) )
			)
		: selection.selectedItems;
	return getIneligibleReason
		? items.filter( ( item ) => ! getIneligibleReason( item ) )
		: items;
}
