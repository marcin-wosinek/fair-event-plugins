/**
 * Marketing feedback page - view
 *
 * Loads the reviewer's revisions through a personal link or a signed-in
 * account: single images, ordered frames, and videos with their stills
 * (#2733). The reviewer views and downloads each revision's files and
 * sends written feedback and an Approve or Reject verdict on it, each on
 * its own. Renders only from the page model.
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
	loadReview,
	memberName,
	newSubmissionKey,
	nextReaction,
	reducer,
	requestHeaders,
} from './model.js';
import Verdict from './Verdict.js';
import RevisionFiles, { revisionLabel } from './RevisionFiles.js';

const VERDICT_VALUES = { approve: 'approve', reject: 'reject' };

const errorMessage = ( err, fallback ) => err?.message || fallback;

export default function App( { access } ) {
	const [ state, dispatch ] = useReducer( reducer, undefined, initialState );
	const inFlight = useRef( {} );

	useEffect( () => {
		void loadReview(
			access,
			basePath( access ),
			dispatch,
			__(
				'The work to review could not be loaded. Check your connection and reload the page.',
				'fair-events-experimental'
			)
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
				path: `${ basePath( access ) }/revisions/${ assetId }/comments`,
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
				path: `${ basePath( access ) }/revisions/${ assetId }/verdict`,
				method: 'PUT',
				headers: requestHeaders( access ),
				data: { verdict: reaction },
			} );
			dispatch( {
				type: 'reaction-saved',
				assetId,
				reaction: result.verdict,
			} );
		} catch ( err ) {
			dispatch( {
				type: 'reaction-failed',
				assetId,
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
			<p className="fair-marketing-review__notice" role="status">
				{ __(
					'Loading the work to review…',
					'fair-events-experimental'
				) }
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
							'Reviewing as %s. View or download the files, then approve or reject each revision and write what you think. Only the organizers see your feedback.',
							'fair-events-experimental'
						),
						memberName( state.reviewer )
					) }
				</p>
			</div>
			{ 0 === state.assets.length && (
				<p className="fair-marketing-review__notice" role="status">
					{ __(
						'There is nothing to review here at the moment.',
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
		asset.deliverable?.label?.trim() ||
		__( '(no name)', 'fair-events-experimental' );
	return (
		<li className="fair-marketing-review__card">
			<h2 className="fair-marketing-review__label">{ label }</h2>
			<p className="fair-marketing-review__revision">
				{ revisionLabel( asset ) }
			</p>
			<RevisionFiles media={ asset.media } />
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

			<Verdict
				prefix="fair-marketing-review"
				target={ label }
				feedback={ feedback }
				values={ VERDICT_VALUES }
				onSet={ onReact }
			/>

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
