/**
 * The results a search shows, from a local list or an asynchronous search.
 */

import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { filterBySearch } from './search.js';

const IDLE = { status: 'idle', results: [], error: null };

/**
 * Results for the current search text.
 *
 * Local mode (`items`) filters synchronously and is always `ready`.
 * Asynchronous mode (`searchFn`) waits `debounceMs` after the last change,
 * skips terms shorter than `minLength` (status `short`), and ignores any
 * response for a term that is no longer current. Results of the previous
 * term stay listed while the next one loads. A pending search is cancelled
 * (its `signal` aborted) when the term changes and on unmount.
 *
 * @param {Object}   options                   Options.
 * @param {string}   options.search            Current search text.
 * @param {Array}    [options.items]           Local candidates.
 * @param {Function} [options.searchFn]        `( term, { signal } ) => Promise<Array>`; replaces local filtering.
 * @param {Function} options.getSearchFields   Item → its searchable text (local mode).
 * @param {boolean}  [options.ignoreBlank]     Treat a whitespace-only search as no search.
 * @param {number}   [options.debounceMs]      Delay before an asynchronous search.
 * @param {number}   [options.minLength]       Shortest term searched asynchronously.
 * @return {{results: Array, status: string, error: (string|null), retry: Function}}
 *         `status` is `ready`, `loading`, `error`, `short` or `idle`.
 */
export function useSearchResults( {
	search,
	items = [],
	searchFn,
	getSearchFields,
	ignoreBlank = false,
	debounceMs = 300,
	minLength = 0,
} ) {
	const isAsync = typeof searchFn === 'function';
	const term = ignoreBlank ? search.trim() : search;

	const local = useMemo(
		() =>
			isAsync
				? null
				: filterBySearch( items, search, {
						getSearchFields,
						ignoreBlank,
					} ),
		[ isAsync, items, search, getSearchFields, ignoreBlank ]
	);

	// The latest callback, so a caller passing a new function on each render
	// doesn't restart the search.
	const searchFnRef = useRef( searchFn );
	searchFnRef.current = searchFn;

	const [ remote, setRemote ] = useState( IDLE );
	const [ attempt, setAttempt ] = useState( 0 );

	useEffect( () => {
		if ( ! isAsync ) {
			return undefined;
		}
		if ( term.trim().length < minLength ) {
			setRemote( { status: 'short', results: [], error: null } );
			return undefined;
		}

		let current = true;
		const controller =
			typeof AbortController === 'undefined'
				? null
				: new AbortController();
		setRemote( ( previous ) => ( {
			status: 'loading',
			results: previous.results,
			error: null,
		} ) );

		const timer = setTimeout( async () => {
			try {
				const found = await searchFnRef.current( term, {
					signal: controller?.signal,
				} );
				if ( current ) {
					setRemote( {
						status: 'ready',
						results: Array.isArray( found ) ? found : [],
						error: null,
					} );
				}
			} catch ( err ) {
				if ( current ) {
					setRemote( {
						status: 'error',
						results: [],
						error: err?.message || null,
					} );
				}
			}
		}, debounceMs );

		return () => {
			current = false;
			clearTimeout( timer );
			controller?.abort();
		};
	}, [ isAsync, term, minLength, debounceMs, attempt ] );

	const retry = () => setAttempt( ( n ) => n + 1 );

	if ( ! isAsync ) {
		return { results: local, status: 'ready', error: null, retry };
	}
	return { ...remote, retry };
}
