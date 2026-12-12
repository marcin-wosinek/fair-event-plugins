/**
 * Photo Preview
 *
 * A linked photo as the organizer sees it in a list: the image, and, when
 * a focal region is saved or applied, a subtle non-interactive outline
 * over it. The outline is placed against the same oriented size the
 * focal-region dialog edits, so it matches for non-square images too.
 *
 * @package FairEventsExperimental
 */

import { circleStyle, previewSize } from './imagesModel.js';

/** Largest list preview, in CSS pixels. */
const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 180;

export default function PhotoPreview( {
	sourceUrl,
	alt,
	width,
	height,
	circle,
} ) {
	const showOutline = !! circle && width > 0 && height > 0;
	return (
		<div
			className="fair-events-images-thumb"
			style={ previewSize(
				width,
				height,
				PREVIEW_WIDTH,
				PREVIEW_HEIGHT
			) }
		>
			<img src={ sourceUrl } alt={ alt || '' } draggable={ false } />
			{ showOutline && (
				<div
					className="fair-events-images-outline"
					style={ circleStyle( circle, width, height ) }
					aria-hidden="true"
					data-testid="focal-outline"
				/>
			) }
		</div>
	);
}
