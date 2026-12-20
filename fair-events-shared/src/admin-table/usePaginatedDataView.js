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

import {
	useState,
	useEffect,
	useMemo,
	useCallback,
	useRef,
} from '@wordpress/element';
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
 * rows and totals stay in place. Only the latest request updates the list, so
 * a slow response never replaces a newer one.
 *
 * `refresh()` repeats the current query, e.g. after a row was deleted. It
 * resolves to `true` once the latest rows are in place and to `false` when the
 * request failed; a request overtaken by a newer one resolves to `true`.
 *
 * @param {Object}   options
 * @param {string}   options.path            Collection path, e.g. `/fair-audience/v1/events`.
 * @param {Object}   options.view            DataViews view.
 * @param {Function} [options.appendFilters] Stable ( params, view ) => void callback for
 *                                           list-specific filters.
 * @param {Function} [options.onPageOutOfRange] Called with the last available page (at least 1)
 *                                           when the requested page no longer exists, e.g. after
 *                                           its only row was deleted. Set the view to that page;
 *                                           the empty page is not shown.
 * @return {{items: Array, isLoading: boolean, paginationInfo: {totalItems: number, totalPages: number}, queryArgs: string, refresh: function(): Promise<boolean>}} List state.
 */
export default function usePaginatedDataView( {
	path,
	view,
	appendFilters,
	onPageOutOfRange,
} ) {
	const [ items, setItems ] = useState( [] );
	const [ totalItems, setTotalItems ] = useState( 0 );
	const [ totalPages, setTotalPages ] = useState( 0 );
	const [ isLoading, setIsLoading ] = useState( true );

	const queryArgs = useMemo(
		() => buildDataViewQuery( view, appendFilters ),
		[ view, appendFilters ]
	);

	// Read when a response arrives, so neither causes a request of its own.
	const latestRef = useRef( {} );
	latestRef.current = { page: view.page || 1, onPageOutOfRange };
	const requestRef = useRef( 0 );

	const load = useCallback( async () => {
		const request = ++requestRef.current;
		const isStale = () => request !== requestRef.current;
		setIsLoading( true );

		try {
			const response = await apiFetch( {
				path: `${ path }${ queryArgs ? '?' + queryArgs : '' }`,
				parse: false,
			} );
			const data = await response.json();
			if ( isStale() ) {
				return true;
			}

			const pages = Number.parseInt(
				response.headers.get( 'X-WP-TotalPages' ) || '1',
				10
			);
			const { page, onPageOutOfRange: onOutOfRange } = latestRef.current;
			const lastPage = Math.max( 1, pages );
			if ( onOutOfRange && page > lastPage && data.length === 0 ) {
				// Still loading: the new page is requested next.
				onOutOfRange( lastPage );
				return true;
			}

			setTotalItems(
				Number.parseInt(
					response.headers.get( 'X-WP-Total' ) || '0',
					10
				)
			);
			setTotalPages( pages );
			setItems( data );
			setIsLoading( false );
			return true;
		} catch ( err ) {
			if ( isStale() ) {
				return true;
			}
			// eslint-disable-next-line no-console
			console.error( 'Error loading list:', err );
			setIsLoading( false );
			return false;
		}
	}, [ path, queryArgs ] );

	useEffect( () => {
		load();
		return () => {
			requestRef.current++;
		};
	}, [ load ] );

	const paginationInfo = useMemo(
		() => ( { totalItems, totalPages } ),
		[ totalItems, totalPages ]
	);

	return { items, isLoading, paginationInfo, queryArgs, refresh: load };
}
