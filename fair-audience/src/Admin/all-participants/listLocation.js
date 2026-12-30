/**
 * The All Participants search and filters, as kept in the list URL, so
 * Back from a participant, a reload or a direct link restores the list the
 * admin was viewing (#2466).
 *
 * Only the typed search and the supported filter values go into the URL:
 * the search can hold a name or an email address, which then shows up in
 * copied links, bookmarks and logs. Participant records never do.
 */

/**
 * Filter values accepted from the URL, by DataViews field (and parameter).
 */
export const FILTER_VALUES = {
	email_profile: [ 'minimal', 'marketing', 'declined' ],
	status: [ 'pending', 'confirmed' ],
	mailing_request: [ 'pending' ],
};

const SEARCH_PARAM = 'search';

/**
 * The search and filters a list URL holds. Missing or unsupported values
 * fall back to the defaults: no search and no filters.
 *
 * @param {string} search URL query string.
 * @return {{search: string, filters: Array}} Part of the DataViews view.
 */
export function parseListLocation( search ) {
	const params = new URLSearchParams( search );
	const filters = [];
	Object.entries( FILTER_VALUES ).forEach( ( [ field, values ] ) => {
		const value = params.get( field );
		if ( values.includes( value ) ) {
			filters.push( { field, operator: 'is', value } );
		}
	} );

	return {
		search: params.get( SEARCH_PARAM ) || '',
		filters,
	};
}

/**
 * The current list URL with the view's search and filters. Other
 * parameters (such as `page`) and the fragment are kept; cleared values are
 * removed.
 *
 * @param {Object} view     DataViews view.
 * @param {Object} location Current location: `pathname`, `search`, `hash`.
 * @return {string} Relative URL.
 */
export function listLocationUrl( view, location ) {
	const params = new URLSearchParams( location.search );
	params.delete( SEARCH_PARAM );
	Object.keys( FILTER_VALUES ).forEach( ( field ) => params.delete( field ) );

	if ( view.search ) {
		params.set( SEARCH_PARAM, view.search );
	}
	( view.filters || [] ).forEach( ( filter ) => {
		const values = FILTER_VALUES[ filter.field ];
		if (
			'is' === filter.operator &&
			values?.includes( filter.value ) &&
			! params.has( filter.field )
		) {
			params.set( filter.field, filter.value );
		}
	} );

	const query = params.toString();
	return `${ location.pathname }${ query ? `?${ query }` : '' }${
		location.hash || ''
	}`;
}

/**
 * Replaces the current history entry with the view's list URL, so typing a
 * search adds no Back step per keystroke.
 *
 * @param {Object} view DataViews view.
 */
export function replaceListLocation( view ) {
	const url = listLocationUrl( view, window.location );
	const current = `${ window.location.pathname }${ window.location.search }${ window.location.hash }`;
	if ( url !== current ) {
		window.history.replaceState( window.history.state, '', url );
	}
}
