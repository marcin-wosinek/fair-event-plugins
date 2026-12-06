/**
 * Marketing assets - image versions form (#2607)
 *
 * Adds several PNG/JPEG versions of one asset at once: one use case for all
 * of them, then a row per image with its own optional SVG source. Each row
 * is saved as its own asset. The parent owns the batch state, saves it and
 * parks it with the host page while another tab is open; see batchModel.js
 * for the row statuses.
 *
 * @package FairEventsExperimental
 */

import {
	Card,
	CardBody,
	CardHeader,
	Button,
	Notice,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { openMediaFrame } from './AssetEditor.js';
import { imageFromAttachment, sourceFromAttachment } from './assetsModel.js';
import {
	ROW_FAILED,
	ROW_SAVING,
	ROW_UNCERTAIN,
	addImages,
	batchBlocker,
	editRow,
	isLabelLocked,
	isRowLocked,
	removeRow,
	setLabel,
} from './batchModel.js';

const imageName = ( image ) =>
	image.filename ||
	image.title ||
	__( '(untitled image)', 'fair-events-experimental' );

const sourceName = ( source ) =>
	source.filename ||
	source.title ||
	__( '(untitled SVG)', 'fair-events-experimental' );

/**
 * @param {Object}   props
 * @param {Object}   props.batch              Batch, see batchModel.js.
 * @param {string}   props.eventLabel         The event date, as shown to the organizer.
 * @param {Object}   props.options            Editor options from the API.
 * @param {boolean}  props.saving             Whether the batch is being saved.
 * @param {Object}   [props.result]           `{ status, message }` of the last save.
 * @param {Function} props.onChange           Receives the changed batch.
 * @param {Function} props.onUploadSource     Receives a row key and an SVG file.
 * @param {Function} props.onMediaUnavailable Called when the Media Library cannot open.
 * @param {Function} props.onSave             Saves the outstanding rows.
 * @param {Function} props.onCancel           Discards the batch.
 */
export default function VersionsBatch( {
	batch,
	eventLabel,
	options,
	saving,
	result,
	onChange,
	onUploadSource,
	onMediaUnavailable,
	onSave,
	onCancel,
} ) {
	const mimeTypes = options.supported_mime_types;
	const sourceMimeType = options.source_mime_type || 'image/svg+xml';
	const sourceInputs = useRef( {} );
	const labelLocked = isLabelLocked( batch );
	const count = batch.rows.length;
	const uploading = batch.rows.some( ( row ) => row.sourceUpload.busy );

	const blocker = batchBlocker(
		batch,
		{
			label: __(
				'Enter the use case of these images to save them.',
				'fair-events-experimental'
			),
			tooLong: __(
				'Shorten the use case to save the images.',
				'fair-events-experimental'
			),
			empty: __(
				'Choose at least one image to save.',
				'fair-events-experimental'
			),
			image: __(
				'Remove the images that cannot be used to save the others.',
				'fair-events-experimental'
			),
			source: __(
				'Replace or remove the SVG sources that cannot be used to save the images.',
				'fair-events-experimental'
			),
			upload: __(
				'Wait for the SVG sources to finish uploading.',
				'fair-events-experimental'
			),
		},
		{ maxLabel: options.max_label_length }
	);

	const chooseImages = () => {
		const opened = openMediaFrame( {
			title: __( 'Choose images', 'fair-events-experimental' ),
			button: __( 'Use these images', 'fair-events-experimental' ),
			mimeTypes,
			multiple: true,
			onSelect: ( attachments ) =>
				onChange(
					addImages(
						batch,
						attachments.map( ( attachment ) =>
							imageFromAttachment( attachment, mimeTypes )
						)
					)
				),
		} );
		if ( ! opened ) {
			onMediaUnavailable();
		}
	};

	const chooseSource = ( key ) => {
		const opened = openMediaFrame( {
			title: __( 'Choose an SVG source', 'fair-events-experimental' ),
			button: __( 'Use this SVG', 'fair-events-experimental' ),
			mimeTypes: [ sourceMimeType ],
			onSelect: ( attachment ) =>
				onChange(
					editRow( batch, key, {
						source: sourceFromAttachment(
							attachment,
							sourceMimeType
						),
					} )
				),
		} );
		if ( ! opened ) {
			onMediaUnavailable();
		}
	};

	const onSourceFile = ( key, event ) => {
		const file = event.target.files?.[ 0 ];
		// Let the same file be picked again after an error.
		event.target.value = '';
		if ( file ) {
			onUploadSource( key, file );
		}
	};

	let saveLabel = __( 'Save image versions', 'fair-events-experimental' );
	if ( saving ) {
		saveLabel = __( 'Saving…', 'fair-events-experimental' );
	} else if ( count > 0 ) {
		saveLabel = sprintf(
			/* translators: %d: number of images */
			_n(
				'Save %d image version',
				'Save %d image versions',
				count,
				'fair-events-experimental'
			),
			count
		);
	}

	return (
		<Card className="fair-events-marketing-editor fair-events-marketing-batch">
			<CardHeader>
				<h3>
					{ __( 'New image versions', 'fair-events-experimental' ) }
				</h3>
			</CardHeader>
			<CardBody>
				<VStack spacing={ 4 }>
					<p className="fair-events-marketing-batch-target">
						{ sprintf(
							/* translators: %s: event title and date */
							__( 'Event date: %s', 'fair-events-experimental' ),
							eventLabel
						) }
					</p>
					<Notice status="info" isDismissible={ false }>
						{ __(
							'Each image is saved as its own marketing asset under the use case below, and can be edited on its own afterwards. Use cases and images are shown on this date’s public marketing assets page as soon as they are saved; SVG sources are not.',
							'fair-events-experimental'
						) }
					</Notice>

					<TextControl
						label={ __( 'Use case', 'fair-events-experimental' ) }
						value={ batch.label }
						onChange={ ( label ) =>
							onChange( setLabel( batch, label ) )
						}
						help={
							labelLocked
								? __(
										'Some versions may already be saved with this use case, so it cannot change until they are saved again.',
										'fair-events-experimental'
									)
								: __(
										'Shared by every image in this batch, such as "Instagram post" or "Poster".',
										'fair-events-experimental'
									)
						}
						maxLength={ options.max_label_length }
						disabled={ saving || labelLocked }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>

					<div className="fair-events-marketing-buttons">
						<Button
							variant="secondary"
							onClick={ chooseImages }
							disabled={ saving }
						>
							{ count > 0
								? __(
										'Add more images',
										'fair-events-experimental'
									)
								: __(
										'Choose or upload images',
										'fair-events-experimental'
									) }
						</Button>
						<span className="fair-events-marketing-hint">
							{ sprintf(
								/* translators: %d: number of images */
								_n(
									'%d image selected',
									'%d images selected',
									count,
									'fair-events-experimental'
								),
								count
							) }
						</span>
					</div>

					{ result && (
						<Notice
							status={ result.status }
							isDismissible={ false }
						>
							{ result.message }
						</Notice>
					) }

					{ count > 0 && (
						<ol className="fair-events-marketing-versions">
							{ batch.rows.map( ( row, index ) => {
								const name = imageName( row.image );
								const locked = saving || isRowLocked( row );
								const rowBusy = row.sourceUpload.busy;
								const params = row.error?.params || {};
								const title = sprintf(
									/* translators: 1: position in the batch, 2: image file name */
									__(
										'Version %1$d: %2$s',
										'fair-events-experimental'
									),
									index + 1,
									name
								);
								return (
									<li
										key={ row.key }
										className="fair-events-marketing-version"
										aria-label={ title }
									>
										<div className="fair-events-marketing-image">
											{ row.image.available &&
												row.image.url && (
													<img
														src={ row.image.url }
														alt={
															row.image.alt || ''
														}
													/>
												) }
											<div>
												<p className="fair-events-marketing-image-name">
													{ title }
												</p>
												{ ! row.image.available && (
													<p className="fair-events-marketing-problem">
														{ __(
															'Only PNG and JPEG images can be used. Remove this one.',
															'fair-events-experimental'
														) }
													</p>
												) }
												{ ROW_SAVING === row.status && (
													<p className="fair-events-marketing-hint">
														{ __(
															'Saving…',
															'fair-events-experimental'
														) }
													</p>
												) }
											</div>
										</div>

										<div className="fair-events-marketing-version-source">
											<p className="fair-events-marketing-hint">
												{ row.source
													? sprintf(
															/* translators: %s: SVG file name */
															__(
																'SVG source: %s',
																'fair-events-experimental'
															),
															sourceName(
																row.source
															)
														)
													: __(
															'No SVG source (optional).',
															'fair-events-experimental'
														) }
											</p>
											{ row.source &&
												! row.source.available && (
													<p className="fair-events-marketing-problem">
														{ __(
															'Only SVG files uploaded here can be used as the source. Replace or remove it.',
															'fair-events-experimental'
														) }
													</p>
												) }
											<input
												ref={ ( node ) => {
													sourceInputs.current[
														row.key
													] = node;
												} }
												type="file"
												accept=".svg,image/svg+xml"
												hidden
												onChange={ ( event ) =>
													onSourceFile(
														row.key,
														event
													)
												}
												data-testid="fair-events-marketing-version-source-file"
											/>
											<div className="fair-events-marketing-buttons">
												<Button
													variant="secondary"
													size="small"
													onClick={ () =>
														sourceInputs.current[
															row.key
														]?.click()
													}
													isBusy={ rowBusy }
													disabled={
														locked || rowBusy
													}
													accessibleWhenDisabled
													label={ sprintf(
														/* translators: %s: image file name */
														__(
															'Upload SVG source for %s',
															'fair-events-experimental'
														),
														name
													) }
												>
													{ rowBusy
														? __(
																'Uploading SVG…',
																'fair-events-experimental'
															)
														: __(
																'Upload SVG',
																'fair-events-experimental'
															) }
												</Button>
												<Button
													variant="tertiary"
													size="small"
													onClick={ () =>
														chooseSource( row.key )
													}
													disabled={
														locked || rowBusy
													}
													label={ sprintf(
														/* translators: %s: image file name */
														__(
															'Choose SVG source for %s from the Media Library',
															'fair-events-experimental'
														),
														name
													) }
												>
													{ __(
														'Choose SVG',
														'fair-events-experimental'
													) }
												</Button>
												{ row.source && (
													<Button
														variant="tertiary"
														size="small"
														isDestructive
														onClick={ () =>
															onChange(
																editRow(
																	batch,
																	row.key,
																	{
																		source: null,
																	}
																)
															)
														}
														disabled={
															locked || rowBusy
														}
														label={ sprintf(
															/* translators: %s: image file name */
															__(
																'Remove SVG source of %s',
																'fair-events-experimental'
															),
															name
														) }
													>
														{ __(
															'Remove SVG',
															'fair-events-experimental'
														) }
													</Button>
												) }
												<Button
													variant="tertiary"
													size="small"
													isDestructive
													onClick={ () =>
														onChange(
															removeRow(
																batch,
																row.key
															)
														)
													}
													disabled={
														locked || rowBusy
													}
													label={ sprintf(
														/* translators: %s: image file name */
														__(
															'Remove %s from this batch',
															'fair-events-experimental'
														),
														name
													) }
												>
													{ __(
														'Remove image',
														'fair-events-experimental'
													) }
												</Button>
											</div>
											{ row.sourceUpload.error && (
												<p
													className="fair-events-marketing-problem"
													role="alert"
												>
													{ sprintf(
														/* translators: %s: error message */
														__(
															'The SVG source could not be uploaded: %s',
															'fair-events-experimental'
														),
														row.sourceUpload.error
													) }
												</p>
											) }
										</div>

										{ ROW_FAILED === row.status && (
											<Notice
												status="error"
												isDismissible={ false }
											>
												{ sprintf(
													/* translators: %s: error message */
													__(
														'This version was not saved: %s',
														'fair-events-experimental'
													),
													params.source_attachment_id ||
														params.attachment_id ||
														params.label ||
														row.error.message
												) }
											</Notice>
										) }
										{ ROW_UNCERTAIN === row.status && (
											<Notice
												status="warning"
												isDismissible={ false }
											>
												{ __(
													'The answer to saving this version did not arrive, so it may already be saved. Save again to check: it will not be saved twice. It cannot be changed until then.',
													'fair-events-experimental'
												) }
											</Notice>
										) }
									</li>
								);
							} ) }
						</ol>
					) }

					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ onSave }
							isBusy={ saving }
							disabled={ saving || uploading || !! blocker }
							accessibleWhenDisabled
							aria-describedby={
								blocker
									? 'fair-events-marketing-batch-reason'
									: undefined
							}
						>
							{ saveLabel }
						</Button>
						<Button
							variant="tertiary"
							onClick={ onCancel }
							disabled={ saving }
						>
							{ __( 'Cancel', 'fair-events-experimental' ) }
						</Button>
						{ blocker && (
							<span
								id="fair-events-marketing-batch-reason"
								className="fair-events-marketing-hint"
							>
								{ blocker }
							</span>
						) }
					</div>
				</VStack>
			</CardBody>
		</Card>
	);
}
