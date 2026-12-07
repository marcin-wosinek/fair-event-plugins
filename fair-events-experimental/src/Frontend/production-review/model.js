/**
 * Production review page - model
 *
 * Production feedback is the marketing review's comment flow on a
 * signed-in review: the same page model (load phase, event, reviewer and
 * each asset's independent draft, pending submission key and comment
 * state), without reactions. This module only adds the production REST
 * path; the view renders from the shared model.
 *
 * @package FairEventsExperimental
 */

export {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	canSendComment,
	initialState,
	newSubmissionKey,
	reducer,
} from '../marketing-review/model.js';

/**
 * REST base path of a signed-in production review.
 *
 * @param {number} eventDateId Event date ID.
 * @return {string} Path.
 */
export function basePath( eventDateId ) {
	return `/fair-events/v1/event-dates/${ eventDateId }/production-review`;
}
