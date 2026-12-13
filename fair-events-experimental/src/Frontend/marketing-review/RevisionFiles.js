/**
 * Marketing feedback page - a revision's files (#2733)
 *
 * Shows the files of one revision as the reviewer needs them: a single
 * image, ordered frames, or a video followed by its ordered stills, each
 * with its download links (and its SVG source when there is one). A file
 * deleted from the Media Library is named as unavailable.
 *
 * @package FairEventsExperimental
 */

import { __, sprintf } from '@wordpress/i18n';

/**
 * Which revision this is, as reviewers recognize it: the alternative (when
 * the deliverable has several) and the revision number, and whether a
 * newer revision exists.
 *
 * @param {Object} revision Revision from the review API.
 * @return {string} Text.
 */
export function revisionLabel( revision ) {
	const alternative = revision.alternative || {};
	const named = alternative.label?.trim();
	let text = sprintf(
		/* translators: %d: revision number */
		__( 'Revision %d', 'fair-events-experimental' ),
		revision.number
	);
	if ( named || alternative.count > 1 ) {
		text = sprintf(
			/* translators: 1: alternative name or number, 2: revision number */
			__( '%1$s · Revision %2$d', 'fair-events-experimental' ),
			named ||
				sprintf(
					/* translators: %d: alternative number */
					__( 'Alternative %d', 'fair-events-experimental' ),
					alternative.position
				),
			revision.number
		);
	}
	return revision.latest
		? text
		: sprintf(
				/* translators: %s: alternative and revision, e.g. "Revision 1" */
				__(
					'%s (a newer revision exists)',
					'fair-events-experimental'
				),
				text
			);
}

/**
 * Download link text of an image.
 *
 * @param {Object} file File.
 * @return {string} Text.
 */
const imageDownload = ( file ) =>
	'image/jpeg' === file.mime_type
		? __( 'Download JPEG', 'fair-events-experimental' )
		: __( 'Download PNG', 'fair-events-experimental' );

/**
 * One image file with its downloads.
 *
 * @param {Object} props         Props.
 * @param {Object} props.file    Media entry.
 * @param {string} props.caption Caption, e.g. "Frame 2".
 * @return {JSX.Element} Figure.
 */
function ImageFile( { file, caption } ) {
	if ( ! file.available ) {
		return (
			<p className="fair-marketing-review__unavailable">
				{ caption
					? sprintf(
							/* translators: %s: e.g. "Frame 2" */
							__(
								'%s: this file is no longer available.',
								'fair-events-experimental'
							),
							caption
						)
					: __(
							'This file is no longer available.',
							'fair-events-experimental'
						) }
			</p>
		);
	}
	return (
		<figure className="fair-marketing-review__figure">
			<img
				className="fair-marketing-review__image"
				src={ file.url }
				alt={ file.alt || caption || '' }
			/>
			<figcaption>
				{ caption && <span>{ caption }</span> }
				{ file.filename && (
					<span className="fair-marketing-review__filename">
						{ file.filename }
					</span>
				) }
			</figcaption>
			<p className="fair-marketing-review__downloads">
				<a href={ file.url } download={ file.filename || true }>
					{ imageDownload( file ) }
				</a>
				{ file.source && (
					<a
						href={ file.source.url }
						download={ file.source.filename || true }
					>
						{ __(
							'Download SVG source',
							'fair-events-experimental'
						) }
					</a>
				) }
			</p>
		</figure>
	);
}

/**
 * A video with its download link.
 *
 * @param {Object} props      Props.
 * @param {Object} props.file Media entry.
 * @return {JSX.Element} Video.
 */
function VideoFile( { file } ) {
	if ( ! file.available ) {
		return (
			<p className="fair-marketing-review__unavailable">
				{ __(
					'The video is no longer available.',
					'fair-events-experimental'
				) }
			</p>
		);
	}
	return (
		<div className="fair-marketing-review__figure">
			{ /* eslint-disable-next-line jsx-a11y/media-has-caption -- Organizer uploads carry no caption track. */ }
			<video
				className="fair-marketing-review__video"
				src={ file.url }
				controls
				preload="metadata"
			/>
			<p className="fair-marketing-review__downloads">
				<a href={ file.url } download={ file.filename || true }>
					{ __( 'Download video', 'fair-events-experimental' ) }
				</a>
			</p>
		</div>
	);
}

/**
 * Captions of an ordered group: "Frame 1", "Still 2"…
 *
 * @param {string} role  `frame` or `still`.
 * @param {number} index Zero-based position.
 * @return {string} Caption.
 */
const orderedCaption = ( role, index ) =>
	'still' === role
		? sprintf(
				/* translators: %d: still number, from 1 */
				__( 'Still %d', 'fair-events-experimental' ),
				index + 1
			)
		: sprintf(
				/* translators: %d: frame number, from 1 */
				__( 'Frame %d', 'fair-events-experimental' ),
				index + 1
			);

/**
 * @param {Object}   props       Props.
 * @param {Object[]} props.media Media of the revision, in role then position order.
 * @return {JSX.Element|null} Files.
 */
export default function RevisionFiles( { media } ) {
	const files = media || [];
	if ( 0 === files.length ) {
		return null;
	}
	const of = ( role ) => files.filter( ( file ) => file.role === role );
	const frames = of( 'frame' );
	const stills = of( 'still' );

	return (
		<div className="fair-marketing-review__files">
			{ of( 'image' ).map( ( file, index ) => (
				<ImageFile key={ `image-${ index }` } file={ file } />
			) ) }
			{ of( 'video' ).map( ( file, index ) => (
				<VideoFile key={ `video-${ index }` } file={ file } />
			) ) }
			{ [
				[
					frames,
					__( 'Frames, in order', 'fair-events-experimental' ),
				],
				[
					stills,
					__( 'Stills, in order', 'fair-events-experimental' ),
				],
			].map(
				( [ group, heading ] ) =>
					group.length > 0 && (
						<section
							key={ heading }
							className="fair-marketing-review__ordered"
						>
							<h3>{ heading }</h3>
							<ol>
								{ group.map( ( file, index ) => (
									<li key={ index }>
										<ImageFile
											file={ file }
											caption={ orderedCaption(
												file.role,
												index
											) }
										/>
									</li>
								) ) }
							</ol>
						</section>
					)
			) }
		</div>
	);
}
