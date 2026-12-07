/**
 * Design feedback page - entry point
 *
 * Mounts the review into the shell Frontend\MarketingReviewPage renders.
 * A personal link's token is read from the URL fragment, which never
 * reaches the server; a signed-in review names its event date.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import { accessFromPage } from './model.js';
import './marketing-review.css';

export const ROOT_SELECTOR = '.fair-marketing-review__app';

/**
 * Mount the review into every shell on the page.
 */
export function mount() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( root ) => {
		const access = accessFromPage( root.dataset, window.location.hash );
		createRoot( root ).render( <App access={ access } /> );
	} );
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
