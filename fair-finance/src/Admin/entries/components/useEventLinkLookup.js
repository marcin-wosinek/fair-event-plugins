/**
 * WordPress dependencies
 */
import { useState, useEffect } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

const MIN_SEARCH_LENGTH = 2;
const SEARCH_DELAY_MS = 300;

const EMPTY_RESULTS = [];

const isUrl = ( text ) => /^https?:\/\//i.test( text.trim() );

// Results from configured event sources carry a `source_` ID and have no
// local event date to link to.
const isExternalResult = ( event ) =>
	String( event.id ).startsWith( 'source_' );

/**
 * Event search and selection shared by the entry form and split modal link
 * fields. Each caller renders its own layout from the returned state.
 *
 * @param {(url: string, eventDateId: ?number) => void} onChange The date ID is
 *                                                               `null` for external results, pasted URLs and a cleared link.
 * @return {Object} Lookup state and handlers.
 */
const useEventLinkLookup = ( onChange ) => {
	const [ searchTerm, setSearchTerm ] = useState( '' );
	const [ results, setResults ] = useState( EMPTY_RESULTS );
	const [ isSearching, setIsSearching ] = useState( false );

	useEffect( () => {
		if ( searchTerm.length < MIN_SEARCH_LENGTH || isUrl( searchTerm ) ) {
			setResults( EMPTY_RESULTS );
			setIsSearching( false );
			return;
		}

		// A newer search term, a selection or unmounting supersedes this
		// request, so its response must not replace the current results.
		let isCurrent = true;
		const timeout = setTimeout( async () => {
			setIsSearching( true );
			try {
				const params = new URLSearchParams();
				params.append( 'search', searchTerm );
				params.append( 'per_page', 10 );
				params.append( 'include_sources', true );
				const data = await apiFetch( {
					path: `/fair-events/v1/event-dates?${ params.toString() }`,
				} );
				if ( isCurrent ) {
					setResults(
						( Array.isArray( data ) ? data : [] ).filter(
							( event ) => event.display_url
						)
					);
				}
			} catch {
				if ( isCurrent ) {
					setResults( EMPTY_RESULTS );
				}
			} finally {
				if ( isCurrent ) {
					setIsSearching( false );
				}
			}
		}, SEARCH_DELAY_MS );

		return () => {
			isCurrent = false;
			clearTimeout( timeout );
		};
	}, [ searchTerm ] );

	const reset = () => {
		setSearchTerm( '' );
		setResults( EMPTY_RESULTS );
	};

	const selectResult = ( event ) => {
		onChange(
			event.display_url,
			isExternalResult( event ) ? null : event.id
		);
		reset();
	};

	const applyTypedUrl = () => {
		onChange( searchTerm.trim(), null );
		reset();
	};

	const clear = () => {
		onChange( '', null );
		reset();
	};

	// Click and Enter select a result the same way.
	const getResultProps = ( event ) => ( {
		role: 'button',
		tabIndex: 0,
		onClick: () => selectResult( event ),
		onKeyDown: ( e ) => {
			if ( e.key === 'Enter' ) {
				selectResult( event );
			}
		},
	} );

	return {
		searchTerm,
		setSearchTerm,
		results,
		isSearching,
		hasTypedUrl: isUrl( searchTerm ),
		applyTypedUrl,
		clear,
		getResultProps,
	};
};

export default useEventLinkLookup;
