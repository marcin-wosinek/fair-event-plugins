/**
 * Marketing Tasks admin page - Entry Point
 *
 * @package FairEventsExperimental
 */

/**
 * WordPress dependencies
 */
import domReady from '@wordpress/dom-ready';
import { createRoot } from '@wordpress/element';

/**
 * Shared dependencies
 */
import 'fair-events-shared/src/admin-table/style.css?marketing-tasks';

/**
 * Internal dependencies
 */
import './style.css';
import MarketingTasksPage from './MarketingTasksPage.js';

domReady( () => {
	const rootElement = document.getElementById(
		'fair-events-marketing-tasks-root'
	);
	if ( rootElement ) {
		createRoot( rootElement ).render( <MarketingTasksPage /> );
	}
} );
