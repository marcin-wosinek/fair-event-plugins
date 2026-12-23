/**
 * Search-and-check list for choosing several participants.
 *
 * The caller owns the dialog, candidate loading, submission and the
 * selection state (`useItemSelection()`), so each dialog keeps its own.
 * Every visible string arrives translated from the consuming plugin.
 */

import { useId } from '@wordpress/element';
import {
	Button,
	CheckboxControl,
	Notice,
	SearchControl,
	Spinner,
} from '@wordpress/components';
import { participantIdentity, participantSearchFields } from './identity.js';
import { useSearchResults } from './useSearchResults.js';

const muted = { color: '#757575', fontSize: '12px' };

const noText = () => null;

/**
 * Enter in the search field or on a checkbox would submit a form the
 * selector is placed in, such as one that sends an email.
 *
 * @param {KeyboardEvent} event Key press inside the selector.
 */
const keepEnterFromSubmitting = ( event ) => {
	if ( event.key === 'Enter' && event.target.tagName === 'INPUT' ) {
		event.preventDefault();
	}
};

/**
 * @param {Object}   props                       Component props.
 * @param {Object}   props.selection             State from `useItemSelection()`.
 * @param {Array}    [props.items]               Local candidates, after any caller filter (such as a group).
 * @param {Function} [props.searchFn]            Asynchronous search `( term, { signal } ) => Promise<Array>`, instead of `items`.
 * @param {number}   [props.debounceMs]          Delay before an asynchronous search.
 * @param {number}   [props.minSearchLength]     Shortest term searched asynchronously.
 * @param {boolean}  [props.ignoreBlankSearch]   Treat a whitespace-only search as no search.
 * @param {Function} [props.getIneligibleReason] Item → translated reason it can't be selected, or null.
 * @param {Function} [props.orderItems]          Shown items → the same items in display order.
 * @param {Function} [props.getSearchFields]     Item → searchable text; defaults to name, surname and email.
 * @param {Function} [props.getIdentity]         Item → `{ name, detail }`; defaults to the participant identity.
 * @param {Function} [props.getDescription]      Item → translated line about it, such as a role or status, or null.
 * @param {number}   [props.selectedCount]       Count to report; defaults to the size of the selection.
 * @param {boolean}  [props.showSelectAll]       Offer Select All / Deselect All for the shown eligible items.
 * @param {Element}  [props.controls]            Controls shown beside the search field.
 * @param {boolean}  [props.disabled]            Block searching and changing the selection, as while an operation is pending.
 * @param {Object}   props.labels                Translated strings: `search`, `searchPlaceholder`, `noResults`,
 *                                               and as needed `selectAll`, `deselectAll`, `loading`, `searchError`,
 *                                               `retry`, `minSearchLength`, `unnamed` (item → label).
 * @param {Function} props.formatSummary         `{ selected, shown }` → translated, plural-aware summary.
 * @param {string}   [props.className]           Extra class for the wrapper.
 * @return {Element} The selector.
 */
export default function MultiParticipantSelector( {
	selection,
	items = [],
	searchFn,
	debounceMs,
	minSearchLength,
	ignoreBlankSearch = false,
	getIneligibleReason = noText,
	orderItems,
	getSearchFields = participantSearchFields,
	getIdentity,
	getDescription = noText,
	selectedCount,
	showSelectAll = false,
	controls = null,
	disabled = false,
	labels,
	formatSummary,
	className = '',
} ) {
	const instanceId = useId();
	const { getId } = selection;
	const { results, status, error, retry } = useSearchResults( {
		search: selection.search,
		items,
		searchFn,
		getSearchFields,
		ignoreBlank: ignoreBlankSearch,
		debounceMs,
		minLength: minSearchLength,
	} );

	const shown = orderItems ? orderItems( results ) : results;
	const shownEligible = shown.filter(
		( item ) => ! getIneligibleReason( item )
	);
	const allShownSelected =
		shownEligible.length > 0 &&
		shownEligible.every( ( item ) =>
			selection.isSelected( getId( item ) )
		);
	const count = selectedCount ?? selection.selectedIds.size;

	const identify = getIdentity
		? getIdentity
		: ( item ) => participantIdentity( item, labels.unnamed );

	const toggleAllShown = () =>
		allShownSelected
			? selection.deselect( shownEligible )
			: selection.select( shownEligible );

	let message = null;
	if ( status === 'error' ) {
		message = (
			<Notice status="error" isDismissible={ false }>
				{ error || labels.searchError }
				{ labels.retry && (
					<>
						{ ' ' }
						<Button variant="link" onClick={ retry }>
							{ labels.retry }
						</Button>
					</>
				) }
			</Notice>
		);
	} else if ( status === 'short' ) {
		message = labels.minSearchLength;
	} else if ( shown.length === 0 && status !== 'loading' ) {
		message = labels.noResults;
	}

	return (
		// A disabled fieldset natively disables every control inside it.
		<fieldset
			disabled={ disabled }
			className={ `fair-participant-selector ${ className }`.trim() }
			style={ {
				border: 0,
				margin: 0,
				minInlineSize: 0,
				padding: 0,
				overflowWrap: 'anywhere',
			} }
			onKeyDown={ keepEnterFromSubmitting }
		>
			<div
				style={ {
					display: 'flex',
					flexWrap: 'wrap',
					gap: '8px',
					alignItems: 'center',
					marginBottom: '8px',
				} }
			>
				<div style={ { flex: '1 1 200px', minWidth: 0 } }>
					<SearchControl
						label={ labels.search }
						placeholder={ labels.searchPlaceholder }
						value={ selection.search }
						onChange={ selection.setSearch }
						__nextHasNoMarginBottom
					/>
				</div>
				{ controls && (
					<div style={ { flex: '0 1 auto', minWidth: 0 } }>
						{ controls }
					</div>
				) }
			</div>

			<div
				style={ {
					display: 'flex',
					flexWrap: 'wrap',
					gap: '8px',
					justifyContent: 'space-between',
					alignItems: 'center',
					marginBottom: '8px',
				} }
			>
				<span role="status" style={ muted }>
					{ formatSummary( {
						selected: count,
						shown: shown.length,
					} ) }
					{ status === 'loading' && labels.loading && (
						<span
							style={ {
								display: 'inline-flex',
								alignItems: 'center',
								gap: '4px',
								marginInlineStart: '8px',
							} }
						>
							<Spinner style={ { margin: 0 } } />
							<span>{ labels.loading }</span>
						</span>
					) }
				</span>
				{ showSelectAll && (
					<Button
						variant="secondary"
						size="small"
						onClick={ toggleAllShown }
						disabled={ shownEligible.length === 0 }
						accessibleWhenDisabled
					>
						{ allShownSelected
							? labels.deselectAll
							: labels.selectAll }
					</Button>
				) }
			</div>

			<div
				style={ {
					maxHeight: 'min(400px, 50vh)',
					overflowY: 'auto',
					border: '1px solid #ddd',
					borderRadius: '4px',
				} }
			>
				{ shown.length > 0 && (
					<ul style={ { margin: 0, padding: 0, listStyle: 'none' } }>
						{ shown.map( ( item ) => {
							const id = getId( item );
							const rowId = `fair-participant-selector-${ instanceId }-${ id }`;
							const reason = getIneligibleReason( item );
							const checked = selection.isSelected( id );
							const identity = identify( item );
							const description = getDescription( item );
							return (
								<li
									key={ id }
									style={ {
										padding: '10px 12px',
										borderBottom: '1px solid #eee',
										display: 'flex',
										alignItems: 'flex-start',
										gap: '10px',
									} }
								>
									<CheckboxControl
										checked={ checked }
										onChange={ () =>
											selection.toggle( item )
										}
										disabled={ !! reason && ! checked }
										// Name and email together, so people of
										// the same name are told apart.
										aria-labelledby={ [
											`${ rowId }-name`,
											identity.detail &&
												`${ rowId }-detail`,
										]
											.filter( Boolean )
											.join( ' ' ) }
										aria-describedby={
											[
												description &&
													`${ rowId }-description`,
												reason && `${ rowId }-reason`,
											]
												.filter( Boolean )
												.join( ' ' ) || undefined
										}
										__nextHasNoMarginBottom
									/>
									<div style={ { minWidth: 0 } }>
										<strong id={ `${ rowId }-name` }>
											{ identity.name }
										</strong>
										{ identity.detail && (
											<div
												id={ `${ rowId }-detail` }
												style={ muted }
											>
												{ identity.detail }
											</div>
										) }
										{ description && (
											<div
												id={ `${ rowId }-description` }
												style={ muted }
											>
												{ description }
											</div>
										) }
										{ reason && (
											<div
												id={ `${ rowId }-reason` }
												style={ {
													...muted,
													fontStyle: 'italic',
												} }
											>
												{ reason }
											</div>
										) }
									</div>
								</li>
							);
						} ) }
					</ul>
				) }
				{ message && (
					<div style={ { padding: '12px 15px', ...muted } }>
						{ message }
					</div>
				) }
			</div>
		</fieldset>
	);
}
