/**
 * Manage Event Schedule tab - Entry Point
 *
 * Registers the Schedule tab with the fair-events Manage Event page via a
 * filter. It loads independently of the optional feature bundles.
 *
 * @package FairEventsExperimental
 */

import { __ } from '@wordpress/i18n';
import { addFilter } from '@wordpress/hooks';
import { isLinkOnlyEvent } from 'fair-events-shared/src/event-utils.js';
import EventSchedule from './EventSchedule.js';
import './schedule.css';

addFilter(
	'fairEvents.manageEvent.tabs',
	'fair-events-experimental/schedule-tab',
	(
		tabs,
		{
			eventDate,
			eventDateId,
			setScheduleEnabled,
			setTabDirty,
			getTabDraft,
			setTabDraft,
		}
	) => [
		...tabs,
		{
			name: 'schedule',
			title: __( 'Schedule', 'fair-events-experimental' ),
			// Right after Prices, where the workshops are created.
			order: 22,
			// Always offered, with or without ticketing: the program does
			// not depend on ticket options or prices. An older fair-events
			// never loads this bundle, so the tab stays out there.
			isVisible: true,
			// A series is edited on the series, and a link-only event has
			// no program of its own.
			disabled:
				eventDate?.occurrence_type === 'generated' ||
				isLinkOnlyEvent( eventDate ),
			render: () => (
				<EventSchedule
					eventDateId={ eventDateId }
					eventDate={ eventDate }
					setTabDirty={ setTabDirty }
					getTabDraft={ getTabDraft }
					setTabDraft={ setTabDraft }
					onEnabledChange={ setScheduleEnabled }
				/>
			),
		},
	]
);
