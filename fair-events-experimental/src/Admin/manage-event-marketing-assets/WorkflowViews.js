/**
 * Marketing tab - read-only views of the workflow (#2733)
 *
 * Media of a revision (one image, ordered frames, or a video with its
 * stills), the feedback written on one revision, and a deliverable's
 * review history.
 *
 * @package FairEventsExperimental
 */

import { Panel, PanelBody } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import { when } from '../components/ReviewRequestsCard.js';
import { verdictSummary } from './ReviewRequests.js';
import { FORMAT_HTML } from './assetsModel.js';
import {
	KIND_FRAMES,
	KIND_IMAGE,
	KIND_VIDEO,
	ROLE_STILL,
	ROLE_VIDEO,
	hasReadableText,
} from './workflowModel.js';

/**
 * Name of a deliverable kind.
 *
 * @param {string} kind Kind.
 * @return {string} Name.
 */
export const kindName = ( kind ) =>
	( {
		[ KIND_IMAGE ]: __(
			'Single image or text',
			'fair-events-experimental'
		),
		[ KIND_FRAMES ]: __( 'Ordered frames', 'fair-events-experimental' ),
		[ KIND_VIDEO ]: __( 'Video', 'fair-events-experimental' ),
	} )[ kind ] || kind;

/**
 * Name of an alternative: its own, or its letter in the list.
 *
 * @param {Object} alternative Alternative.
 * @param {number} index       Position, from 0.
 * @return {string} Name.
 */
export const alternativeName = ( alternative, index ) =>
	alternative?.label?.trim() ||
	sprintf(
		/* translators: %d: alternative number, from 1 */
		__( 'Alternative %d', 'fair-events-experimental' ),
		index + 1
	);

/**
 * "Alternative name – revision N".
 *
 * @param {Object} alternative Alternative.
 * @param {number} index       Alternative position, from 0.
 * @param {Object} revision    Revision.
 * @return {string} Label.
 */
export const revisionName = ( alternative, index, revision ) =>
	sprintf(
		/* translators: 1: alternative name, 2: revision number */
		__( '%1$s – revision %2$d', 'fair-events-experimental' ),
		alternativeName( alternative, index ),
		revision.number
	);

const unavailableText = ( reason ) =>
	'removed' === reason
		? __(
				'This file was deleted from the Media Library.',
				'fair-events-experimental'
			)
		: __( 'This file is no longer available.', 'fair-events-experimental' );

/**
 * One stored file.
 *
 * @param {Object} props       Props.
 * @param {Object} props.item  Media item.
 * @param {string} props.label Accessible description, e.g. "Frame 2".
 * @return {JSX.Element} File.
 */
function MediaItem( { item, label } ) {
	if ( ! item.file?.available || ! item.file?.url ) {
		return (
			<figure className="fair-events-workflow-file is-unavailable">
				<figcaption>
					{ label }
					<span className="fair-events-marketing-problem">
						{ unavailableText( item.file?.unavailable_reason ) }
					</span>
				</figcaption>
			</figure>
		);
	}
	return (
		<figure className="fair-events-workflow-file">
			{ ROLE_VIDEO === item.role ? (
				// eslint-disable-next-line jsx-a11y/media-has-caption -- Organizer's own footage, no captions stored.
				<video
					src={ item.file.url }
					controls
					preload="metadata"
					aria-label={ label }
				/>
			) : (
				<img src={ item.file.url } alt={ label } />
			) }
			<figcaption>
				{ label }
				{ item.source?.available && item.source.url && (
					<a href={ item.source.url } download>
						{ __( 'SVG source', 'fair-events-experimental' ) }
					</a>
				) }
			</figcaption>
		</figure>
	);
}

/**
 * The files of a revision or publication, in order.
 *
 * @param {Object}   props       Props.
 * @param {string}   props.kind  Deliverable kind.
 * @param {Object[]} props.media Media items.
 * @return {JSX.Element|null} Files.
 */
export function MediaView( { kind, media } ) {
	if ( ! media?.length ) {
		return null;
	}
	const main = media.filter( ( item ) => ROLE_STILL !== item.role );
	const stills = media.filter( ( item ) => ROLE_STILL === item.role );
	const mainLabel = ( index ) => {
		if ( KIND_FRAMES === kind ) {
			return sprintf(
				/* translators: %d: frame number, from 1 */
				__( 'Frame %d', 'fair-events-experimental' ),
				index + 1
			);
		}
		return KIND_VIDEO === kind
			? __( 'Video', 'fair-events-experimental' )
			: __( 'Image', 'fair-events-experimental' );
	};
	return (
		<div className="fair-events-workflow-media">
			<ol
				className={ `fair-events-workflow-files is-${ kind }` }
				aria-label={ __( 'Files', 'fair-events-experimental' ) }
			>
				{ main.map( ( item, index ) => (
					<li key={ `${ item.role }-${ item.position }` }>
						<MediaItem item={ item } label={ mainLabel( index ) } />
					</li>
				) ) }
			</ol>
			{ stills.length > 0 && (
				<ol
					className="fair-events-workflow-files is-stills"
					aria-label={ __( 'Stills', 'fair-events-experimental' ) }
				>
					{ stills.map( ( item, index ) => (
						<li key={ `still-${ item.position }` }>
							<MediaItem
								item={ item }
								label={ sprintf(
									/* translators: %d: still number, from 1 */
									__(
										'Still %d',
										'fair-events-experimental'
									),
									index + 1
								) }
							/>
						</li>
					) ) }
				</ol>
			) }
		</div>
	);
}

/**
 * Text as it is stored. HTML is shown as its source, as it is copied
 * into other tools; the public page shows it formatted.
 *
 * @param {Object} props        Props.
 * @param {string} props.text   Text.
 * @param {string} props.format `plain` or `html`.
 * @return {JSX.Element|null} Text.
 */
export function TextView( { text, format } ) {
	if ( ! hasReadableText( text || '', format ) ) {
		return null;
	}
	return (
		<div>
			{ FORMAT_HTML === format && (
				<p className="fair-events-marketing-hint">
					{ __(
						'HTML source, shown formatted when published:',
						'fair-events-experimental'
					) }
				</p>
			) }
			<p className="fair-events-marketing-text-preview">{ text }</p>
		</div>
	);
}

/**
 * Usage days, as stored: no time zone shift.
 *
 * @param {Object} props      Props.
 * @param {string} props.from First day, `YYYY-MM-DD`, or empty.
 * @param {string} props.to   Last day, `YYYY-MM-DD`, or empty.
 * @return {JSX.Element|null} Days.
 */
export function DaysView( { from, to } ) {
	if ( ! from && ! to ) {
		return null;
	}
	return (
		<ul className="fair-events-marketing-dates">
			{ [
				[ 'from', __( 'From', 'fair-events-experimental' ), from ],
				[ 'to', __( 'To', 'fair-events-experimental' ), to ],
			].map(
				( [ key, label, day ] ) =>
					day && (
						<li key={ key }>
							{ label }:{ ' ' }
							<time dateTime={ day }>
								{ formatDateOnly( day ) }
							</time>
						</li>
					)
			) }
		</ul>
	);
}

/**
 * Verdicts and comments written on one revision.
 *
 * @param {Object} props          Props.
 * @param {Object} props.feedback Revision feedback.
 * @return {JSX.Element} Feedback, or a note that there is none.
 */
export function FeedbackView( { feedback } ) {
	const verdicts = feedback?.verdicts || [];
	const comments = feedback?.comments || [];
	if ( ! verdicts.length && ! comments.length ) {
		return (
			<p className="fair-events-marketing-hint">
				{ __(
					'No feedback on this revision yet.',
					'fair-events-experimental'
				) }
			</p>
		);
	}
	const verdictText = {
		approve: __( 'Approve', 'fair-events-experimental' ),
		reject: __( 'Reject', 'fair-events-experimental' ),
	};
	return (
		<div className="fair-events-marketing-feedback">
			<h5>{ __( 'Feedback', 'fair-events-experimental' ) }</h5>
			{ verdicts.length > 0 && (
				<p className="fair-events-marketing-verdict-counts">
					{ verdictSummary( feedback.counts ).map( ( text ) => (
						<span key={ text }>{ text }</span>
					) ) }
				</p>
			) }
			<ul>
				{ verdicts.map( ( verdict ) => (
					<li key={ `v-${ verdict.member_id }` }>
						{ sprintf(
							/* translators: 1: team member name, 2: verdict, "Approve" or "Reject" */
							__( '%1$s: %2$s', 'fair-events-experimental' ),
							verdict.name,
							verdictText[ verdict.verdict ] || verdict.verdict
						) }
					</li>
				) ) }
				{ comments.map( ( comment ) => (
					<li key={ `c-${ comment.id }` }>
						<strong>{ comment.author }</strong>{ ' ' }
						<span className="fair-events-marketing-hint">
							{ when( comment.created_at ) }
						</span>
						<p className="fair-events-marketing-feedback-body">
							{ comment.body }
						</p>
					</li>
				) ) }
			</ul>
		</div>
	);
}

/**
 * One revision: its files, text, who saved it and its feedback.
 *
 * @param {Object} props          Props.
 * @param {string} props.kind     Deliverable kind.
 * @param {Object} props.revision Revision.
 * @param {string} props.title    Heading, e.g. "Alternative 1 – revision 2".
 * @return {JSX.Element} Revision.
 */
export function RevisionView( { kind, revision, title } ) {
	return (
		<div className="fair-events-workflow-revision">
			<h5>{ title }</h5>
			<p className="fair-events-marketing-hint">
				{ revision.created_by
					? sprintf(
							/* translators: 1: person's name, 2: date and time */
							__(
								'Saved by %1$s on %2$s',
								'fair-events-experimental'
							),
							revision.created_by,
							when( revision.created_at )
						)
					: sprintf(
							/* translators: %s: date and time */
							__( 'Saved on %s', 'fair-events-experimental' ),
							when( revision.created_at )
						) }
			</p>
			<MediaView kind={ kind } media={ revision.media } />
			<TextView text={ revision.text } format={ revision.text_format } />
			<FeedbackView feedback={ revision.feedback } />
		</div>
	);
}

/**
 * Every alternative and revision of a deliverable with its feedback,
 * newest revision first within each alternative, in a collapsed panel.
 *
 * @param {Object} props             Props.
 * @param {Object} props.deliverable Deliverable.
 * @param {string} props.summary     Panel title.
 * @param {number} [props.skip]      A revision ID shown elsewhere.
 * @return {JSX.Element|null} History.
 */
export function HistoryView( { deliverable, summary, skip = null } ) {
	const groups = deliverable.alternatives
		.map( ( alternative, index ) => ( {
			alternative,
			index,
			revisions: [ ...alternative.revisions ]
				.reverse()
				.filter( ( revision ) => revision.id !== skip ),
		} ) )
		.filter( ( group ) => group.revisions.length > 0 );
	if ( ! groups.length ) {
		return null;
	}
	return (
		<Panel className="fair-events-workflow-history">
			<PanelBody title={ summary } initialOpen={ false }>
				{ groups.map( ( group ) =>
					group.revisions.map( ( revision ) => (
						<RevisionView
							key={ revision.id }
							kind={ deliverable.kind }
							revision={ revision }
							title={ revisionName(
								group.alternative,
								group.index,
								revision
							) }
						/>
					) )
				) }
			</PanelBody>
		</Panel>
	);
}
