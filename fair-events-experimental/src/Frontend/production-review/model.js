/**
 * Production review page - model
 *
 * Production feedback is the marketing review's comment flow, signed in or
 * through a personal link: the same page model (load phase, event, reviewer
 * and each asset's independent draft, pending submission key and comment
 * state), the same token header, and the same verdict state (#2744), kept
 * per still and per video revision. This module only adds the production
 * REST path and feedback units; the view renders from the shared model.
 *
 * @package FairEventsExperimental
 */

import { reducer as baseReducer } from '../marketing-review/model.js';

export {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	TOKEN_HEADER,
	canSendComment,
	initialState,
	nextReaction,
	loadReview,
	newSubmissionKey,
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

/**
 * Feedback key of a still, or of one revision of a video. Each has its own
 * draft, pending submission key and comment state, so a comment is always
 * written against the exact file the reviewer watched, even when a newer
 * revision arrives while they type.
 *
 * @param {Object}      asset    Asset from the API.
 * @param {Object|null} revision Revision of a video.
 * @return {string} Key.
 */
export const feedbackKey = ( asset, revision ) =>
	revision ? `revision-${ revision.id }` : `asset-${ asset.id }`;

/**
 * Production verdict values.
 */
export const VERDICT_VALUES = { approve: 'approve', reject: 'reject' };

/**
 * The reviewer's own verdict on a still (`revisionId` null) or a revision.
 *
 * @param {Object}      asset      Asset from the API, with `verdicts`.
 * @param {number|null} revisionId Revision ID of a video.
 * @return {string|null} Verdict.
 */
const ownVerdict = ( asset, revisionId ) =>
	( asset.verdicts || [] ).find(
		( verdict ) => ( verdict.revision_id ?? null ) === revisionId
	)?.verdict || null;

/**
 * The feedback units of a review: one per still and one per video revision,
 * in the shape the shared page model keeps feedback for. A new revision
 * has its own unit, so it starts without a verdict.
 *
 * @param {Object[]} assets Assets from the API.
 * @return {Object[]} `{ id, comments, reaction }` units.
 */
export function feedbackUnits( assets ) {
	return ( assets || [] ).flatMap( ( asset ) =>
		'video' === asset.kind
			? ( asset.revisions || [] ).map( ( revision ) => ( {
					id: feedbackKey( asset, revision ),
					comments: ( asset.comments || [] ).filter(
						( comment ) => comment.revision_id === revision.id
					),
					reaction: ownVerdict( asset, revision.id ),
				} ) )
			: [
					{
						id: feedbackKey( asset, null ),
						comments: asset.comments,
						reaction: ownVerdict( asset, null ),
					},
				]
	);
}

/**
 * Page reducer: the shared one, fed feedback units instead of assets. The
 * assets themselves are kept as loaded for the view.
 *
 * @param {Object} state  State.
 * @param {Object} action Action.
 * @return {Object} State.
 */
export function reducer( state, action ) {
	if ( 'loaded' !== action.type ) {
		return baseReducer( state, action );
	}
	const next = baseReducer( state, {
		...action,
		review: {
			...action.review,
			assets: feedbackUnits( action.review.assets ),
		},
	} );
	return { ...next, assets: action.review.assets };
}
