/**
 * Manage Event photos - Entry Point
 *
 * Adds the Event photos card to Manage Event's Overview and the photos of
 * each programme item to the Schedule tab (#2736). Loaded only while the
 * `event-images` bundle is on; without it neither surface exists and the
 * Schedule tab works on its own.
 *
 * @package FairEventsExperimental
 */

import { __ } from '@wordpress/i18n';
import { addFilter } from '@wordpress/hooks';
import { OWN_CARD_PLACEMENT } from '../components/manageEventPlacement.js';
import { SCHEDULE_PHOTOS_FILTER } from '../components/schedulePhotosFilter.js';
import EventPhotos, { SECTION_NAME } from './EventPhotos.js';
import SchedulePhotos from './SchedulePhotos.js';
import './images.css';

addFilter(
	'fairEvents.manageEvent.detailsSections',
	'fair-events-experimental/event-photos-section',
	( sections, { eventDateId, setTabDirty, getTabDraft, setTabDraft } ) => [
		...sections,
		{
			name: SECTION_NAME,
			title: __( 'Event photos', 'fair-events-experimental' ),
			placement: OWN_CARD_PLACEMENT,
			render: () => (
				<EventPhotos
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

addFilter(
	SCHEDULE_PHOTOS_FILTER,
	'fair-events-experimental/schedule-photos',
	() => SchedulePhotos
);
