/**
 * WordPress dependencies
 */
import { useEffect, useMemo, useRef } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { DataViews } from '@wordpress/dataviews';

/**
 * Internal dependencies
 */
import { EntriesListContext, FIELDS } from './listFields.js';

const DEFAULT_LAYOUTS = {
	table: {},
};

const getEntryId = ( entry ) => String( entry.id );

const hasFocus = ( element ) => element.contains( document.activeElement );

/**
 * One page of entries, as the server returned it, with its pages below.
 *
 * DataViews makes the table and the pages inert while they reload, which
 * drops focus from the control that asked for it; focus returns there once
 * the new rows are in, unless the user has moved on.
 *
 * @param {Object}   props
 * @param {Array}    props.entries         Entries of the current page.
 * @param {Array}    props.budgets         Budgets, for their names.
 * @param {Object}   props.view            DataViews view.
 * @param {Function} props.onChangeView    Receives the changed view.
 * @param {number}   props.total           Number of matching entries.
 * @param {number}   props.pages           Number of pages.
 * @param {Array}    props.actions         Row actions.
 * @param {boolean}  props.isLoading       Whether another page is loading.
 * @param {Object}   props.expandedEntries Entry IDs with open allocations.
 * @param {Function} props.toggleExpanded  Receives the entry ID to open or close.
 * @return {JSX.Element} The list.
 */
export default function EntriesTable( {
	entries,
	budgets,
	view,
	onChangeView,
	total,
	pages,
	actions,
	isLoading,
	expandedEntries,
	toggleExpanded,
} ) {
	const listRef = useRef( null );
	const returnFocusRef = useRef( null );

	const paginationInfo = useMemo(
		() => ( { totalItems: total, totalPages: pages } ),
		[ total, pages ]
	);
	const context = useMemo(
		() => ( { budgets, expandedEntries, toggleExpanded } ),
		[ budgets, expandedEntries, toggleExpanded ]
	);

	const handleChangeView = ( nextView ) => {
		// A header or page menu is outside the list; its button is not.
		returnFocusRef.current = hasFocus( listRef.current )
			? document.activeElement
			: listRef.current.querySelector(
					'[aria-haspopup][aria-expanded="true"]'
				);
		onChangeView( nextView );
	};

	useEffect( () => {
		if ( isLoading ) {
			return;
		}
		const { activeElement, body } = document;
		if ( ! activeElement || activeElement === body ) {
			returnFocusRef.current?.focus();
		}
		returnFocusRef.current = null;
	}, [ isLoading ] );

	return (
		<section
			ref={ listRef }
			aria-label={ __( 'Financial entries', 'fair-finance' ) }
			className="fair-finance-entries-table"
		>
			<EntriesListContext.Provider value={ context }>
				<DataViews
					data={ entries }
					fields={ FIELDS }
					view={ view }
					onChangeView={ handleChangeView }
					paginationInfo={ paginationInfo }
					defaultLayouts={ DEFAULT_LAYOUTS }
					actions={ actions }
					getItemId={ getEntryId }
					isLoading={ isLoading }
				>
					<DataViews.Layout />
					<DataViews.Footer />
				</DataViews>
			</EntriesListContext.Provider>
		</section>
	);
}
