/**
 * Production review page - view
 *
 * Loads the videos and stills of an event date for a signed-in team member
 * or a personal link, lets them play or download each file, and approve or
 * reject and send written feedback on each still and on each video revision
 * on its own. Renders only
 * from the page model.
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
	feedbackKey,
	initialState,
	loadReview,
	newSubmissionKey,
	nextReaction,
	reducer,
	requestHeaders,
	VERDICT_VALUES,
} from './model.js';
import Verdict from '../marketing-review/Verdict.js';

const errorMessage = ( err, fallback ) => err?.message || fallback;

const unavailableNotice = __(
	'This file is no longer in the Media Library.',
	'fair-events-experimental'
);

export default function App( { access } ) {
	const [ state, dispatch ] = useReducer( reducer, undefined, initialState );
	const inFlight = useRef( {} );

	useEffect( () => {
		void loadReview(
			access,
			basePath( access ),
			dispatch,
			__(
				'The production assets could not be loaded. Check your connection and reload the page.',
				'fair-events-experimental'
			)
		);
	}, [ access ] );

	const sendComment = async ( asset, revision ) => {
		const unit = feedbackKey( asset, revision );
		const feedback = state.feedback[ unit ];
		const guard = `comment-${ unit }`;
		if ( inFlight.current[ guard ] || ! canSendComment( feedback ) ) {
			return;
		}
		inFlight.current[ guard ] = true;
		const key = feedback.pendingKey || newSubmissionKey();
		dispatch( { type: 'comment-start', assetId: unit, key } );
		try {
			const comment = await apiFetch( {
				path: `${ basePath( access ) }/assets/${ asset.id }/comments`,
				method: 'POST',
				headers: requestHeaders( access ),
				data: {
					body: feedback.draft,
					submission_key: key,
					...( revision ? { revision_id: revision.id } : {} ),
				},
			} );
			dispatch( { type: 'comment-saved', assetId: unit, comment } );
		} catch ( err ) {
			dispatch( {
				type: 'comment-failed',
				assetId: unit,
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

	const setVerdict = async ( asset, revision, clicked ) => {
		const unit = feedbackKey( asset, revision );
		const feedback = state.feedback[ unit ];
		const guard = `verdict-${ unit }`;
		if ( inFlight.current[ guard ] || ! feedback ) {
			return;
		}
		inFlight.current[ guard ] = true;
		const verdict = nextReaction( feedback.reaction, clicked );
		dispatch( {
			type: 'reaction-start',
			assetId: unit,
			reaction: verdict,
		} );
		try {
			const result = await apiFetch( {
				path: `${ basePath( access ) }/assets/${ asset.id }/verdict`,
				method: 'PUT',
				headers: requestHeaders( access ),
				data: {
					verdict,
					...( revision ? { revision_id: revision.id } : {} ),
				},
			} );
			dispatch( {
				type: 'reaction-saved',
				assetId: unit,
				reaction: result.verdict,
			} );
		} catch ( err ) {
			// The last confirmed verdict and any comment draft stay.
			dispatch( {
				type: 'reaction-failed',
				assetId: unit,
				message: errorMessage(
					err,
					__(
						'Your verdict was not saved. Try again.',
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
			<p className="fair-production-review__notice" role="status">
				{ __(
					'Loading the production assets…',
					'fair-events-experimental'
				) }
			</p>
		);
	}

	if ( 'error' === state.phase ) {
		return (
			<p
				className="fair-production-review__notice fair-production-review__notice--error"
				role="alert"
			>
				{ state.error }
			</p>
		);
	}

	return (
		<>
			<div className="fair-production-review__intro">
				<p className="fair-production-review__event">
					{ state.event.title ||
						__( '(untitled event)', 'fair-events-experimental' ) }
				</p>
				<p>
					{ sprintf(
						/* translators: %s: reviewer name */
						'link' === access.type
							? __(
									'Reviewing as %s. Play or download the files, then approve or reject each one and write what you think. The organizers see your feedback.',
									'fair-events-experimental'
								)
							: __(
									'Signed in as %s. Play or download the files, then approve or reject each one and write what you think. The organizers see your feedback.',
									'fair-events-experimental'
								),
						state.reviewer
					) }
				</p>
			</div>
			{ 0 === state.assets.length && (
				<p className="fair-production-review__notice" role="status">
					{ __(
						'There are no production assets for this event yet.',
						'fair-events-experimental'
					) }
				</p>
			) }
			<ul className="fair-production-review__list">
				{ state.assets.map( ( asset ) =>
					'video' === asset.kind ? (
						<VideoReview
							key={ asset.id }
							asset={ asset }
							feedback={ state.feedback }
							dispatch={ dispatch }
							onSend={ sendComment }
							onVerdict={ setVerdict }
						/>
					) : (
						<AssetReview
							key={ asset.id }
							asset={ asset }
							feedback={ state.feedback[ feedbackKey( asset ) ] }
							onDraft={ ( text ) =>
								dispatch( {
									type: 'draft',
									assetId: feedbackKey( asset ),
									text,
								} )
							}
							onSend={ () => sendComment( asset, null ) }
							onVerdict={ ( value ) =>
								setVerdict( asset, null, value )
							}
						/>
					)
				) }
			</ul>
		</>
	);
}

function FileMissing() {
	return (
		<p className="fair-production-review__unavailable" role="status">
			{ unavailableNotice }
		</p>
	);
}

function VideoFile( { revision } ) {
	const { video } = revision;
	if ( ! video?.available ) {
		return <FileMissing />;
	}
	return (
		<>
			{ /* eslint-disable-next-line jsx-a11y/media-has-caption -- The organizers' cut has no caption track to offer. */ }
			<video
				className="fair-production-review__video"
				controls
				preload="metadata"
				src={ video.url }
			/>
			<p className="fair-production-review__downloads">
				<a href={ video.url } download={ video.filename || true }>
					{ sprintf(
						/* translators: %d: revision number */
						__(
							'Download revision %d',
							'fair-events-experimental'
						),
						revision.number
					) }
				</a>
			</p>
		</>
	);
}

function VideoRevision( {
	asset,
	revision,
	feedback,
	dispatch,
	onSend,
	onVerdict,
} ) {
	const unit = feedbackKey( asset, revision );
	return (
		<>
			<VideoFile revision={ revision } />
			<Verdict
				prefix="fair-production-review"
				target={ sprintf(
					/* translators: 1: video name, 2: revision number */
					__( '%1$s, revision %2$d', 'fair-events-experimental' ),
					asset.title,
					revision.number
				) }
				feedback={ feedback[ unit ] }
				values={ VERDICT_VALUES }
				onSet={ ( value ) => onVerdict( asset, revision, value ) }
			/>
			<FeedbackForm
				fieldId={ `fair-production-review-comment-${ unit }` }
				feedback={ feedback[ unit ] }
				onDraft={ ( text ) =>
					dispatch( { type: 'draft', assetId: unit, text } )
				}
				onSend={ () => onSend( asset, revision ) }
			/>
		</>
	);
}

function VideoReview( { asset, feedback, dispatch, onSend, onVerdict } ) {
	const [ current, ...earlier ] = asset.revisions;

	return (
		<li className="fair-production-review__card">
			<h2 className="fair-production-review__label">{ asset.title }</h2>
			{ current && (
				<>
					<h3 className="fair-production-review__revision">
						{ sprintf(
							/* translators: %d: revision number */
							__(
								'Current revision (%d)',
								'fair-events-experimental'
							),
							current.number
						) }
					</h3>
					<VideoRevision
						asset={ asset }
						revision={ current }
						feedback={ feedback }
						dispatch={ dispatch }
						onSend={ onSend }
						onVerdict={ onVerdict }
					/>
				</>
			) }
			{ earlier.length > 0 && (
				<details className="fair-production-review__history">
					<summary>
						{ sprintf(
							/* translators: %d: number of earlier revisions */
							__(
								'Earlier revisions (%d)',
								'fair-events-experimental'
							),
							earlier.length
						) }
					</summary>
					{ earlier.map( ( revision ) => (
						<div key={ revision.id }>
							<h3 className="fair-production-review__revision">
								{ sprintf(
									/* translators: %d: revision number */
									__(
										'Revision %d',
										'fair-events-experimental'
									),
									revision.number
								) }
							</h3>
							<VideoRevision
								asset={ asset }
								revision={ revision }
								feedback={ feedback }
								dispatch={ dispatch }
								onSend={ onSend }
								onVerdict={ onVerdict }
							/>
						</div>
					) ) }
				</details>
			) }
		</li>
	);
}

function AssetReview( { asset, feedback, onDraft, onSend, onVerdict } ) {
	const { image, source } = asset;

	return (
		<li className="fair-production-review__card">
			<h2 className="fair-production-review__label">{ asset.title }</h2>
			{ image &&
				( image.available ? (
					<img
						className="fair-production-review__image"
						src={ image.url }
						alt={ image.alt || asset.title }
					/>
				) : (
					<FileMissing />
				) ) }
			{ ( image?.available || source?.available ) && (
				<p className="fair-production-review__downloads">
					{ image?.available && (
						<a
							href={ image.url }
							download={ image.filename || true }
						>
							{ __( 'Download PNG', 'fair-events-experimental' ) }
						</a>
					) }
					{ source?.available && (
						<a
							href={ source.url }
							download={ source.filename || true }
						>
							{ __(
								'Download SVG source',
								'fair-events-experimental'
							) }
						</a>
					) }
				</p>
			) }
			{ source && ! source.available && <FileMissing /> }
			<Verdict
				prefix="fair-production-review"
				target={ asset.title }
				feedback={ feedback }
				values={ VERDICT_VALUES }
				onSet={ onVerdict }
			/>
			<FeedbackForm
				fieldId={ `fair-production-review-comment-${ feedbackKey(
					asset
				) }` }
				feedback={ feedback }
				onDraft={ onDraft }
				onSend={ onSend }
			/>
		</li>
	);
}

function FeedbackForm( { fieldId, feedback, onDraft, onSend } ) {
	return (
		<>
			{ feedback.comments.length > 0 && (
				<div className="fair-production-review__comments">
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
				className="fair-production-review__form"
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
					className="fair-production-review__send"
					disabled={ ! canSendComment( feedback ) }
				>
					{ SAVING === feedback.commentPhase
						? __( 'Sending…', 'fair-events-experimental' )
						: __( 'Send feedback', 'fair-events-experimental' ) }
				</button>
				{ SAVED === feedback.commentPhase && (
					<p className="fair-production-review__status" role="status">
						{ __(
							'Thanks — your feedback was sent.',
							'fair-events-experimental'
						) }
					</p>
				) }
				{ FAILED === feedback.commentPhase && (
					<p
						className="fair-production-review__status fair-production-review__status--error"
						role="alert"
					>
						{ feedback.commentError }
					</p>
				) }
			</form>
		</>
	);
}
