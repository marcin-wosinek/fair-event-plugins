/**
 * Text matching for searchable selectors.
 *
 * The matching knows nothing about participants: a caller says which text
 * of an item is searchable through `getSearchFields`, so the same helpers
 * serve participant, account, event or tag lists.
 */

const normalize = ( value ) => String( value ?? '' ).toLowerCase();

/**
 * Whether one of the fields contains the search text, ignoring case.
 *
 * @param {Array<string|null|undefined>} fields Searchable text of one item.
 * @param {string}                       term   Text to look for.
 * @return {boolean} True when a field matches.
 */
export const matchesSearch = ( fields, term ) => {
	const needle = normalize( term );
	return fields.some( ( value ) => normalize( value ).includes( needle ) );
};

/**
 * Whether a search would narrow the list at all.
 *
 * @param {string}  search        Search text.
 * @param {boolean} [ignoreBlank] Treat a whitespace-only search as no search.
 * @return {boolean} True when the search filters.
 */
export const isSearchActive = ( search, ignoreBlank = false ) =>
	ignoreBlank ? search.trim() !== '' : search !== '';

/**
 * The items a search shows, in their original order.
 *
 * @param {Array}    items                     Candidates.
 * @param {string}   search                    Search text.
 * @param {Object}   options                   Matching options.
 * @param {Function} options.getSearchFields   Item → its searchable text.
 * @param {boolean}  [options.ignoreBlank]     Treat a whitespace-only search as no search.
 * @return {Array} Matching items.
 */
export const filterBySearch = (
	items,
	search,
	{ getSearchFields, ignoreBlank = false }
) => {
	if ( ! isSearchActive( search, ignoreBlank ) ) {
		return items;
	}
	const term = ignoreBlank ? search.trim() : search;
	return items.filter( ( item ) =>
		matchesSearch( getSearchFields( item ), term )
	);
};
