/**
 * Focal Region Dialog
 *
 * The only place a focal circle is set, moved, resized or cleared. It
 * edits a copy of the photo's circle: Apply hands the copy to the list
 * (which the collection's save then persists) and Cancel, Escape or the
 * close button leave the photo's circle as it was.
 *
 * @package FairEventsExperimental
 */

import { useState } from '@wordpress/element';
import { Button, Modal } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import FocalRegionEditor from './FocalRegionEditor.js';
import { startingCircle } from './imagesModel.js';

export default function FocalRegionDialog( { entry, name, onApply, onClose } ) {
	const [ circle, setCircle ] = useState( entry.focalRegion );

	return (
		<Modal
			title={ sprintf(
				/* translators: %s: image title */
				__( 'Focal region — %s', 'fair-events-experimental' ),
				name
			) }
			onRequestClose={ onClose }
			className="fair-events-images-dialog"
			style={ { maxWidth: '760px', width: '100%' } }
		>
			<p className="fair-events-images-hint">
				{ circle
					? __(
							'Drag the circle to move it and its handle to resize it, or use the sliders. The circle marks what must stay visible when the image is cropped.',
							'fair-events-experimental'
						)
					: __(
							'No focal region. Add a circle to mark what must stay visible when the image is cropped.',
							'fair-events-experimental'
						) }
			</p>

			<FocalRegionEditor
				sourceUrl={ entry.sourceUrl }
				alt={ entry.altText }
				width={ entry.width }
				height={ entry.height }
				circle={ circle }
				onChange={ setCircle }
				idPrefix={ `fair-events-images-dialog-${ entry.key }` }
			/>

			<div className="fair-events-images-dialog-actions">
				{ circle ? (
					<Button
						variant="tertiary"
						isDestructive
						onClick={ () => setCircle( null ) }
					>
						{ __(
							'Clear focal region',
							'fair-events-experimental'
						) }
					</Button>
				) : (
					<Button
						variant="secondary"
						onClick={ () => setCircle( startingCircle() ) }
					>
						{ __( 'Add circle', 'fair-events-experimental' ) }
					</Button>
				) }
				<span className="fair-events-images-dialog-spacer" />
				<Button variant="tertiary" onClick={ onClose }>
					{ __( 'Cancel', 'fair-events-experimental' ) }
				</Button>
				<Button
					variant="primary"
					onClick={ () => {
						onApply( circle );
						onClose();
					} }
				>
					{ __( 'Apply', 'fair-events-experimental' ) }
				</Button>
			</div>
		</Modal>
	);
}
