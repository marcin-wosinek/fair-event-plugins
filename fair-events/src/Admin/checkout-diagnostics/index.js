/**
 * Checkout Diagnostics page - Entry Point
 *
 * @package FairEvents
 */

import domReady from '@wordpress/dom-ready';
import { createRoot } from '@wordpress/element';

/**
 * Shared dependencies
 *
 * Other entries import the same stylesheet; the query gives this page its
 * own copy in its own style-index.css.
 */
import 'fair-events-shared/src/admin-table/style.css?checkout-diagnostics';

import CheckoutDiagnosticsPage from './CheckoutDiagnosticsPage.js';
import './style.css';

domReady( () => {
	const container = document.getElementById(
		'fair-events-checkout-diagnostics-root'
	);
	if ( container ) {
		createRoot( container ).render( <CheckoutDiagnosticsPage /> );
	}
} );
