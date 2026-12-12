/**
 * Manage Event organizer section - Entry Point
 *
 * Adds the organizer to the fair-events Manage Event page's Event Details
 * via a filter (#2305), in its "Organizer and team" card (#2699). Older
 * Fair Events builds ignore the placement and show it above Categories.
 * PHP enqueues this script only for administrators while organizers are
 * available, so the section is absent otherwise.
 *
 * @package FairEventsExperimental
 */

import { addFilter } from '@wordpress/hooks';
import { ORGANIZER_TEAM_PLACEMENT } from '../components/manageEventPlacement.js';
import EventOrganizer, { SECTION_NAME } from './EventOrganizer.js';

addFilter(
	'fairEvents.manageEvent.detailsSections',
	'fair-events-experimental/organizer-section',
	( sections, { eventDateId, setTabDirty, getTabDraft, setTabDraft } ) => [
		...sections,
		{
			name: SECTION_NAME,
			placement: ORGANIZER_TEAM_PLACEMENT,
			render: () => (
				<EventOrganizer
					key={ eventDateId }
					eventDateId={ eventDateId }
					setTabDirty={ setTabDirty }
					getTabDraft={ getTabDraft }
					setTabDraft={ setTabDraft }
				/>
			),
		},
	]
);
