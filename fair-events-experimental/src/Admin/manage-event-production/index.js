/**
 * Manage Event Production tab - Entry Point
 *
 * Registers the Production tab with the fair-events Manage Event page.
 * Loaded while the marketing assets and team members bundles are on, for
 * administrators.
 *
 * @package FairEventsExperimental
 */

import { __ } from '@wordpress/i18n';
import { addFilter } from '@wordpress/hooks';
import Production, { TAB_NAME } from './Production.js';
import './production.css';
import '../components/review-requests.css?production';

addFilter(
	'fairEvents.manageEvent.tabs',
	'fair-events-experimental/production-tab',
	( tabs, { eventDateId, eventTitle } ) => [
		...tabs,
		{
			name: TAB_NAME,
			title: __( 'Production', 'fair-events-experimental' ),
			// After Marketing.
			order: 26,
			// Every date has its own production assets.
			isVisible: true,
			render: () => (
				<Production
					eventDateId={ eventDateId }
					eventTitle={ eventTitle }
				/>
			),
		},
	]
);
