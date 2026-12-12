/**
 * Schedule photos extension point (#2736).
 *
 * @package FairEventsExperimental
 */

/**
 * Filter the Schedule tab applies once per mount for the per-item photo
 * extension: `{ Controller }` from the `event-images` bundle, or null
 * while that bundle is off. See manage-event-images/SchedulePhotos.js.
 */
export const SCHEDULE_PHOTOS_FILTER =
	'fairEventsExperimental.manageEventSchedule.photos';
