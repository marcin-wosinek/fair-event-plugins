/**
 * Form of one occasion asset: label, text and an optional raster image.
 *
 * Keeps everything the organizer typed when saving fails.
 *
 * @package FairEventsExperimental
 */

import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Notice,
	SelectControl,
	TextControl,
	TextareaControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import {
	FORMAT_HTML,
	FORMAT_PLAIN,
	blockedReason,
	emptyForm,
	formFromAsset,
	imageProblem,
	isDirty,
} from './utils.js';
import { fetchImage } from './api.js';

const settings = () => window.fairEventsMarketingAssetsData || {};

export default function AssetForm( {
	occasionId,
	asset,
	isSaving,
	error,
	onSave,
	onCancel,
	onDirtyChange,
} ) {
	const [ form, setForm ] = useState( () =>
		asset ? formFromAsset( asset ) : emptyForm()
	);
	const [ fileProblem, setFileProblem ] = useState( '' );
	const [ previewUrl, setPreviewUrl ] = useState( '' );
	const fileInput = useRef( null );
	const { imageMaxBytes = 2097152, imageTypes = [] } = settings();

	const set = ( patch ) =>
		setForm( ( current ) => ( { ...current, ...patch } ) );

	// Preview: the chosen file, or the stored image through the REST route.
	useEffect( () => {
		let url = '';
		let active = true;
		if ( form.imageFile ) {
			url = window.URL.createObjectURL( form.imageFile );
			setPreviewUrl( url );
		} else if ( asset?.image && ! form.removeImage ) {
			fetchImage( occasionId, asset.id )
				.then( ( blob ) => {
					if ( active ) {
						url = window.URL.createObjectURL( blob );
						setPreviewUrl( url );
					}
				} )
				.catch( () => active && setPreviewUrl( '' ) );
		} else {
			setPreviewUrl( '' );
		}
		return () => {
			active = false;
			if ( url ) {
				window.URL.revokeObjectURL( url );
			}
		};
	}, [ form.imageFile, form.removeImage, asset, occasionId ] );

	const dirty = isDirty( form, asset );
	useEffect( () => {
		onDirtyChange?.( dirty );
		return () => onDirtyChange?.( false );
	}, [ dirty, onDirtyChange ] );

	const chooseFile = ( event ) => {
		const file = event.target.files?.[ 0 ];
		if ( ! file ) {
			return;
		}
		const problem = imageProblem( file, imageMaxBytes, imageTypes );
		setFileProblem( problem );
		if ( problem ) {
			event.target.value = '';
			return;
		}
		set( { imageFile: file, removeImage: false } );
	};

	const clearImage = () => {
		if ( fileInput.current ) {
			fileInput.current.value = '';
		}
		setFileProblem( '' );
		set( { imageFile: null, removeImage: !! asset?.image } );
	};

	const blocked = blockedReason( form, asset );
	const hasImage =
		!! form.imageFile || ( !! asset?.image && ! form.removeImage );
	const limit = sprintf(
		/* translators: %s: size limit, such as "2 MiB" */
		__( 'JPEG, PNG, GIF or WebP, up to %s.', 'fair-events-experimental' ),
		'2 MiB'
	);

	return (
		<VStack spacing={ 3 } className="fair-events-marketing-assets__form">
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			<TextControl
				label={ __( 'Label', 'fair-events-experimental' ) }
				help={ __(
					'Say where it is used, for example “Instagram post”.',
					'fair-events-experimental'
				) }
				value={ form.label }
				onChange={ ( label ) => set( { label } ) }
				__nextHasNoMarginBottom
			/>
			<SelectControl
				label={ __( 'Text format', 'fair-events-experimental' ) }
				value={ form.textFormat }
				options={ [
					{
						value: FORMAT_PLAIN,
						label: __( 'Plain text', 'fair-events-experimental' ),
					},
					{
						value: FORMAT_HTML,
						label: __(
							'Formatted text (HTML)',
							'fair-events-experimental'
						),
					},
				] }
				onChange={ ( textFormat ) => set( { textFormat } ) }
				__nextHasNoMarginBottom
			/>
			<TextareaControl
				label={ __( 'Text', 'fair-events-experimental' ) }
				value={ form.text }
				rows={ 8 }
				onChange={ ( text ) => set( { text } ) }
				__nextHasNoMarginBottom
			/>
			<div>
				<label
					htmlFor="fair-events-marketing-assets-image"
					style={ { display: 'block', marginBottom: 4 } }
				>
					{ __( 'Image', 'fair-events-experimental' ) }
				</label>
				<input
					id="fair-events-marketing-assets-image"
					ref={ fileInput }
					type="file"
					accept={ imageTypes.join( ',' ) }
					onChange={ chooseFile }
				/>
				<p className="description">{ limit }</p>
				{ fileProblem && (
					<Notice status="error" isDismissible={ false }>
						{ 'size' === fileProblem
							? sprintf(
									/* translators: %s: size limit, such as "2 MiB" */
									__(
										'That image is larger than %s. Choose a smaller one.',
										'fair-events-experimental'
									),
									'2 MiB'
								)
							: __(
									'Choose a JPEG, PNG, GIF or WebP image.',
									'fair-events-experimental'
								) }
					</Notice>
				) }
				{ previewUrl && (
					<img
						className="fair-events-marketing-assets__image"
						src={ previewUrl }
						alt={ form.label }
					/>
				) }
				{ hasImage && (
					<Button variant="link" isDestructive onClick={ clearImage }>
						{ __( 'Remove image', 'fair-events-experimental' ) }
					</Button>
				) }
			</div>
			{ dirty && (
				<p className="description" style={ { margin: 0 } }>
					{ __( 'Unsaved changes', 'fair-events-experimental' ) }
				</p>
			) }
			{ blocked && (
				<p className="description" style={ { margin: 0 } }>
					{ 'label' === blocked
						? __(
								'A label is required.',
								'fair-events-experimental'
							)
						: __(
								'Add text or an image.',
								'fair-events-experimental'
							) }
				</p>
			) }
			<div className="fair-events-marketing-assets__buttons">
				<Button
					variant="primary"
					isBusy={ isSaving }
					disabled={ isSaving || !! blocked || ! dirty }
					accessibleWhenDisabled
					onClick={ () => onSave( form ) }
				>
					{ asset
						? __( 'Save asset', 'fair-events-experimental' )
						: __( 'Add asset', 'fair-events-experimental' ) }
				</Button>
				<Button
					variant="tertiary"
					disabled={ isSaving }
					onClick={ onCancel }
				>
					{ __( 'Cancel', 'fair-events-experimental' ) }
				</Button>
			</div>
		</VStack>
	);
}
