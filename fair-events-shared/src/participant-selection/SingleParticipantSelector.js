/**
 * Combobox for choosing one participant, from a local list or an
 * asynchronous search.
 *
 * The caller owns the chosen item (`value`) and receives the whole item on
 * change, so its identity stays shown after the search results move on.
 * Every visible string arrives translated from the consuming plugin.
 */

import { useState } from '@wordpress/element';
import { ComboboxControl, Notice } from '@wordpress/components';
import { participantIdentity, participantSearchFields } from './identity.js';
import { matchesSearch } from './search.js';
import { useSearchResults } from './useSearchResults.js';

const defaultGetId = ( item ) => item.id;
const noText = () => null;

/**
 * The option text a profile is searched and announced by: its name and,
 * where there is one, its detail line.
 *
 * @param {{name: string, detail: string}} identity Identity to display.
 * @return {string} Option label.
 */
const optionLabel = ( identity ) =>
	identity.detail
		? `${ identity.name } — ${ identity.detail }`
		: identity.name;

/**
 * @param {Object}      props                       Component props.
 * @param {string}      props.label                 Translated field label.
 * @param {Object|null} props.value                 The chosen item, or null.
 * @param {Function}    props.onChange              Called with the chosen item, or null when cleared.
 * @param {Array}       [props.items]               Local candidates.
 * @param {Function}    [props.searchFn]            Asynchronous search `( term, { signal } ) => Promise<Array>`, instead of `items`.
 * @param {number}      [props.debounceMs]          Delay before an asynchronous search.
 * @param {number}      [props.minSearchLength]     Shortest term searched asynchronously.
 * @param {boolean}     [props.allowClear]          Whether the choice can be cleared.
 * @param {Function}    [props.getId]               Item → stable ID; defaults to `item.id`.
 * @param {Function}    [props.getIneligibleReason] Item → translated reason it can't be chosen, or null.
 * @param {Function}    [props.orderItems]          Results → the same items in display order.
 * @param {Function}    [props.getSearchFields]     Item → searchable text (local mode).
 * @param {Function}    [props.getIdentity]         Item → `{ name, detail }`; defaults to the participant identity.
 * @param {Function}    [props.getDescription]      Item → translated line about it, such as a role, or null.
 * @param {number}      [props.maxResults]          Most results listed at once; `labels.moreResults` says there are more.
 * @param {Object}      [props.labels]              Translated strings, as needed: `placeholder`, `searchError`,
 *                                                  `minSearchLength`, `selected` (announcement), `unnamed` (item → label),
 *                                                  `moreResults` (`{ shown, total }` → text).
 * @param {string}      [props.help]                Help text under the field.
 * @param {boolean}     [props.hideLabelFromVision] Visually hide the label.
 * @param {boolean}     [props.disabled]            Block searching, choosing and clearing, as while a save is pending.
 * @param {string}      [props.className]           Extra class.
 * @return {Element} The selector.
 */
export default function SingleParticipantSelector( {
	label,
	value,
	onChange,
	items = [],
	searchFn,
	debounceMs,
	minSearchLength,
	allowClear = true,
	getId = defaultGetId,
	getIneligibleReason = noText,
	orderItems,
	getSearchFields = participantSearchFields,
	getIdentity,
	getDescription = noText,
	maxResults = Infinity,
	labels = {},
	help,
	hideLabelFromVision,
	disabled = false,
	className = '',
} ) {
	const [ search, setSearch ] = useState( '' );
	const { results, status, error } = useSearchResults( {
		search,
		items,
		searchFn,
		getSearchFields,
		ignoreBlank: true,
		debounceMs,
		minLength: minSearchLength,
	} );

	const identify = getIdentity
		? getIdentity
		: ( item ) => participantIdentity( item, labels.unnamed );

	const ordered = orderItems ? orderItems( results ) : results;
	// The chosen item stays an option, so the field keeps naming it when
	// a later search no longer returns it.
	const capped = ordered.slice( 0, maxResults );
	const listed =
		value && ! capped.some( ( item ) => getId( item ) === getId( value ) )
			? [ value, ...capped ]
			: capped;

	const chosenId = value ? String( getId( value ) ) : null;

	/**
	 * `ComboboxControl` hides options whose label lacks the typed text, but a
	 * server may match on a field it doesn't show, such as a username. Such a
	 * result carries the text in its label, which only the matching reads:
	 * the list renders the identity. The chosen item's label fills the
	 * field, so it stays as it is.
	 *
	 * @param {string} id   Option ID.
	 * @param {string} text Option label.
	 * @return {string} Label the control matches.
	 */
	const matchableLabel = ( id, text ) =>
		searchFn && id !== chosenId && ! matchesSearch( [ text ], search )
			? `${ text } ${ search }`
			: text;

	const options = listed.map( ( item ) => {
		const identity = identify( item );
		const reason = getIneligibleReason( item );
		const id = String( getId( item ) );
		return {
			value: id,
			label: matchableLabel( id, optionLabel( identity ) ),
			disabled: !! reason,
			identity,
			description: getDescription( item ),
			reason,
			item,
		};
	} );

	const handleChange = ( next ) => {
		if ( disabled ) {
			return;
		}
		if ( next === null || next === undefined || next === '' ) {
			if ( allowClear ) {
				onChange( null );
			}
			return;
		}
		// The list is hidden while a search runs, but Enter would still take
		// the previous term's suggestion.
		if ( status === 'loading' ) {
			return;
		}
		const option = options.find(
			( candidate ) => candidate.value === next
		);
		if ( option && ! option.disabled ) {
			onChange( option.item );
		}
	};

	let helpText = help;
	if ( status === 'short' && search.trim() !== '' ) {
		helpText = labels.minSearchLength ?? help;
	} else if ( ordered.length > capped.length && labels.moreResults ) {
		helpText = labels.moreResults( {
			shown: capped.length,
			total: ordered.length,
		} );
	}

	return (
		// ComboboxControl has no `disabled` prop; a disabled fieldset natively
		// disables its input and reset button.
		<fieldset
			disabled={ disabled }
			className={ `fair-participant-combobox ${ className }`.trim() }
			style={ {
				border: 0,
				margin: 0,
				minInlineSize: 0,
				padding: 0,
				overflowWrap: 'anywhere',
			} }
		>
			<ComboboxControl
				// Clearing reopens the suggestions; start over closed, naming
				// the current choice, when the field is disabled or enabled.
				key={ disabled ? 'disabled' : 'enabled' }
				label={ label }
				hideLabelFromVision={ hideLabelFromVision }
				value={ chosenId }
				options={ options }
				onChange={ handleChange }
				onFilterValueChange={ setSearch }
				allowReset={ allowClear }
				isLoading={ status === 'loading' }
				placeholder={ labels.placeholder }
				help={ helpText }
				messages={
					labels.selected ? { selected: labels.selected } : undefined
				}
				__experimentalRenderItem={ ( { item } ) => (
					<div style={ { overflowWrap: 'anywhere' } }>
						<strong>{ item.identity.name }</strong>
						{ item.identity.detail && (
							<div style={ { fontSize: '12px' } }>
								{ item.identity.detail }
							</div>
						) }
						{ item.description && (
							<div style={ { fontSize: '12px' } }>
								{ item.description }
							</div>
						) }
						{ item.reason && (
							<div
								style={ {
									fontSize: '12px',
									fontStyle: 'italic',
								} }
							>
								{ item.reason }
							</div>
						) }
					</div>
				) }
				__nextHasNoMarginBottom
			/>
			{ status === 'error' && (
				<Notice status="error" isDismissible={ false }>
					{ error || labels.searchError }
				</Notice>
			) }
		</fieldset>
	);
}
