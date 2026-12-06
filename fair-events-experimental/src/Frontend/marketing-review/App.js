/**
 * Design feedback page - view
 *
 * Loads the reviewer's asset versions through a personal link or a
 * signed-in account, and lets them download each version's files and send
 * written feedback and a reaction, each on its own. Renders only from the
 * page model.
 *
 * @package FairEventsExperimental
 */

import { useEffect, useReducer, useRef } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	FAILED,
	SAVED,
	SAVING,
	basePath,
	canSendComment,
	initialState,
	memberName,
	newSubmissionKey,
	nextReaction,
	reducer,
	requestHeaders,
} from './model.js';

const errorMessage = ( err, fallback ) => err?.message || fallback;

export default function App( { access } ) {
	const [ state, dispatch ] = useReducer( reducer, undefined, initialState );
	const inFlight = useRef( {} );

	useEffect( () => {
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
		apiFetch( {
			path: basePath( access ),
			headers: requestHeaders( access ),
		} )
			.then( ( review ) => dispatch( { type: 'loaded', review } ) )
			.catch( ( err ) =>
				dispatch( {
					type: 'load-failed',
					message: errorMessage(
						err,
						__(
							'The designs could not be loaded. Check your connection and reload the page.',
							'fair-events-experimental'
						)
					),
				} )
			);
	}, [ access ] );

	const sendComment = async ( assetId ) => {
		const feedback = state.feedback[ assetId ];
		const guard = `comment-${ assetId }`;
		if ( inFlight.current[ guard ] || ! canSendComment( feedback ) ) {
			return;
		}
		inFlight.current[ guard ] = true;
		const key = feedback.pendingKey || newSubmissionKey();
		dispatch( { type: 'comment-start', assetId, key } );
		try {
			const comment = await apiFetch( {
				path: `${ basePath( access ) }/assets/${ assetId }/comments`,
				method: 'POST',
				headers: requestHeaders( access ),
				data: { body: feedback.draft, submission_key: key },
			} );
			dispatch( { type: 'comment-saved', assetId, comment } );
		} catch ( err ) {
			dispatch( {
				type: 'comment-failed',
				assetId,
				message: errorMessage(
					err,
					__(
						'Your feedback was not sent. Your text is kept — try again.',
						'fair-events-experimental'
					)
				),
			} );
		} finally {
			inFlight.current[ guard ] = false;
		}
	};

	const react = async ( assetId, clicked ) => {
		const feedback = state.feedback[ assetId ];
		const guard = `reaction-${ assetId }`;
		if ( inFlight.current[ guard ] || ! feedback ) {
			return;
		}
		inFlight.current[ guard ] = true;
		const reaction = nextReaction( feedback.reaction, clicked );
		dispatch( { type: 'reaction-start', assetId, reaction } );
		try {
			const result = await apiFetch( {
				path: `${ basePath( access ) }/assets/${ assetId }/reaction`,
				method: 'PUT',
				headers: requestHeaders( access ),
				data: { reaction },
			} );
			dispatch( {
				type: 'reaction-saved',
				assetId,
				reaction: result.reaction,
			} );
		} catch ( err ) {
			dispatch( {
				type: 'reaction-failed',
				assetId,
				message: errorMessage(
					err,
					__(
						'Your reaction was not saved. Try again.',
						'fair-events-experimental'
					)
				),
			} );
		} finally {
			inFlight.current[ guard ] = false;
		}
	};

	if ( 'loading' === state.phase ) {
		return (
			<p className="fair-marketing-review__notice" role="status">
				{ __( 'Loading the designs…', 'fair-events-experimental' ) }
			</p>
		);
	}

	if ( 'error' === state.phase ) {
		return (
			<p
				className="fair-marketing-review__notice fair-marketing-review__notice--error"
				role="alert"
			>
				{ state.error }
			</p>
		);
	}

	return (
		<>
			<div className="fair-marketing-review__intro">
				<p className="fair-marketing-review__event">
					{ state.event.title ||
						__( '(untitled event)', 'fair-events-experimental' ) }
				</p>
				<p>
					{ sprintf(
						/* translators: %s: reviewer name */
						__(
							'Reviewing as %s. Download the files, choose a reaction and write what you think about each design. Only the organizers see your feedback.',
							'fair-events-experimental'
						),
						memberName( state.reviewer )
					) }
				</p>
			</div>
			{ 0 === state.assets.length && (
				<p className="fair-marketing-review__notice" role="status">
					{ __(
						'There are no designs to review here at the moment.',
						'fair-events-experimental'
					) }
				</p>
			) }
			<ul className="fair-marketing-review__list">
				{ state.assets.map( ( asset ) => (
					<AssetReview
						key={ asset.id }
						asset={ asset }
						feedback={ state.feedback[ asset.id ] }
						onDraft={ ( text ) =>
							dispatch( {
								type: 'draft',
								assetId: asset.id,
								text,
							} )
						}
						onSend={ () => sendComment( asset.id ) }
						onReact={ ( reaction ) => react( asset.id, reaction ) }
					/>
				) ) }
			</ul>
		</>
	);
}

function AssetReview( { asset, feedback, onDraft, onSend, onReact } ) {
	const fieldId = `fair-marketing-review-comment-${ asset.id }`;
	const label =
		asset.label?.trim() ||
		__( '(no use case)', 'fair-events-experimental' );
	const savingReaction = SAVING === feedback.reactionPhase;
	const shownReaction = savingReaction
		? feedback.pendingReaction
		: feedback.reaction;

	const reactionLabels = {
		love: __( 'I love it', 'fair-events-experimental' ),
		dislike: __( 'Please don’t', 'fair-events-experimental' ),
	};

	return (
		<li className="fair-marketing-review__card">
			<h2 className="fair-marketing-review__label">{ label }</h2>
			{ asset.image && (
				<img
					className="fair-marketing-review__image"
					src={ asset.image.url }
					alt={ asset.image.alt || '' }
				/>
			) }
			{ asset.image?.filename && (
				<p className="fair-marketing-review__filename">
					{ asset.image.filename }
				</p>
			) }
			{ asset.text &&
				( 'html' === asset.text_format ? (
					<div
						className="fair-marketing-review__text"
						// Sanitized on the server with the asset text rules.
						dangerouslySetInnerHTML={ { __html: asset.text } }
					/>
				) : (
					<p className="fair-marketing-review__text">
						{ asset.text }
					</p>
				) ) }
			{ ( asset.image || asset.source ) && (
				<p className="fair-marketing-review__downloads">
					{ asset.image && (
						<a
							href={ asset.image.url }
							download={ asset.image.filename || true }
						>
							{ 'image/jpeg' === asset.image.mime_type
								? __(
										'Download JPEG',
										'fair-events-experimental'
									)
								: __(
										'Download PNG',
										'fair-events-experimental'
									) }
						</a>
					) }
					{ asset.source && (
						<a
							href={ asset.source.url }
							download={ asset.source.filename || true }
						>
							{ __(
								'Download SVG source',
								'fair-events-experimental'
							) }
						</a>
					) }
				</p>
			) }

			<div
				className="fair-marketing-review__reactions"
				role="group"
				aria-label={ sprintf(
					/* translators: %s: asset use case */
					__( 'Your reaction to %s', 'fair-events-experimental' ),
					label
				) }
			>
				{ [ 'love', 'dislike' ].map( ( reaction ) => (
					<button
						key={ reaction }
						type="button"
						className="fair-marketing-review__reaction"
						aria-pressed={ shownReaction === reaction }
						disabled={ savingReaction }
						onClick={ () => onReact( reaction ) }
					>
						{ reactionLabels[ reaction ] }
					</button>
				) ) }
			</div>
			{ SAVED === feedback.reactionPhase && (
				<p className="fair-marketing-review__status" role="status">
					{ feedback.reaction
						? sprintf(
								/* translators: %s: reaction, e.g. "I love it" */
								__(
									'Reaction saved: %s.',
									'fair-events-experimental'
								),
								reactionLabels[ feedback.reaction ]
							)
						: __(
								'Reaction removed.',
								'fair-events-experimental'
							) }
				</p>
			) }
			{ FAILED === feedback.reactionPhase && (
				<p
					className="fair-marketing-review__status fair-marketing-review__status--error"
					role="alert"
				>
					{ feedback.reactionError }
				</p>
			) }

			{ feedback.comments.length > 0 && (
				<div className="fair-marketing-review__comments">
					<h3>
						{ __( 'Your feedback', 'fair-events-experimental' ) }
					</h3>
					<ul>
						{ feedback.comments.map( ( comment ) => (
							<li key={ comment.id }>{ comment.body }</li>
						) ) }
					</ul>
				</div>
			) }

			<form
				className="fair-marketing-review__form"
				onSubmit={ ( event ) => {
					event.preventDefault();
					onSend();
				} }
			>
				<label htmlFor={ fieldId }>
					{ __( 'Written feedback', 'fair-events-experimental' ) }
				</label>
				<textarea
					id={ fieldId }
					rows={ 4 }
					value={ feedback.draft }
					readOnly={ SAVING === feedback.commentPhase }
					onChange={ ( event ) => onDraft( event.target.value ) }
				/>
				<button
					type="submit"
					className="fair-marketing-review__send"
					disabled={ ! canSendComment( feedback ) }
				>
					{ SAVING === feedback.commentPhase
						? __( 'Sending…', 'fair-events-experimental' )
						: __( 'Send feedback', 'fair-events-experimental' ) }
				</button>
				{ SAVED === feedback.commentPhase && (
					<p className="fair-marketing-review__status" role="status">
						{ __(
							'Thanks — your feedback was sent.',
							'fair-events-experimental'
						) }
					</p>
				) }
				{ FAILED === feedback.commentPhase && (
					<p
						className="fair-marketing-review__status fair-marketing-review__status--error"
						role="alert"
					>
						{ feedback.commentError }
					</p>
				) }
			</form>
		</li>
	);
}
