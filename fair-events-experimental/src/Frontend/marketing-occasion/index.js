/**
 * Marketing occasion page - entry point
 *
 * Mounts the read-only occasion into the shell
 * Frontend\MarketingOccasionPage renders.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import '../marketing-assets/marketing-assets.css';
import './marketing-occasion.css';

export const ROOT_SELECTOR = '.fair-marketing-occasion__app';

/**
 * Mount the occasion into every shell on the page.
 */
export function mount() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( root ) => {
		createRoot( root ).render(
			<App occasionId={ Number( root.dataset.occasionId ) } />
		);
	} );
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
