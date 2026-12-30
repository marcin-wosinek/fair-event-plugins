/**
 * Request IDs that let the server recognize a repeated request.
 *
 * @package FairAudience
 */

import { useRef } from '@wordpress/element';
import { generateUuid } from 'fair-events-shared/src/uuid.js';

/**
 * Names each attempt to save something. Sending the same data again reuses
 * the ID, so one that was saved without us hearing back is recognized; other
 * data is a new attempt.
 *
 * @return {{idFor: Function, reset: Function}} `idFor( data )` gives the ID; `reset()` ends the attempt.
 */
export default function useRequestId() {
	const attempt = useRef( null );

	return {
		idFor: ( data ) => {
			const key = JSON.stringify( data );
			if ( attempt.current?.key !== key ) {
				attempt.current = { key, id: generateUuid() };
			}
			return attempt.current.id;
		},
		reset: () => {
			attempt.current = null;
		},
	};
}
