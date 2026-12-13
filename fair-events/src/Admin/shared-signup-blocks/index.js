/**
 * Event Signup settings tab - Entry Point (#2577)
 *
 * Adds the Event Signup tab to the Fair Events Settings page through the
 * `fairEvents.settings.tabs` filter. Enqueued as a dependant of the host
 * bundle (with the block editor and Fair Form's question editors), so the
 * filter is in place before the host app mounts, and the editor's weight
 * stays out of the host bundle.
 *
 * @package FairEvents
 */

/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { addFilter } from '@wordpress/hooks';
import { getBlockType } from '@wordpress/blocks';

/**
 * Internal dependencies
 */
import SharedSignupBlocksTab from './SharedSignupBlocksTab.js';
import ClosedSalesPatternsSection from './ClosedSalesPatternsSection.js';
import { registerParentBlock } from './parent-block.js';
import './style.css';

// Text blocks come from WordPress' block library, enqueued as a script
// dependency (not bundled), the way the post editor registers them.
const blockLibrary = window.wp?.blockLibrary;
if ( blockLibrary && ! getBlockType( 'core/paragraph' ) ) {
	blockLibrary.registerCoreBlocks();
}
registerParentBlock();

addFilter(
	'fairEvents.settings.tabs',
	'fair-events/event-signup-tab',
	( tabs ) => [
		...tabs,
		{
			name: 'event-signup',
			title: __( 'Event Signup', 'fair-events' ),
			order: 20,
			render: () => (
				<>
					<SharedSignupBlocksTab />
					<ClosedSalesPatternsSection />
				</>
			),
		},
	]
);
