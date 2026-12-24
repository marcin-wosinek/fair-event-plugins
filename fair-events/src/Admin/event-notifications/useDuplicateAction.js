/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from '@wordpress/element';

/**
 * Internal dependencies
 */
import { PATH, TYPE_LABELS, errorMessage } from './shared.js';

/**
 * The list's Duplicate action: asks the server for a paused copy of a
 * notification's saved settings, then hands the copy to `onDuplicated`.
 *
 * Unsaved drafts are not copied. Each notification has one request at a
 * time, however often the action is chosen. The list keeps every
 * notification's pending state and failure, so they outlive the row menu.
 *
 * @param {Object}   props
 * @param {Function} props.onDuplicated Receives the copy's configuration payload.
 * @return {Object} `requests`, `{ pending, error }` by notification ID,
 *                  `duplicate( configuration )` and `dismissError( id )`.
 */
export default function useDuplicateAction( { onDuplicated } ) {
	const [ requests, setRequests ] = useState( {} );
	// Guards against a double click firing before the re-render.
	const busy = useRef( new Set() );

	const update = ( id, request ) =>
		setRequests( ( current ) => ( { ...current, [ id ]: request } ) );

	const duplicate = async ( configuration ) => {
		const { id } = configuration;
		if ( busy.current.has( id ) || 'active' !== configuration.state ) {
			return;
		}
		busy.current.add( id );
		update( id, { pending: true, error: null } );
		let copy;
		try {
			copy = await apiFetch( {
				path: `${ PATH }/configurations/${ id }/duplicate`,
				method: 'POST',
			} );
		} catch ( failure ) {
			busy.current.delete( id );
			update( id, {
				pending: false,
				error: sprintf(
					/* translators: 1: notification name, 2: error message */
					__( '“%1$s” was not duplicated: %2$s', 'fair-events' ),
					configuration.name || TYPE_LABELS[ configuration.type ],
					errorMessage(
						failure,
						__(
							'Failed to duplicate the notification. Please try again.',
							'fair-events'
						)
					)
				),
			} );
			return;
		}
		busy.current.delete( id );
		update( id, { pending: false, error: null } );
		onDuplicated( copy );
	};

	const dismissError = ( id ) =>
		update( id, { pending: false, error: null } );

	return { requests, duplicate, dismissError };
}
