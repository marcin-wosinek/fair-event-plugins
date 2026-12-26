/**
 * WordPress dependencies
 */
import domReady from '@wordpress/dom-ready';
import { createRoot } from '@wordpress/element';

/**
 * Internal dependencies
 */
import BudgetsApp from './BudgetsApp.js';
import './style.scss';
// A query of its own: without one, webpack merges the sheet shared with the
// entries page into that page's bundle only.
import 'fair-events-shared/src/admin-table/style.css?budgets';

/**
 * Initialize the budgets page
 */
domReady( () => {
	const root = document.getElementById( 'fair-finance-budgets-root' );
	if ( root ) {
		createRoot( root ).render( <BudgetsApp /> );
	}
} );
