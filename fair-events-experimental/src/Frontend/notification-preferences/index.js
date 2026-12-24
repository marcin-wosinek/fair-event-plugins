/**
 * Notification preferences page - entry point
 *
 * Mounts the page into the shell Frontend\NotificationPreferencesPage
 * renders. The link's token is read from the address's fragment, which
 * never reaches the server or another site.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import { tokenFromHash } from './model.js';
import './notification-preferences.css';

export const ROOT_SELECTOR = '.fair-notification-preferences__app';

/**
 * Mount the page.
 */
export function mount() {
	const root = document.querySelector( ROOT_SELECTOR );
	if ( root ) {
		createRoot( root ).render(
			<App token={ tokenFromHash( window.location.hash ) } />
		);
		// Another link opened in the same tab only changes the fragment.
		window.addEventListener( 'hashchange', () => window.location.reload() );
	}
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
