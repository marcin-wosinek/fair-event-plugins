/**
 * Server-paginated list state for DataViews admin screens.
 *
 * Turns a DataViews `view` into a REST query (`search`, `orderby`, `order`,
 * `per_page`, `page`, plus caller-owned filter parameters), fetches it with
 * `apiFetch( { path, parse: false } )`, and reads the result totals from the
 * `X-WP-Total` / `X-WP-TotalPages` headers.
 *
 * Import this file directly; it is not re-exported from `index.js`, which only
 * renders and makes no requests.
 *
 * @package FairEventsShared
 */

import { useState, useEffect, useMemo } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

/**
 * Serialize the shared parts of a DataViews view into query parameters.
 *
 * @param {Object}   view            DataViews view.
 * @param {Function} [appendFilters] Called with ( params, view ) to append
 *                                   list-specific filter parameters.
 * @return {string} Query string without the leading `?`.
 */
export function buildDataViewQuery( view, appendFilters ) {
	const params = new URLSearchParams();

	if ( view.search ) {
		params.append( 'search', view.search );
	}

	if ( view.sort?.field ) {
		params.append( 'orderby', view.sort.field );
		params.append( 'order', view.sort.direction || 'desc' );
	}

	if ( view.perPage ) {
		params.append( 'per_page', view.perPage );
	}
	if ( view.page ) {
		params.append( 'page', view.page );
	}

	if ( appendFilters ) {
		appendFilters( params, view );
	}

	return params.toString();
}

/**
 * Fetch one page of a REST collection for a DataViews view.
 *
 * On a rejected request the error is logged, loading ends, and the previous
 * rows and totals stay in place.
 *
 * @param {Object}   options
 * @param {string}   options.path            Collection path, e.g. `/fair-audience/v1/events`.
 * @param {Object}   options.view            DataViews view.
 * @param {Function} [options.appendFilters] Stable ( params, view ) => void callback for
 *                                           list-specific filters.
 * @return {{items: Array, isLoading: boolean, paginationInfo: {totalItems: number, totalPages: number}, queryArgs: string}} List state.
 */
export default function usePaginatedDataView( { path, view, appendFilters } ) {
	const [ items, setItems ] = useState( [] );
	const [ totalItems, setTotalItems ] = useState( 0 );
	const [ totalPages, setTotalPages ] = useState( 0 );
	const [ isLoading, setIsLoading ] = useState( true );

	const queryArgs = useMemo(
		() => buildDataViewQuery( view, appendFilters ),
		[ view, appendFilters ]
	);

	useEffect( () => {
		setIsLoading( true );

		apiFetch( {
			path: `${ path }${ queryArgs ? '?' + queryArgs : '' }`,
			parse: false,
		} )
			.then( ( response ) => {
				setTotalItems(
					Number.parseInt(
						response.headers.get( 'X-WP-Total' ) || '0',
						10
					)
				);
				setTotalPages(
					Number.parseInt(
						response.headers.get( 'X-WP-TotalPages' ) || '1',
						10
					)
				);
				return response.json();
			} )
			.then( ( data ) => {
				setItems( data );
				setIsLoading( false );
			} )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading list:', err );
				setIsLoading( false );
			} );
	}, [ path, queryArgs ] );

	const paginationInfo = useMemo(
		() => ( { totalItems, totalPages } ),
		[ totalItems, totalPages ]
	);

	return { items, isLoading, paginationInfo, queryArgs };
}
