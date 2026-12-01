/**
 * Public marketing assets - page model
 *
 * One model per page instance holds the load phases, the loaded list, the
 * filters on offer and those selected, and each card's copy result
 * ('copied', 'failed' with the text selected for a manual copy, or
 * 'failed-unselected' when it could not be selected either). The
 * view renders only from it.
 *
 * @package FairEventsExperimental
 */

export const PER_PAGE = 50;

const API_BASE = '/fair-events/v1/marketing-assets';

/**
 * Page URL parameters holding the selected filters, so a filtered page
 * can be shared. Prefixed to stay clear of other WordPress query vars;
 * REST requests use `label` and `member`.
 */
export const URL_PARAMS = {
	label: 'fair_marketing_label',
	member: 'fair_marketing_member',
};

const NO_FILTERS = { member: '', label: '' };

/**
 * Filters requested by a page URL's query string. Values are not checked
 * here: the occurrence's offered filters decide which ones apply.
 *
 * @param {string} search Query string, e.g. `window.location.search`.
 * @return {{ member: string, label: string }} Requested filters.
 */
export function filtersFromSearch( search ) {
	const params = new URLSearchParams( search || '' );
	return {
		member: params.get( URL_PARAMS.member ) || '',
		label: params.get( URL_PARAMS.label ) || '',
	};
}

/**
 * A page URL showing the given filters. Every other parameter and the
 * fragment are kept; an empty filter removes its parameter.
 *
 * @param {string} href     Current URL.
 * @param {Object} selected `{ member, label }`.
 * @return {string} URL.
 */
export function urlWithFilters( href, selected ) {
	const url = new URL( href );
	Object.entries( URL_PARAMS ).forEach( ( [ name, param ] ) => {
		if ( selected[ name ] ) {
			url.searchParams.set( param, selected[ name ] );
		} else {
			url.searchParams.delete( param );
		}
	} );
	return url.toString();
}

/**
 * The requested filters that the occurrence still offers. Each filter is
 * checked on its own, so an obsolete one falls back to its default while
 * a valid one still applies.
 *
 * @param {Object} requested `{ member, label }`.
 * @param {Object} offered   `{ members: [ { key } ], labels: [] }`.
 * @return {{ member: string, label: string }} Valid filters.
 */
export function validFilters( requested, offered ) {
	const members = offered?.members || [];
	const labels = offered?.labels || [];
	return {
		member: members.some( ( member ) => member.key === requested.member )
			? requested.member
			: '',
		label: labels.includes( requested.label ) ? requested.label : '',
	};
}

/**
 * Initial state.
 *
 * @param {Object}      bootstrap
 * @param {string}      bootstrap.view        'index' or 'occurrence'.
 * @param {number|null} bootstrap.eventDateId Occurrence, for 'occurrence'.
 * @param {Object}      bootstrap.filters     Filters requested by the page
 *                                            URL, for 'occurrence'.
 * @return {Object} State.
 */
export function initialState( { view, eventDateId = null, filters = null } ) {
	const selected =
		'occurrence' === view && filters
			? {
					member: filters.member || '',
					label: filters.label || '',
				}
			: { ...NO_FILTERS };
	return {
		view,
		eventDateId,
		// 'loading' | 'ready' | 'error'.
		phase: 'loading',
		error: '',
		loadingMore: false,
		moreError: '',
		items: [],
		total: 0,
		page: 0,
		offered: { members: [], labels: [] },
		selected,
		// False while filters from a shared URL await checking against the
		// occurrence's current offer; page 1 is then loaded unfiltered.
		validated: '' === selected.member && '' === selected.label,
		// Asset ID → 'copied' | 'failed' | 'failed-unselected'.
		copied: {},
		// Bumped to load page 1 again.
		requestKey: 0,
	};
}

/**
 * Apply an action.
 *
 * @param {Object} state  State.
 * @param {Object} action Action.
 * @return {Object} New state.
 */
export function reducer( state, action ) {
	switch ( action.type ) {
		case 'load-start':
			return {
				...state,
				phase: 'loading',
				error: '',
				moreError: '',
				loadingMore: false,
			};
		case 'load-success':
			return {
				...state,
				phase: 'ready',
				items: action.list.items || [],
				total: action.list.total || 0,
				page: action.list.page || 1,
				offered: action.list.filters || state.offered,
				copied: {},
			};
		case 'validate-success': {
			// The unfiltered page 1, fetched to check shared filters.
			const offered = action.list.filters || state.offered;
			const selected = validFilters( state.selected, offered );
			if ( '' === selected.member && '' === selected.label ) {
				// Nothing applies: the unfiltered page is the answer.
				return reducer(
					{ ...state, selected, validated: true },
					{ type: 'load-success', list: action.list }
				);
			}
			return {
				...state,
				offered,
				selected,
				validated: true,
				requestKey: state.requestKey + 1,
			};
		}
		case 'load-error':
			return { ...state, phase: 'error', error: action.message };
		case 'more-start':
			return { ...state, loadingMore: true, moreError: '' };
		case 'more-success':
			return {
				...state,
				loadingMore: false,
				items: [ ...state.items, ...( action.list.items || [] ) ],
				total: action.list.total || 0,
				page: action.list.page || state.page + 1,
				offered: action.list.filters || state.offered,
			};
		case 'more-error':
			return { ...state, loadingMore: false, moreError: action.message };
		case 'select':
			return {
				...state,
				selected: { ...state.selected, [ action.name ]: action.value },
				validated: true,
				requestKey: state.requestKey + 1,
			};
		case 'clear-filters':
			return {
				...state,
				selected: { ...NO_FILTERS },
				validated: true,
				requestKey: state.requestKey + 1,
			};
		case 'retry':
			return { ...state, requestKey: state.requestKey + 1 };
		case 'copy-result':
			return {
				...state,
				copied: { ...state.copied, [ action.id ]: action.result },
			};
		default:
			return state;
	}
}

/**
 * Whether a filter is selected.
 *
 * @param {Object} state State.
 * @return {boolean} True when the list is filtered.
 */
export function isFiltered( state ) {
	return '' !== state.selected.member || '' !== state.selected.label;
}

/**
 * Whether more entries can be loaded.
 *
 * @param {Object} state State.
 * @return {boolean} True when the list has more pages.
 */
export function hasMore( state ) {
	return 'ready' === state.phase && state.items.length < state.total;
}

/**
 * REST path of one page of the list the state shows.
 *
 * @param {Object} state State.
 * @param {number} page  Page, from 1.
 * @return {string} Path for apiFetch.
 */
export function listPath( state, page ) {
	const query = new URLSearchParams( {
		per_page: String( PER_PAGE ),
		page: String( page ),
	} );
	if ( 'index' === state.view ) {
		return `${ API_BASE }?${ query.toString() }`;
	}
	// Shared filters are checked against the unfiltered offer first.
	if ( state.validated && state.selected.label ) {
		query.set( 'label', state.selected.label );
	}
	if ( state.validated && state.selected.member ) {
		query.set( 'member', state.selected.member );
	}
	return `${ API_BASE }/${ state.eventDateId }?${ query.toString() }`;
}

/**
 * Whether text has a character that is not whitespace, a separator, a
 * control or a formatting character, as the server checks.
 *
 * @param {string} text Text.
 * @return {boolean} True when there is text to copy.
 */
export function hasMeaningfulText( text ) {
	return /[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( text || '' );
}

/**
 * Whether an asset has text to show and copy: meaningful plain text, or
 * HTML with readable content once rendered.
 *
 * @param {Object} asset Asset, `{ text, text_format }`.
 * @return {boolean} True when there is text.
 */
export function hasAssetText( asset ) {
	if ( 'html' !== asset.text_format ) {
		return hasMeaningfulText( asset.text );
	}
	// DOMParser builds an inert document: nothing in it loads or runs.
	const doc = new window.DOMParser().parseFromString(
		asset.text || '',
		'text/html'
	);
	return hasMeaningfulText( doc.body.textContent );
}

/**
 * Display name of a team member.
 *
 * @param {Object} member `{ name, surname }`.
 * @return {string} Name.
 */
export function memberName( member ) {
	return [ member.name, member.surname ]
		.map( ( part ) => ( part || '' ).trim() )
		.filter( Boolean )
		.join( ' ' );
}

/**
 * How an image can be saved: a native download for a same-origin URL;
 * otherwise the browser would navigate instead, so it is opened.
 *
 * @param {string} url    Image URL.
 * @param {string} origin Page origin.
 * @return {{ download: boolean, filename: string }} How to offer it.
 */
export function imageSaving( url, origin ) {
	let parsed;
	try {
		parsed = new URL( url, origin );
	} catch {
		return { download: false, filename: '' };
	}
	const segments = parsed.pathname.split( '/' ).filter( Boolean );
	let filename = segments.length ? segments[ segments.length - 1 ] : '';
	try {
		filename = decodeURIComponent( filename );
	} catch {
		// Keep the encoded name.
	}
	return { download: parsed.origin === origin, filename };
}
