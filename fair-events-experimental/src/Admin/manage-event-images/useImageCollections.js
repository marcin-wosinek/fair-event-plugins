/**
 * Image collections of an event date
 *
 * Loads the event's image data once and keeps the collections a surface
 * edits (`isOwnKey` picks them: the event's own list for Overview, the
 * programme items' lists for Schedule). Each collection is edited and
 * saved on its own; a save's response replaces only the saved collection
 * and keeps unsaved edits in the others. Unsaved collections are parked
 * with the host page under `draftKey` while the surface is unmounted.
 *
 * @package FairEventsExperimental
 */

import { useState, useEffect, useCallback, useRef } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	isDirty,
	listFromResponse,
	listKey,
	toPayload,
} from './imagesModel.js';

const imagesPath = ( eventDateId ) =>
	`/fair-events-experimental/v1/event-dates/${ eventDateId }/images`;

/**
 * Meta from the REST response.
 *
 * @param {Object} data GET/PUT response.
 * @return {Object} Meta.
 */
const metaFromResponse = ( data ) => ( {
	readOnly: !! data.readOnly,
	ownerEditUrl: data.ownerEditUrl,
	scheduleAvailable: !! data.scheduleAvailable,
	scheduleItems: data.scheduleItems || [],
	maxImages: data.maxImagesPerList,
	mimeTypes: data.supportedMimeTypes || [],
} );

/**
 * Collections from the REST response, by key.
 *
 * @param {Object} data GET/PUT response.
 * @return {Object} Lists by key.
 */
const listsFromResponse = ( data ) => {
	const lists = { event: listFromResponse( data.event ) };
	( data.scheduleItems || [] ).forEach( ( item ) => {
		lists[ listKey( item.scheduleItemId ) ] = listFromResponse( item );
	} );
	return lists;
};

/**
 * Merge a response with the lists being edited: every list comes from
 * the response except those with unsaved edits other than `savedKey`.
 * A list whose programme item is gone from the response is dropped.
 *
 * @param {Object}      prev     Current lists.
 * @param {Object}      data     Response.
 * @param {string|null} savedKey The list the response saved, if any.
 * @return {Object} Lists by key.
 */
export const mergeResponse = ( prev, data, savedKey = null ) => {
	const next = listsFromResponse( data );
	Object.keys( next ).forEach( ( key ) => {
		if ( key !== savedKey && isDirty( prev[ key ] ) ) {
			next[ key ] = prev[ key ];
		}
	} );
	return next;
};

export default function useImageCollections( {
	eventDateId,
	isOwnKey,
	draftKey,
	getTabDraft,
	setTabDraft,
	onDirtyChange,
	reloadToken = 0,
} ) {
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ meta, setMeta ] = useState( null );
	const [ lists, setLists ] = useState( {} );
	const [ savingKeys, setSavingKeys ] = useState( {} );
	const [ notices, setNotices ] = useState( {} );
	const inFlight = useRef( new Set() );
	const loadedToken = useRef( null );

	// First load, then a refresh whenever the reload token changes (the
	// schedule was saved: new items got IDs, removed ones are gone).
	useEffect( () => {
		let cancelled = false;
		const firstLoad = loadedToken.current === null;
		apiFetch( { path: imagesPath( eventDateId ) } )
			.then( ( data ) => {
				if ( cancelled ) {
					return;
				}
				loadedToken.current = reloadToken;
				setMeta( metaFromResponse( data ) );
				setLists( ( prev ) => {
					const next = mergeResponse( prev, data );
					if ( ! firstLoad ) {
						return next;
					}
					// Edits parked while the surface was closed win over
					// what was just loaded, for lists that still exist.
					const draft = getTabDraft?.( draftKey );
					Object.entries( draft?.lists || {} ).forEach(
						( [ key, list ] ) => {
							if ( next[ key ] && isOwnKey( key ) ) {
								next[ key ] = list;
							}
						}
					);
					return next;
				} );
				setLoadError( null );
			} )
			.catch( ( err ) => {
				if ( ! cancelled && firstLoad ) {
					setLoadError(
						err?.message ||
							__(
								'The images could not be loaded. Reload the page to try again.',
								'fair-events-experimental'
							)
					);
				}
			} )
			.finally( () => {
				if ( ! cancelled ) {
					setLoading( false );
				}
			} );
		return () => {
			cancelled = true;
		};
		// isOwnKey and the draft accessors are stable for a surface's life.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ eventDateId, reloadToken ] );

	const dirtyKeys = Object.keys( lists ).filter(
		( key ) => isOwnKey( key ) && isDirty( lists[ key ] )
	);
	const dirtySignature = dirtyKeys.join( ',' );
	const anyDirty = dirtyKeys.length > 0;

	// Report only once loaded, so a surface remounting with parked edits
	// does not drop the host's leave-page warning while it loads (#2749).
	useEffect( () => {
		if ( loading ) {
			return;
		}
		onDirtyChange?.( anyDirty );
	}, [ loading, anyDirty, onDirtyChange ] );

	useEffect( () => {
		if ( loading || loadError ) {
			return;
		}
		if ( ! dirtySignature ) {
			setTabDraft?.( draftKey, undefined );
			return;
		}
		const parked = {};
		dirtySignature.split( ',' ).forEach( ( key ) => {
			parked[ key ] = lists[ key ];
		} );
		setTabDraft?.( draftKey, { lists: parked } );
	}, [ loading, loadError, dirtySignature, lists, draftKey, setTabDraft ] );

	const setNotice = useCallback( ( key, notice ) => {
		setNotices( ( prev ) => ( { ...prev, [ key ]: notice } ) );
	}, [] );

	const updateEntries = useCallback( ( key, updater ) => {
		setLists( ( prev ) =>
			prev[ key ]
				? {
						...prev,
						[ key ]: {
							...prev[ key ],
							entries: updater( prev[ key ].entries ),
						},
					}
				: prev
		);
	}, [] );

	/**
	 * Save one collection.
	 *
	 * @param {string} key            List key.
	 * @param {string} successMessage Notice shown once saved.
	 */
	const save = async ( key, successMessage ) => {
		// A double click can arrive before the busy state renders.
		if ( inFlight.current.has( key ) || ! lists[ key ] ) {
			return;
		}
		inFlight.current.add( key );
		setSavingKeys( ( prev ) => ( { ...prev, [ key ]: true } ) );
		setNotice( key, null );
		const scheduleItemId = key.startsWith( 'item:' )
			? key.slice( 'item:'.length )
			: null;
		const path = scheduleItemId
			? `${ imagesPath( eventDateId ) }/schedule-items/${ scheduleItemId }`
			: `${ imagesPath( eventDateId ) }/event`;
		try {
			const data = await apiFetch( {
				path,
				method: 'PUT',
				data: toPayload( lists[ key ] ),
			} );
			setMeta( metaFromResponse( data ) );
			setLists( ( prev ) => mergeResponse( prev, data, key ) );
			setNotice( key, { status: 'success', message: successMessage } );
		} catch ( err ) {
			// The list stays exactly as edited: nothing was saved.
			setNotice( key, {
				status: 'error',
				message:
					err?.message ||
					__(
						'The images could not be saved. Your changes are still here — try again.',
						'fair-events-experimental'
					),
				index: err?.data?.index,
			} );
		} finally {
			inFlight.current.delete( key );
			setSavingKeys( ( prev ) => {
				const { [ key ]: done, ...rest } = prev; // eslint-disable-line no-unused-vars
				return rest;
			} );
		}
	};

	return {
		loading,
		loadError,
		meta,
		lists,
		notices,
		savingKeys,
		dirtyKeys,
		setNotice,
		updateEntries,
		save,
	};
}
