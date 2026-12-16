/**
 * Marketing feedback page - model
 *
 * One model per page holds the load phase, the reviewer and the revisions
 * they review (#2733; kept as `assets`), and each revision's independent
 * feedback state: the comment draft (kept
 * until it is saved), its pending submission key (reused on a retry so a
 * lost response stores one comment), the comment phase and error, and the
 * current verdict (kept as `reaction`) with its own phase and error.
 * The view renders only from it.
 *
 * @package FairEventsExperimental
 */

import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

export const IDLE = 'idle';
export const SAVING = 'saving';
export const SAVED = 'saved';
export const FAILED = 'failed';

export const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';

export const REACTIONS = [ 'approve', 'reject' ];

/**
 * The token of a personal link, from the page URL's fragment.
 *
 * @param {string} hash `window.location.hash`.
 * @return {string} Token, '' when missing.
 */
export function tokenFromHash( hash ) {
	const raw = String( hash || '' ).replace( /^#/, '' );
	try {
		return decodeURIComponent( raw ).trim();
	} catch {
		return '';
	}
}

/**
 * How a review page is opened: a signed-in review of one event date or of
 * one marketing occasion (#2745), or a personal link whose token is in the
 * URL fragment.
 *
 * @param {Object} dataset `data-*` attributes of the mount point.
 * @param {string} hash    `window.location.hash`.
 * @return {Object} `{ type: 'account', eventDateId }`, `{ type: 'occasion', occasionId }`
 *                  or `{ type: 'link', token }`.
 */
export function accessFromPage( dataset, hash ) {
	if ( 'occasion' === dataset.access ) {
		return {
			type: 'occasion',
			occasionId: Number.parseInt( dataset.occasionId || '', 10 ) || 0,
		};
	}
	return 'account' === dataset.access
		? {
				type: 'account',
				eventDateId:
					Number.parseInt( dataset.eventDateId || '', 10 ) || 0,
			}
		: { type: 'link', token: tokenFromHash( hash ) };
}

/**
 * REST base path of a review.
 *
 * @param {Object} access `{ type: 'link'|'account'|'occasion', eventDateId, occasionId }`.
 * @return {string} Path.
 */
export function basePath( access ) {
	if ( 'occasion' === access.type ) {
		return `/fair-events/v1/marketing-occasions/${ access.occasionId }/marketing-review`;
	}
	return 'account' === access.type
		? `/fair-events/v1/event-dates/${ access.eventDateId }/marketing-review`
		: '/fair-events/v1/marketing-review/invitation';
}

/**
 * Request headers for a review's API calls.
 *
 * @param {Object} access `{ type, token }`.
 * @return {Object} Headers.
 */
export function requestHeaders( access ) {
	return 'link' === access.type ? { [ TOKEN_HEADER ]: access.token } : {};
}

/**
 * Load a review and report the outcome to the page reducer. A personal
 * link without its token fails at once with an actionable message.
 *
 * @param {Object}   access   `{ type, token, eventDateId }`.
 * @param {string}   path     REST path of the review.
 * @param {Function} dispatch Page reducer dispatch.
 * @param {string}   fallback Message when the server gives none.
 * @return {Promise<void>} Resolves once the outcome was dispatched.
 */
export async function loadReview( access, path, dispatch, fallback ) {
	if ( 'link' === access.type && ! access.token ) {
		dispatch( {
			type: 'load-failed',
			message: __(
				'This review link is incomplete. Open the full link you were sent.',
				'fair-events-experimental'
			),
		} );
		return;
	}
	try {
		const review = await apiFetch( {
			path,
			headers: requestHeaders( access ),
		} );
		dispatch( { type: 'loaded', review } );
	} catch ( err ) {
		dispatch( {
			type: 'load-failed',
			message: err?.message || fallback,
		} );
	}
}

/**
 * Feedback state of one loaded asset.
 *
 * @param {Object} asset Asset from the API.
 * @return {Object} Asset feedback state.
 */
function assetState( asset ) {
	return {
		draft: '',
		pendingKey: null,
		commentPhase: IDLE,
		commentError: null,
		comments: asset.comments || [],
		reaction: asset.verdict || null,
		reactionPhase: IDLE,
		reactionError: null,
		pendingReaction: null,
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
		reviewer: null,
		assets: [],
		feedback: {},
	};
}

/**
 * Update one asset's feedback state.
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
			action.review.revisions.forEach( ( asset ) => {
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
				assets: action.review.revisions,
				feedback,
			};
		}
		case 'load-failed':
			return { ...state, phase: 'error', error: action.message };
		case 'draft': {
			const current = state.feedback[ action.assetId ];
			if ( ! current || SAVING === current.commentPhase ) {
				return state;
			}
			// Changed text is a new submission: a retry of the old key
			// would return the comment stored for the old text.
			return patchAsset( state, action.assetId, {
				draft: action.text,
				pendingKey:
					action.text === current.draft ? current.pendingKey : null,
				commentPhase:
					SAVED === current.commentPhase
						? IDLE
						: current.commentPhase,
			} );
		}
		case 'comment-start':
			return patchAsset( state, action.assetId, {
				pendingKey: action.key,
				commentPhase: SAVING,
				commentError: null,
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
				commentPhase: SAVED,
				commentError: null,
				comments: known
					? current.comments
					: [ ...current.comments, action.comment ],
			} );
		}
		case 'comment-failed':
			// The draft and the pending key stay for a retry.
			return patchAsset( state, action.assetId, {
				commentPhase: FAILED,
				commentError: action.message,
			} );
		case 'reaction-start':
			return patchAsset( state, action.assetId, {
				pendingReaction: action.reaction,
				reactionPhase: SAVING,
				reactionError: null,
			} );
		case 'reaction-saved':
			return patchAsset( state, action.assetId, {
				reaction: action.reaction,
				pendingReaction: null,
				reactionPhase: SAVED,
				reactionError: null,
			} );
		case 'reaction-failed':
			return patchAsset( state, action.assetId, {
				pendingReaction: null,
				reactionPhase: FAILED,
				reactionError: action.message,
			} );
		default:
			return state;
	}
}

/**
 * Whether an asset's comment can be sent now.
 *
 * @param {Object} feedback Asset feedback state.
 * @return {boolean} Whether.
 */
export function canSendComment( feedback ) {
	return (
		!! feedback &&
		SAVING !== feedback.commentPhase &&
		/[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( feedback.draft )
	);
}

/**
 * The reaction a click on a button sets: clicking the current one clears it.
 *
 * @param {string|null} current Current reaction.
 * @param {string}      clicked Clicked reaction.
 * @return {string|null} New reaction.
 */
export function nextReaction( current, clicked ) {
	return current === clicked ? null : clicked;
}

/**
 * A new submission key.
 *
 * @return {string} UUID.
 */
export function newSubmissionKey() {
	if ( window.crypto?.randomUUID ) {
		return window.crypto.randomUUID();
	}
	const bytes = new Uint8Array( 16 );
	window.crypto.getRandomValues( bytes );
	const hex = Array.from( bytes, ( b ) =>
		b.toString( 16 ).padStart( 2, '0' )
	).join( '' );
	// Version 4, RFC 4122 variant ('8'–'b').
	const variant = '89ab'[ bytes[ 8 ] % 4 ];
	return [
		hex.slice( 0, 8 ),
		hex.slice( 8, 12 ),
		`4${ hex.slice( 13, 16 ) }`,
		`${ variant }${ hex.slice( 17, 20 ) }`,
		hex.slice( 20, 32 ),
	].join( '-' );
}

/**
 * A team member's name.
 *
 * @param {Object|null} member `{ name, surname }`.
 * @return {string} Name.
 */
export function memberName( member ) {
	return [ member?.name, member?.surname ]
		.filter( ( part ) => part && part.trim() )
		.join( ' ' );
}
