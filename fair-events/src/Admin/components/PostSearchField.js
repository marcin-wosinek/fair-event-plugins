/**
 * PostSearchField — find a post by title and pick it from the results.
 *
 * The search and the selection are separate: the parent owns the selected
 * post, which stays listed whatever the current search shows, so narrowing or
 * clearing the search never drops or hides it.
 *
 * @package FairEvents
 */

import { useRef, useState } from '@wordpress/element';
import {
	SearchControl,
	SelectControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';

const MIN_SEARCH_LENGTH = 2;

/**
 * @param {Object}      props
 * @param {Object|null} props.selectedPost Selected search result ({ id, title }), title as stored.
 * @param {Function}    props.onSelect     Called with the selected search result, or null.
 */
export default function PostSearchField( { selectedPost, onSelect } ) {
	const [ query, setQuery ] = useState( '' );
	const [ results, setResults ] = useState( [] );
	// Responses to an earlier or cleared query are ignored.
	const latestQuery = useRef( '' );

	const handleSearch = async ( nextQuery ) => {
		setQuery( nextQuery );
		latestQuery.current = nextQuery;

		if ( nextQuery.length < MIN_SEARCH_LENGTH ) {
			setResults( [] );
			return;
		}

		try {
			const posts = await apiFetch( {
				path: `/wp/v2/search?search=${ encodeURIComponent(
					nextQuery
				) }&type=post&subtype=any&per_page=10`,
			} );
			if ( latestQuery.current === nextQuery ) {
				setResults( posts );
			}
		} catch {
			// Ignore search errors.
		}
	};

	const posts =
		selectedPost && ! results.some( ( { id } ) => id === selectedPost.id )
			? [ selectedPost, ...results ]
			: results;

	return (
		<VStack spacing={ 2 }>
			<SearchControl
				label={ __( 'Search posts by title', 'fair-events' ) }
				hideLabelFromVision={ false }
				value={ query }
				onChange={ handleSearch }
				placeholder={ __( 'Start typing to search...', 'fair-events' ) }
			/>
			{ posts.length > 0 && (
				<SelectControl
					label={ __( 'Select a post', 'fair-events' ) }
					value={ selectedPost ? String( selectedPost.id ) : '' }
					options={ [
						{
							label: __( 'Select...', 'fair-events' ),
							value: '',
						},
						...posts.map( ( post ) => ( {
							label: decodeEntityText( post.title ),
							value: String( post.id ),
						} ) ),
					] }
					onChange={ ( value ) =>
						onSelect(
							posts.find(
								( post ) => String( post.id ) === value
							) || null
						)
					}
				/>
			) }
		</VStack>
	);
}
