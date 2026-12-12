/**
 * Image Collection Editor
 *
 * The photo controls for one collection: the event's photos in Overview's
 * Event photos card, or one programme item's photos in Schedule. Both
 * places render this component, each with its own collection: add from
 * the Media Library, reorder, replace, unlink, edit the focal region in
 * its dialog, and save the collection on its own.
 *
 * The collection and its save state are owned by useImageCollections;
 * this component only renders them and reports edits.
 *
 * @package FairEventsExperimental
 */

import { useState } from '@wordpress/element';
import { Button, Notice } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import FocalRegionDialog from './FocalRegionDialog.js';
import PhotoPreview from './PhotoPreview.js';
import {
	addAttachments,
	canMarkFocalRegion,
	entryFromAttachment,
	isDirty,
	moveEntry,
} from './imagesModel.js';

/**
 * Open the Media Library to choose or upload images.
 *
 * @param {Object}   options
 * @param {string}   options.title    Frame title.
 * @param {string}   options.button   Select button label.
 * @param {boolean}  options.multiple Allow several images.
 * @param {Function} options.onSelect Receives the chosen attachments.
 * @return {boolean} False when the Media Library is not available.
 */
export function openMediaFrame( { title, button, multiple, onSelect } ) {
	const media = window.wp?.media;
	if ( typeof media !== 'function' ) {
		return false;
	}
	const frame = media( {
		title,
		button: { text: button },
		library: { type: 'image' },
		multiple,
	} );
	frame.on( 'select', () => {
		onSelect(
			frame
				.state()
				.get( 'selection' )
				.map( ( attachment ) => attachment.toJSON() )
		);
	} );
	frame.open();
	return true;
}

const unavailableText = ( reason ) => {
	if ( reason === 'trashed' ) {
		return __(
			'This image is in the Media Library trash. Unlink it or restore it there.',
			'fair-events-experimental'
		);
	}
	if ( reason === 'not_image' ) {
		return __(
			'This file is no longer a supported image. Unlink it to save this list.',
			'fair-events-experimental'
		);
	}
	return __(
		'This image cannot be shown: its file is missing. Unlink it to save this list.',
		'fair-events-experimental'
	);
};

const unsupportedMessage = () =>
	__(
		'Only JPEG, PNG, GIF, WebP and AVIF images can be used.',
		'fair-events-experimental'
	);

/**
 * Notice text for what an Add skipped, or an empty string.
 *
 * @param {Object} result   addAttachments() result.
 * @param {number} dropped  Images left out because the list is full.
 * @param {number} maxImage Largest list size.
 * @return {string} Message.
 */
const addProblems = ( result, dropped, maxImage ) => {
	const problems = [];
	if ( result.unsupported.length ) {
		problems.push(
			sprintf(
				/* translators: %d: number of files */
				_n(
					'%d file was skipped: only JPEG, PNG, GIF, WebP and AVIF images can be used.',
					'%d files were skipped: only JPEG, PNG, GIF, WebP and AVIF images can be used.',
					result.unsupported.length,
					'fair-events-experimental'
				),
				result.unsupported.length
			)
		);
	}
	if ( result.duplicates.length ) {
		problems.push(
			sprintf(
				/* translators: %d: number of images */
				_n(
					'%d image is in this list already.',
					'%d images are in this list already.',
					result.duplicates.length,
					'fair-events-experimental'
				),
				result.duplicates.length
			)
		);
	}
	if ( dropped > 0 ) {
		problems.push(
			sprintf(
				/* translators: %d: maximum number of images */
				__(
					'A list can hold up to %d images; the rest were not added.',
					'fair-events-experimental'
				),
				maxImage
			)
		);
	}
	return problems.join( ' ' );
};

export default function ImageCollectionEditor( {
	list,
	meta,
	listName,
	saveLabel,
	emptyText,
	saving,
	notice,
	onNotice,
	onEntriesChange,
	onSave,
	idPrefix,
} ) {
	const readOnly = meta.readOnly;

	const setEntries = ( updater ) => {
		onNotice( null );
		onEntriesChange( updater );
	};

	const mediaUnavailable = () =>
		onNotice( {
			status: 'error',
			message: __(
				'The Media Library could not be opened. Reload the page and try again.',
				'fair-events-experimental'
			),
		} );

	const handleAdd = () => {
		const opened = openMediaFrame( {
			title: sprintf(
				/* translators: %s: event or programme item name */
				__( 'Add images for %s', 'fair-events-experimental' ),
				listName
			),
			button: __( 'Add images', 'fair-events-experimental' ),
			multiple: true,
			onSelect: ( attachments ) => {
				const result = addAttachments(
					list.entries,
					attachments,
					meta.mimeTypes
				);
				const room = meta.maxImages - list.entries.length;
				const added = result.entries.slice( list.entries.length );
				const kept = added.slice( 0, Math.max( 0, room ) );
				setEntries( ( entries ) => [ ...entries, ...kept ] );

				const message = addProblems(
					result,
					added.length - kept.length,
					meta.maxImages
				);
				if ( message ) {
					onNotice( { status: 'warning', message } );
				}
			},
		} );
		if ( ! opened ) {
			mediaUnavailable();
		}
	};

	const handleReplace = ( entry ) => {
		const opened = openMediaFrame( {
			title: __( 'Replace image', 'fair-events-experimental' ),
			button: __( 'Use this image', 'fair-events-experimental' ),
			multiple: false,
			onSelect: ( [ attachment ] ) => {
				if ( ! attachment ) {
					return;
				}
				if ( ! meta.mimeTypes.includes( attachment.mime ) ) {
					onNotice( {
						status: 'warning',
						message: unsupportedMessage(),
					} );
					return;
				}
				if (
					list.entries.some(
						( other ) =>
							other.key !== entry.key &&
							other.attachmentId === attachment.id
					)
				) {
					onNotice( {
						status: 'warning',
						message: __(
							'That image is in this list already.',
							'fair-events-experimental'
						),
					} );
					return;
				}
				// A replacement is a new link: its circle starts empty.
				setEntries( ( entries ) =>
					entries.map( ( other ) =>
						other.key === entry.key
							? entryFromAttachment( attachment )
							: other
					)
				);
			},
		} );
		if ( ! opened ) {
			mediaUnavailable();
		}
	};

	const dirty = isDirty( list );
	const hasUnavailable = list.entries.some( ( entry ) => ! entry.available );
	const reasonId = `${ idPrefix }-save-reason`;
	const saveReason =
		hasUnavailable && dirty
			? __(
					'Unlink the images marked unavailable before saving.',
					'fair-events-experimental'
				)
			: '';

	return (
		<div className="fair-events-images">
			{ notice && (
				<Notice
					status={ notice.status }
					isDismissible
					onRemove={ () => onNotice( null ) }
				>
					{ notice.message }
				</Notice>
			) }

			{ ! readOnly && (
				<div className="fair-events-images-toolbar">
					<Button
						variant="primary"
						onClick={ onSave }
						isBusy={ saving }
						disabled={ saving || ! dirty || hasUnavailable }
						accessibleWhenDisabled
						aria-describedby={ saveReason ? reasonId : undefined }
					>
						{ saveLabel }
					</Button>
					<Button
						variant="secondary"
						onClick={ handleAdd }
						disabled={
							saving || list.entries.length >= meta.maxImages
						}
						label={ sprintf(
							/* translators: %s: event or programme item name */
							__(
								'Add images for %s',
								'fair-events-experimental'
							),
							listName
						) }
						showTooltip={ false }
					>
						{ __( 'Add images', 'fair-events-experimental' ) }
					</Button>
					{ ! dirty && (
						<span className="fair-events-images-status">
							{ __(
								'No unsaved changes.',
								'fair-events-experimental'
							) }
						</span>
					) }
					{ saveReason && (
						<span
							id={ reasonId }
							className="fair-events-images-status"
						>
							{ saveReason }
						</span>
					) }
				</div>
			) }

			{ list.entries.length === 0 ? (
				<p className="fair-events-images-empty">{ emptyText }</p>
			) : (
				<ol className="fair-events-images-list">
					{ list.entries.map( ( entry, index ) => (
						<ImageItem
							key={ entry.key }
							entry={ entry }
							index={ index }
							count={ list.entries.length }
							readOnly={ readOnly || saving }
							hasError={ notice?.index === index }
							onMove={ ( delta ) =>
								setEntries( ( entries ) =>
									moveEntry( entries, index, delta )
								)
							}
							onUnlink={ () =>
								setEntries( ( entries ) =>
									entries.filter(
										( other ) => other.key !== entry.key
									)
								)
							}
							onReplace={ () => handleReplace( entry ) }
							onCircle={ ( focalRegion ) =>
								setEntries( ( entries ) =>
									entries.map( ( other ) =>
										other.key === entry.key
											? { ...other, focalRegion }
											: other
									)
								)
							}
						/>
					) ) }
				</ol>
			) }
		</div>
	);
}

function ImageItem( {
	entry,
	index,
	count,
	readOnly,
	hasError,
	onMove,
	onUnlink,
	onReplace,
	onCircle,
} ) {
	const [ editing, setEditing ] = useState( false );
	const name =
		entry.title || __( '(untitled image)', 'fair-events-experimental' );
	const markable = canMarkFocalRegion( entry );

	let status;
	if ( ! entry.available ) {
		status = unavailableText( entry.unavailableReason );
	} else if ( ! entry.id ) {
		status = __(
			'Save this list to mark a focal region on this image.',
			'fair-events-experimental'
		);
	} else if ( ! markable ) {
		status = __(
			'The size of this image is unknown, so no focal region can be marked on it.',
			'fair-events-experimental'
		);
	} else if ( entry.focalRegion ) {
		status = __(
			'Focal region set: the circle marks what must stay visible when the image is cropped.',
			'fair-events-experimental'
		);
	} else {
		status = __( 'No focal region.', 'fair-events-experimental' );
	}

	const withName = ( text ) => sprintf( text, name );

	return (
		<li
			className={
				hasError
					? 'fair-events-images-item has-error'
					: 'fair-events-images-item'
			}
		>
			{ entry.available && entry.sourceUrl && (
				<PhotoPreview
					sourceUrl={ entry.sourceUrl }
					alt={ entry.altText }
					width={ entry.width }
					height={ entry.height }
					circle={ markable ? entry.focalRegion : null }
				/>
			) }

			<div className="fair-events-images-details">
				<div className="fair-events-images-heading">
					<h4>
						{ sprintf(
							/* translators: 1: position in the list, 2: image title */
							__( '%1$d. %2$s', 'fair-events-experimental' ),
							index + 1,
							name
						) }
					</h4>
					{ entry.width && entry.height && (
						<span className="fair-events-images-badge">
							{ sprintf(
								/* translators: 1: width in pixels, 2: height in pixels */
								__(
									'%1$d × %2$d px',
									'fair-events-experimental'
								),
								entry.width,
								entry.height
							) }
						</span>
					) }
				</div>

				{ entry.focalRegionNeedsReview && ! entry.focalRegion && (
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'This image was edited in the Media Library after its focal region was marked, so the old circle is no longer used. Mark it again if needed.',
							'fair-events-experimental'
						) }
					</Notice>
				) }

				<p className="fair-events-images-hint">{ status }</p>

				{ ! readOnly && (
					<div className="fair-events-images-actions">
						{ markable && (
							<Button
								variant="secondary"
								size="small"
								onClick={ () => setEditing( true ) }
								label={ withName(
									/* translators: %s: image title */
									__(
										'Edit focal region of %s',
										'fair-events-experimental'
									)
								) }
								showTooltip={ false }
							>
								{ __(
									'Edit focal region',
									'fair-events-experimental'
								) }
							</Button>
						) }
						<Button
							variant="tertiary"
							size="small"
							onClick={ () => onMove( -1 ) }
							disabled={ index === 0 }
							accessibleWhenDisabled
							label={ withName(
								/* translators: %s: image title */
								__( 'Move %s up', 'fair-events-experimental' )
							) }
							showTooltip={ false }
						>
							{ __( 'Move up', 'fair-events-experimental' ) }
						</Button>
						<Button
							variant="tertiary"
							size="small"
							onClick={ () => onMove( 1 ) }
							disabled={ index === count - 1 }
							accessibleWhenDisabled
							label={ withName(
								/* translators: %s: image title */
								__( 'Move %s down', 'fair-events-experimental' )
							) }
							showTooltip={ false }
						>
							{ __( 'Move down', 'fair-events-experimental' ) }
						</Button>
						<Button
							variant="tertiary"
							size="small"
							onClick={ onReplace }
							label={ withName(
								/* translators: %s: image title */
								__( 'Replace %s', 'fair-events-experimental' )
							) }
							showTooltip={ false }
						>
							{ __( 'Replace', 'fair-events-experimental' ) }
						</Button>
						<Button
							variant="tertiary"
							size="small"
							isDestructive
							onClick={ onUnlink }
							label={ withName(
								/* translators: %s: image title */
								__(
									'Unlink %s (it stays in the Media Library)',
									'fair-events-experimental'
								)
							) }
							showTooltip={ false }
						>
							{ __( 'Unlink', 'fair-events-experimental' ) }
						</Button>
					</div>
				) }
			</div>

			{ editing && (
				<FocalRegionDialog
					entry={ entry }
					name={ name }
					onApply={ onCircle }
					onClose={ () => setEditing( false ) }
				/>
			) }
		</li>
	);
}
