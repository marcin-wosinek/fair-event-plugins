/**
 * Production review page - entry point
 *
 * Mounts the review into the shell Frontend\ProductionReviewPage renders.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import './production-review.css';

export const ROOT_SELECTOR = '.fair-production-review__app';

/**
 * Mount the review into every shell on the page.
 */
export function mount() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( root ) => {
		const eventDateId =
			Number.parseInt( root.dataset.eventDateId || '', 10 ) || 0;
		createRoot( root ).render( <App eventDateId={ eventDateId } /> );
	} );
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
