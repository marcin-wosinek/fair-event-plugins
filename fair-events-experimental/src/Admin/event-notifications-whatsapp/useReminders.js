/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

/**
 * Internal dependencies
 */
import { PATH } from '../whatsapp-reminders/model.js';

/**
 * The WhatsApp feeds as the reminders endpoint lists them: each feed with
 * its weekly summary and, while the `whatsapp` bundle is on, its reminder,
 * plus the connection, collaborators and run history.
 *
 * @return {Object} `data`, `error`, `refreshing`, `load()` and
 *     `replaceFeed( feed )`, which shows a saved feed until the next read.
 */
export default function useReminders() {
	const [ data, setData ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ refreshing, setRefreshing ] = useState( false );
	// A read answered after a newer one was issued is out of date.
	const issued = useRef( 0 );

	const load = useCallback( async () => {
		const requested = ++issued.current;
		setRefreshing( true );
		try {
			const next = await apiFetch( { path: PATH } );
			if ( requested === issued.current ) {
				setData( next );
				setError( null );
			}
		} catch ( failure ) {
			if ( requested === issued.current ) {
				setError(
					failure?.message ||
						__(
							'The WhatsApp feeds could not be loaded.',
							'fair-events-experimental'
						)
				);
			}
		}
		if ( requested === issued.current ) {
			setRefreshing( false );
		}
	}, [] );

	useEffect( () => {
		load();
	}, [ load ] );

	const replaceFeed = useCallback( ( feed ) => {
		setData( ( current ) =>
			current
				? {
						...current,
						feeds: current.feeds.map( ( shown ) =>
							shown.source_id === feed.source_id ? feed : shown
						),
					}
				: current
		);
	}, [] );

	return { data, error, refreshing, load, replaceFeed };
}
