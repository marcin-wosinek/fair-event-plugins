/**
 * Marketing tab - editor for production work (#2733)
 *
 * Creates a deliverable with its first revision, adds an alternative
 * design, or saves the next revision of an alternative. Files come from
 * the Media Library; frames and stills keep the order set here.
 *
 * @package FairEventsExperimental
 */

import { useRef, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	RadioControl,
	SelectControl,
	TextControl,
	TextareaControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { isOccasion } from './owner.js';
import {
	FORMAT_HTML,
	FORMAT_PLAIN,
	sourceFromAttachment,
} from './assetsModel.js';
import { openMediaFrame } from './media.js';
import {
	IMAGE_MIME_TYPES,
	KIND_FRAMES,
	KIND_IMAGE,
	KIND_VIDEO,
	MAX_FRAMES,
	ROLE_IMAGE,
	ROLE_STILL,
	ROLE_VIDEO,
	VIDEO_MIME_TYPES,
	addFiles,
	fileFromAttachment,
	filesOfRole,
	moveFile,
	removeFile,
	rolesOf,
	setSource,
	workBlocker,
} from './workflowModel.js';

const problemText = ( file ) =>
	'unsupported_type' === file.unavailableReason
		? __(
				'This file type cannot be used here. Choose another file.',
				'fair-events-experimental'
			)
		: __(
				'This file is no longer in the Media Library. Choose another file.',
				'fair-events-experimental'
			);

/**
 * One file row with its order and SVG source controls.
 *
 * @param {Object}   props             Props.
 * @param {Object}   props.file        File row.
 * @param {string}   props.label       Row name, e.g. "Frame 2".
 * @param {boolean}  props.canMove     Whether the role is ordered.
 * @param {boolean}  props.isFirst     First of its role.
 * @param {boolean}  props.isLast      Last of its role.
 * @param {boolean}  props.disabled    Whether a save is running.
 * @param {Object}   props.upload      `{ busy, error }` of a source upload.
 * @param {Function} props.onMove      Receives -1 or 1.
 * @param {Function} props.onRemove    Removes the row.
 * @param {Function} props.onChooseSource Opens the SVG picker.
 * @param {Function} props.onUploadSource Receives an SVG file.
 * @param {Function} props.onRemoveSource Removes the SVG source.
 * @return {JSX.Element} Row.
 */
function FileRow( {
	file,
	label,
	canMove,
	isFirst,
	isLast,
	disabled,
	upload,
	onMove,
	onRemove,
	onChooseSource,
	onUploadSource,
	onRemoveSource,
} ) {
	const input = useRef( null );
	const takesSource = ROLE_VIDEO !== file.role;
	return (
		<li className="fair-events-workflow-file-row">
			<div className="fair-events-workflow-file-preview">
				{ file.available && file.url && ROLE_VIDEO !== file.role && (
					<img src={ file.url } alt="" />
				) }
			</div>
			<div className="fair-events-workflow-file-details">
				<p className="fair-events-marketing-image-name">
					<strong>{ label }</strong>{ ' ' }
					{ file.title ||
						__( '(untitled file)', 'fair-events-experimental' ) }
				</p>
				{ ! file.available && (
					<p className="fair-events-marketing-problem">
						{ problemText( file ) }
					</p>
				) }
				{ takesSource && file.source && (
					<p className="fair-events-marketing-hint">
						{ sprintf(
							/* translators: %s: SVG file name */
							__( 'SVG source: %s', 'fair-events-experimental' ),
							file.source.filename ||
								file.source.title ||
								__(
									'(untitled SVG)',
									'fair-events-experimental'
								)
						) }
						{ ! file.source.available && (
							<span className="fair-events-marketing-problem">
								{ ' ' }
								{ __(
									'This SVG source cannot be used. Replace or remove it.',
									'fair-events-experimental'
								) }
							</span>
						) }
					</p>
				) }
				<div className="fair-events-marketing-buttons">
					{ canMove && (
						<>
							<Button
								variant="tertiary"
								size="compact"
								onClick={ () => onMove( -1 ) }
								disabled={ disabled || isFirst }
								accessibleWhenDisabled
								label={ sprintf(
									/* translators: %s: file row name, e.g. "Frame 2" */
									__(
										'Move %s earlier',
										'fair-events-experimental'
									),
									label
								) }
							>
								{ __( 'Earlier', 'fair-events-experimental' ) }
							</Button>
							<Button
								variant="tertiary"
								size="compact"
								onClick={ () => onMove( 1 ) }
								disabled={ disabled || isLast }
								accessibleWhenDisabled
								label={ sprintf(
									/* translators: %s: file row name, e.g. "Frame 2" */
									__(
										'Move %s later',
										'fair-events-experimental'
									),
									label
								) }
							>
								{ __( 'Later', 'fair-events-experimental' ) }
							</Button>
						</>
					) }
					{ takesSource && (
						<>
							<input
								ref={ input }
								type="file"
								accept=".svg,image/svg+xml"
								hidden
								onChange={ ( event ) => {
									const chosen = event.target.files?.[ 0 ];
									event.target.value = '';
									if ( chosen ) {
										onUploadSource( chosen );
									}
								} }
								data-testid="fair-events-workflow-source-file"
							/>
							<Button
								variant="tertiary"
								size="compact"
								onClick={ () => input.current?.click() }
								isBusy={ upload?.busy }
								disabled={ disabled || upload?.busy }
								accessibleWhenDisabled
								label={ sprintf(
									/* translators: %s: file row name, e.g. "Frame 2" */
									__(
										'Upload SVG source for %s',
										'fair-events-experimental'
									),
									label
								) }
							>
								{ __(
									'Upload SVG',
									'fair-events-experimental'
								) }
							</Button>
							<Button
								variant="tertiary"
								size="compact"
								onClick={ onChooseSource }
								disabled={ disabled || upload?.busy }
								accessibleWhenDisabled
								label={ sprintf(
									/* translators: %s: file row name, e.g. "Frame 2" */
									__(
										'Choose SVG source for %s from the Media Library',
										'fair-events-experimental'
									),
									label
								) }
							>
								{ __(
									'Choose SVG',
									'fair-events-experimental'
								) }
							</Button>
							{ file.source && (
								<Button
									variant="tertiary"
									size="compact"
									isDestructive
									onClick={ onRemoveSource }
									disabled={ disabled }
									label={ sprintf(
										/* translators: %s: file row name, e.g. "Frame 2" */
										__(
											'Remove SVG source of %s',
											'fair-events-experimental'
										),
										label
									) }
								>
									{ __(
										'Remove SVG',
										'fair-events-experimental'
									) }
								</Button>
							) }
						</>
					) }
					<Button
						variant="tertiary"
						size="compact"
						isDestructive
						onClick={ onRemove }
						disabled={ disabled }
						label={ sprintf(
							/* translators: %s: file row name, e.g. "Frame 2" */
							__( 'Remove %s', 'fair-events-experimental' ),
							label
						) }
					>
						{ __( 'Remove', 'fair-events-experimental' ) }
					</Button>
				</div>
				{ upload?.error && (
					<p className="fair-events-marketing-problem" role="alert">
						{ upload.error }
					</p>
				) }
			</div>
		</li>
	);
}

/**
 * The files of one role, with buttons to add more.
 *
 * @param {Object}   props             Props.
 * @param {string}   props.role        Role.
 * @param {Object[]} props.files       Every file row of the form.
 * @param {boolean}  props.disabled    Whether a save is running.
 * @param {Object}   props.uploads     Source upload state by row key.
 * @param {Function} props.onFiles     Receives the next file rows.
 * @param {Function} props.onUploadSource Receives a row key and an SVG file.
 * @param {Function} props.onMediaUnavailable Called when the picker cannot open.
 * @return {JSX.Element} Fieldset.
 */
function RoleFiles( {
	role,
	files,
	disabled,
	uploads,
	onFiles,
	onUploadSource,
	onMediaUnavailable,
} ) {
	const rows = filesOfRole( files, role );
	const single = ROLE_IMAGE === role || ROLE_VIDEO === role;
	const copy = {
		[ ROLE_IMAGE ]: {
			legend: __( 'Image', 'fair-events-experimental' ),
			add: __( 'Choose or upload image', 'fair-events-experimental' ),
			replace: __( 'Replace image', 'fair-events-experimental' ),
			title: __( 'Choose an image', 'fair-events-experimental' ),
			button: __( 'Use this image', 'fair-events-experimental' ),
			row: () => __( 'Image', 'fair-events-experimental' ),
		},
		frame: {
			legend: __( 'Frames, in order', 'fair-events-experimental' ),
			add: __( 'Add frames', 'fair-events-experimental' ),
			title: __( 'Choose frames', 'fair-events-experimental' ),
			button: __( 'Add these frames', 'fair-events-experimental' ),
			row: ( index ) =>
				sprintf(
					/* translators: %d: frame number, from 1 */
					__( 'Frame %d', 'fair-events-experimental' ),
					index + 1
				),
		},
		[ ROLE_VIDEO ]: {
			legend: __( 'Video', 'fair-events-experimental' ),
			add: __( 'Choose or upload video', 'fair-events-experimental' ),
			replace: __( 'Replace video', 'fair-events-experimental' ),
			title: __( 'Choose a video', 'fair-events-experimental' ),
			button: __( 'Use this video', 'fair-events-experimental' ),
			row: () => __( 'Video', 'fair-events-experimental' ),
		},
		[ ROLE_STILL ]: {
			legend: __(
				'Stills the video was made from, in order (optional)',
				'fair-events-experimental'
			),
			add: __( 'Add stills', 'fair-events-experimental' ),
			title: __( 'Choose stills', 'fair-events-experimental' ),
			button: __( 'Add these stills', 'fair-events-experimental' ),
			row: ( index ) =>
				sprintf(
					/* translators: %d: still number, from 1 */
					__( 'Still %d', 'fair-events-experimental' ),
					index + 1
				),
		},
	}[ role ];

	const choose = () => {
		const opened = openMediaFrame( {
			title: copy.title,
			button: copy.button,
			mimeTypes:
				ROLE_VIDEO === role ? VIDEO_MIME_TYPES : IMAGE_MIME_TYPES,
			multiple: ! single,
			onSelect: ( chosen ) =>
				onFiles(
					addFiles(
						files,
						role,
						( Array.isArray( chosen ) ? chosen : [ chosen ] ).map(
							( attachment ) =>
								fileFromAttachment( attachment, role )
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
			mimeTypes: [ 'image/svg+xml' ],
			onSelect: ( attachment ) =>
				onFiles(
					setSource(
						files,
						key,
						sourceFromAttachment( attachment, 'image/svg+xml' )
					)
				),
		} );
		if ( ! opened ) {
			onMediaUnavailable();
		}
	};

	const full = ! single && rows.length >= MAX_FRAMES;

	return (
		<fieldset className="fair-events-marketing-fieldset">
			<legend>{ copy.legend }</legend>
			{ rows.length > 0 && (
				<ol className="fair-events-workflow-file-rows">
					{ rows.map( ( file, index ) => (
						<FileRow
							key={ file.key }
							file={ file }
							label={ copy.row( index ) }
							canMove={ ! single }
							isFirst={ 0 === index }
							isLast={ rows.length - 1 === index }
							disabled={ disabled }
							upload={ uploads[ file.key ] }
							onMove={ ( delta ) =>
								onFiles( moveFile( files, file.key, delta ) )
							}
							onRemove={ () =>
								onFiles( removeFile( files, file.key ) )
							}
							onChooseSource={ () => chooseSource( file.key ) }
							onUploadSource={ ( svg ) =>
								onUploadSource( file.key, svg )
							}
							onRemoveSource={ () =>
								onFiles( setSource( files, file.key, null ) )
							}
						/>
					) ) }
				</ol>
			) }
			<div className="fair-events-marketing-buttons">
				<Button
					variant="secondary"
					onClick={ choose }
					disabled={ disabled || full }
					accessibleWhenDisabled
				>
					{ single && rows.length ? copy.replace : copy.add }
				</Button>
				{ full && (
					<span className="fair-events-marketing-hint">
						{ sprintf(
							/* translators: %d: maximum number of frames or stills */
							__(
								'Up to %d files. Remove one to add another.',
								'fair-events-experimental'
							),
							MAX_FRAMES
						) }
					</span>
				) }
			</div>
		</fieldset>
	);
}

/**
 * Uploads of SVG sources for the files being edited.
 *
 * @param {Object}   owner   Owner of the work (see owner.js).
 * @param {Object[]} files   File rows.
 * @param {Function} onFiles Receives the next file rows.
 * @return {Object} `{ uploads, uploading, uploadSource }`: state by row key,
 *                  whether one is running, and the upload of a row's SVG.
 */
export function useSourceUploads( owner, files, onFiles ) {
	const [ uploads, setUploads ] = useState( {} );
	const uploadSource = async ( key, svg ) => {
		setUploads( ( current ) => ( {
			...current,
			[ key ]: { busy: true, error: null },
		} ) );
		const body = new window.FormData();
		body.append( 'file', svg, svg.name );
		try {
			const source = await apiFetch( {
				path: owner.paths.sources,
				method: 'POST',
				body,
			} );
			onFiles( setSource( files, key, source ) );
			setUploads( ( current ) => ( { ...current, [ key ]: undefined } ) );
		} catch ( err ) {
			setUploads( ( current ) => ( {
				...current,
				[ key ]: {
					busy: false,
					error:
						err?.message ||
						__(
							'The SVG source could not be uploaded. Try again.',
							'fair-events-experimental'
						),
				},
			} ) );
		}
	};
	return {
		uploads,
		uploading: Object.values( uploads ).some( ( upload ) => upload?.busy ),
		uploadSource,
	};
}

/**
 * Every file control of a deliverable kind: its main files, and the stills
 * of a video.
 *
 * @param {Object} props      RoleFiles props, with `kind` instead of `role`.
 * @param {string} props.kind Deliverable kind.
 * @return {JSX.Element} Fieldsets.
 */
export function WorkFiles( { kind, ...props } ) {
	const { main, extra } = rolesOf( kind );
	return (
		<>
			<RoleFiles role={ main } { ...props } />
			{ extra && <RoleFiles role={ extra } { ...props } /> }
		</>
	);
}

/**
 * Editor of new work.
 *
 * @param {Object}      props             Props.
 * @param {Object}      props.owner      Owner of the work (see owner.js).
 * @param {Object}      props.editor      `{ mode, form, original, title }`.
 * @param {Object}      props.options     Marketing options (limits).
 * @param {boolean}     props.saving      Whether a save is running.
 * @param {Object|null} props.error       Save error.
 * @param {Function}    props.onChange    Receives the next form.
 * @param {Function}    props.onSave      Saves the form.
 * @param {Function}    props.onCancel    Closes the editor.
 * @param {Function}    props.onMediaUnavailable Called when the picker cannot open.
 * @return {JSX.Element} Editor.
 */
export default function WorkEditor( {
	owner,
	editor,
	options,
	saving,
	error,
	onChange,
	onSave,
	onCancel,
	onMediaUnavailable,
} ) {
	const { mode, form, original } = editor;
	const set = ( changes ) => onChange( { ...form, ...changes } );
	const setFiles = ( files ) => set( { files } );
	const { uploads, uploading, uploadSource } = useSourceUploads(
		owner,
		form.files,
		setFiles
	);
	const busy = saving || uploading;
	const fieldErrors = error?.params || {};

	const filesMessage = {
		[ KIND_IMAGE ]: __(
			'Choose an image, write the text, or both to save.',
			'fair-events-experimental'
		),
		[ KIND_FRAMES ]: sprintf(
			/* translators: %d: maximum number of frames */
			__( 'Add 1 to %d frames to save.', 'fair-events-experimental' ),
			MAX_FRAMES
		),
		[ KIND_VIDEO ]: __(
			'Choose the video to save.',
			'fair-events-experimental'
		),
	}[ form.kind ];

	const blocker = workBlocker(
		form,
		original,
		mode,
		{
			label: __(
				'Name the deliverable to save it.',
				'fair-events-experimental'
			),
			format: __(
				'Use lowercase letters, digits and hyphens in the format, such as “instagram-story”.',
				'fair-events-experimental'
			),
			files: filesMessage,
			problem: __(
				'Replace or remove the files that cannot be used to save.',
				'fair-events-experimental'
			),
			tooLong: __(
				'Shorten the name or the text to save.',
				'fair-events-experimental'
			),
			same: __(
				'Change a file, the order or the text to save a new revision.',
				'fair-events-experimental'
			),
		},
		{
			maxLabel: options.max_label_length,
			maxText: options.max_text_length,
		}
	);

	const saveLabel = {
		create: __( 'Create deliverable', 'fair-events-experimental' ),
		alternative: __( 'Add alternative', 'fair-events-experimental' ),
		revision: __( 'Save new revision', 'fair-events-experimental' ),
	}[ mode ];

	return (
		<Card className="fair-events-marketing-editor">
			<CardHeader>
				<h3>{ editor.title }</h3>
			</CardHeader>
			<CardBody>
				<VStack spacing={ 4 }>
					{ 'revision' === mode && (
						<p className="fair-events-marketing-hint">
							{ __(
								'A new revision keeps the earlier ones and the feedback written on them. Its files never change after saving: to change them again, save another revision.',
								'fair-events-experimental'
							) }
						</p>
					) }
					{ 'create' === mode && (
						<>
							<RadioControl
								label={ __(
									'What are you making?',
									'fair-events-experimental'
								) }
								selected={ form.kind }
								options={ [
									{
										value: KIND_IMAGE,
										label: __(
											'A single image, a text, or both',
											'fair-events-experimental'
										),
									},
									{
										value: KIND_FRAMES,
										label: __(
											'Ordered frames, such as story frames or a carousel',
											'fair-events-experimental'
										),
									},
									{
										value: KIND_VIDEO,
										label: __(
											'A video, with the stills it was made from',
											'fair-events-experimental'
										),
									},
								] }
								onChange={ ( kind ) =>
									set( { kind, files: [] } )
								}
								disabled={ busy }
							/>
							<TextControl
								label={ __(
									'Name',
									'fair-events-experimental'
								) }
								value={ form.label }
								onChange={ ( label ) => set( { label } ) }
								help={
									fieldErrors.label ||
									__(
										'The piece the team needs, such as “Instagram story – early bird”.',
										'fair-events-experimental'
									)
								}
								maxLength={ options.max_label_length }
								disabled={ busy }
								__next40pxDefaultSize
								__nextHasNoMarginBottom
							/>
							<TextControl
								label={ __(
									'Format (optional)',
									'fair-events-experimental'
								) }
								value={ form.format }
								onChange={ ( format ) => set( { format } ) }
								help={
									fieldErrors.format ||
									__(
										'Where it will be used, in lowercase with hyphens, such as “instagram-story”.',
										'fair-events-experimental'
									)
								}
								disabled={ busy }
								__next40pxDefaultSize
								__nextHasNoMarginBottom
							/>
						</>
					) }
					{ 'revision' !== mode && (
						<TextControl
							label={ __(
								'Alternative name (optional)',
								'fair-events-experimental'
							) }
							value={ form.alternativeLabel }
							onChange={ ( alternativeLabel ) =>
								set( { alternativeLabel } )
							}
							help={ __(
								'Tells this design apart from the others offered for comparison, such as “Dark background”.',
								'fair-events-experimental'
							) }
							maxLength={ options.max_label_length }
							disabled={ busy }
							__next40pxDefaultSize
							__nextHasNoMarginBottom
						/>
					) }

					<Notice status="info" isDismissible={ false }>
						{ isOccasion( owner )
							? __(
									'Files are ordinary Media Library files. Anyone with a file’s link can open it as soon as it is uploaded, although the occasion page itself is private. Deleting work here keeps the files and their links working; delete them in the Media Library to remove them.',
									'fair-events-experimental'
								)
							: __(
									'Files are ordinary Media Library files. Anyone with a file’s link can open it as soon as it is uploaded, even before the event is published. Deleting work here keeps the files and their links working; delete them in the Media Library to remove them.',
									'fair-events-experimental'
								) }
					</Notice>

					<WorkFiles
						kind={ form.kind }
						files={ form.files }
						disabled={ busy }
						uploads={ uploads }
						onFiles={ setFiles }
						onUploadSource={ uploadSource }
						onMediaUnavailable={ onMediaUnavailable }
					/>
					{ fieldErrors.media && (
						<p className="fair-events-marketing-problem">
							{ fieldErrors.media }
						</p>
					) }

					<SelectControl
						label={ __(
							'Text format',
							'fair-events-experimental'
						) }
						value={ form.textFormat }
						options={ [
							{
								value: FORMAT_PLAIN,
								label: __(
									'Plain text',
									'fair-events-experimental'
								),
							},
							{
								value: FORMAT_HTML,
								label: __( 'HTML', 'fair-events-experimental' ),
							},
						] }
						onChange={ ( textFormat ) => set( { textFormat } ) }
						help={
							fieldErrors.text_format ||
							__(
								'How the text is shown and copied. Switching keeps what you typed.',
								'fair-events-experimental'
							)
						}
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextareaControl
						label={
							FORMAT_HTML === form.textFormat
								? __(
										'Accompanying text (HTML source, optional)',
										'fair-events-experimental'
									)
								: __(
										'Accompanying text (optional)',
										'fair-events-experimental'
									)
						}
						value={ form.text }
						onChange={ ( text ) => set( { text } ) }
						help={
							fieldErrors.text ||
							( FORMAT_HTML === form.textFormat
								? __(
										'Headings, paragraphs, lists, bold, italics, quotes and links are kept; saving removes scripts, styles, images, other markup and unsafe links.',
										'fair-events-experimental'
									)
								: __(
										'Saved exactly as typed: emoji, spacing and line breaks are kept.',
										'fair-events-experimental'
									) )
						}
						rows={ 6 }
						disabled={ busy }
						className="fair-events-marketing-text"
						__nextHasNoMarginBottom
					/>

					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error.message }
						</Notice>
					) }

					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ onSave }
							isBusy={ saving }
							disabled={ busy || !! blocker }
							accessibleWhenDisabled
							aria-describedby={
								blocker
									? 'fair-events-workflow-save-reason'
									: undefined
							}
						>
							{ saveLabel }
						</Button>
						<Button
							variant="tertiary"
							onClick={ onCancel }
							disabled={ busy }
						>
							{ __( 'Cancel', 'fair-events-experimental' ) }
						</Button>
						{ blocker && (
							<span
								id="fair-events-workflow-save-reason"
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
