/**
 * Production review page - model
 *
 * Production feedback is the marketing review's comment flow, signed in or
 * through a personal link: the same page model (load phase, event, reviewer
 * and each asset's independent draft, pending submission key and comment
 * state), the same token header, without reactions. This module only adds
 * the production REST path; the view renders from the shared model.
 *
 * @package FairEventsExperimental
 */

export {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	TOKEN_HEADER,
	canSendComment,
	initialState,
	loadReview,
	newSubmissionKey,
	reducer,
	requestHeaders,
	tokenFromHash,
} from '../marketing-review/model.js';

/**
 * REST base path of a production review.
 *
 * @param {Object} access `{ type: 'link'|'account', eventDateId }`.
 * @return {string} Path.
 */
export function basePath( access ) {
	return 'account' === access.type
		? `/fair-events/v1/event-dates/${ access.eventDateId }/production-review`
		: '/fair-events/v1/production-review/invitation';
}
