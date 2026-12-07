/**
 * Production review page - view
 *
 * Loads the final video and stills of an event date for a signed-in team
 * member, lets them play or download each file, and send written feedback on
 * each asset on its own. Renders only from the page model.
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
	newSubmissionKey,
	reducer,
	requestHeaders,
} from './model.js';

const errorMessage = ( err, fallback ) => err?.message || fallback;

const unavailableNotice = __(
	'This file is no longer in the Media Library.',
	'fair-events-experimental'
);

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
							'The production assets could not be loaded. Check your connection and reload the page.',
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
									'Reviewing as %s. Play or download the files and write what you think about each one. The organizers see your feedback.',
									'fair-events-experimental'
								)
							: __(
									'Signed in as %s. Play or download the files and write what you think about each one. The organizers see your feedback.',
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
					/>
				) ) }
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

function AssetReview( { asset, feedback, onDraft, onSend } ) {
	const fieldId = `fair-production-review-comment-${ asset.id }`;
	const { video, image, source } = asset;

	return (
		<li className="fair-production-review__card">
			<h2 className="fair-production-review__label">{ asset.title }</h2>
			{ video &&
				( video.available ? (
					<>
						{ /* eslint-disable-next-line jsx-a11y/media-has-caption -- The organizers' final cut has no caption track to offer. */ }
						<video
							className="fair-production-review__video"
							controls
							preload="metadata"
							src={ video.url }
						/>
						<p className="fair-production-review__downloads">
							<a
								href={ video.url }
								download={ video.filename || true }
							>
								{ __(
									'Download video',
									'fair-events-experimental'
								) }
							</a>
						</p>
					</>
				) : (
					<FileMissing />
				) ) }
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
		</li>
	);
}
