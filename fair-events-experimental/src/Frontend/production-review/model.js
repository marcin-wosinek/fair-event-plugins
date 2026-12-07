/**
 * Production review page - model
 *
 * One model per page holds the load phase, the event and reviewer, and each
 * asset's independent comment state: the draft (kept until it is saved), the
 * pending submission key (reused on a retry so a lost response stores one
 * comment), the phase and the error. The view renders only from it.
 *
 * @package FairEventsExperimental
 */

import {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	newSubmissionKey,
} from '../marketing-review/model.js';

export { FAILED, IDLE, SAVED, SAVING, newSubmissionKey };

/**
 * Whether an asset's comment can be sent now.
 *
 * @param {Object} feedback Asset comment state.
 * @return {boolean} Whether.
 */
export function canSendComment( feedback ) {
	return (
		!! feedback &&
		SAVING !== feedback.phase &&
		/[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( feedback.draft )
	);
}

/**
 * REST base path of a signed-in production review.
 *
 * @param {number} eventDateId Event date ID.
 * @return {string} Path.
 */
export function basePath( eventDateId ) {
	return `/fair-events/v1/event-dates/${ eventDateId }/production-review`;
}

/**
 * Comment state of one loaded asset.
 *
 * @param {Object} asset Asset from the API.
 * @return {Object} State.
 */
function assetState( asset ) {
	return {
		draft: '',
		pendingKey: null,
		phase: IDLE,
		error: null,
		comments: asset.comments || [],
	};
}

/**
 * Initial page state.
 *
 * @return {Object} State.
 */
export function initialState() {
	return {
		phase: 'loading',
		error: null,
		event: null,
		reviewer: '',
		assets: [],
		feedback: {},
	};
}

/**
 * Update one asset's comment state.
 *
 * @param {Object} state   State.
 * @param {number} assetId Asset ID.
 * @param {Object} changes Changes.
 * @return {Object} State.
 */
function patchAsset( state, assetId, changes ) {
	const current = state.feedback[ assetId ];
	if ( ! current ) {
		return state;
	}
	return {
		...state,
		feedback: {
			...state.feedback,
			[ assetId ]: { ...current, ...changes },
		},
	};
}

/**
 * Page reducer.
 *
 * @param {Object} state  State.
 * @param {Object} action Action.
 * @return {Object} State.
 */
export function reducer( state, action ) {
	switch ( action.type ) {
		case 'loaded': {
			const feedback = {};
			action.review.assets.forEach( ( asset ) => {
				feedback[ asset.id ] = state.feedback[ asset.id ]
					? {
							...state.feedback[ asset.id ],
							comments: asset.comments || [],
						}
					: assetState( asset );
			} );
			return {
				...state,
				phase: 'ready',
				error: null,
				event: action.review.event,
				reviewer: action.review.reviewer,
				assets: action.review.assets,
				feedback,
			};
		}
		case 'load-failed':
			return { ...state, phase: 'error', error: action.message };
		case 'draft': {
			const current = state.feedback[ action.assetId ];
			if ( ! current || SAVING === current.phase ) {
				return state;
			}
			// Changed text is a new submission: a retry of the old key would
			// return the comment stored for the old text.
			return patchAsset( state, action.assetId, {
				draft: action.text,
				pendingKey:
					action.text === current.draft ? current.pendingKey : null,
				phase: SAVED === current.phase ? IDLE : current.phase,
			} );
		}
		case 'comment-start':
			return patchAsset( state, action.assetId, {
				pendingKey: action.key,
				phase: SAVING,
				error: null,
			} );
		case 'comment-saved': {
			const current = state.feedback[ action.assetId ];
			if ( ! current ) {
				return state;
			}
			const known = current.comments.some(
				( comment ) => comment.id === action.comment.id
			);
			return patchAsset( state, action.assetId, {
				draft: '',
				pendingKey: null,
				phase: SAVED,
				error: null,
				comments: known
					? current.comments
					: [ ...current.comments, action.comment ],
			} );
		}
		case 'comment-failed':
			// The draft and the pending key stay for a retry.
			return patchAsset( state, action.assetId, {
				phase: FAILED,
				error: action.message,
			} );
		default:
			return state;
	}
}
