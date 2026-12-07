/**
 * Production review page - entry point
 *
 * Mounts the review into the shell Frontend\ProductionReviewPage renders.
 * A personal link's token is read from the URL fragment, which never
 * reaches the server; a signed-in review names its event date.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import { tokenFromHash } from './model.js';
import './production-review.css';

export const ROOT_SELECTOR = '.fair-production-review__app';

/**
 * Mount the review into every shell on the page.
 */
export function mount() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( root ) => {
		const access =
			'account' === root.dataset.access
				? {
						type: 'account',
						eventDateId:
							Number.parseInt(
								root.dataset.eventDateId || '',
								10
							) || 0,
					}
				: {
						type: 'link',
						token: tokenFromHash( window.location.hash ),
					};
		createRoot( root ).render( <App access={ access } /> );
	} );
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
