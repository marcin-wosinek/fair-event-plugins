/**
 * Marketing admin page - Entry Point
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
import 'fair-events-shared/src/admin-table/style.css?marketing-assets';

/**
 * Internal dependencies
 */
import './style.css';
// The occasion editor reuses the event Marketing tab (#2745).
import '../manage-event-marketing-assets/marketing-assets.css?marketing-occasions';
import '../components/review-requests.css?marketing-occasions';
import MarketingAssetsPage from './MarketingAssetsPage.js';

domReady( () => {
	const rootElement = document.getElementById(
		'fair-events-marketing-assets-root'
	);
	if ( rootElement ) {
		createRoot( rootElement ).render( <MarketingAssetsPage /> );
	}
} );
