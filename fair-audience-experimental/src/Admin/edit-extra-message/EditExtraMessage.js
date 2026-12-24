import { __ } from '@wordpress/i18n';
import { useState, useEffect, useRef } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ToggleControl,
	SelectControl,
	Spinner,
	Notice,
} from '@wordpress/components';

const LIST_URL = 'admin.php?page=fair-audience-extra-messages';

export default function EditExtraMessage() {
	// Known from the start, so a message that fails to load is never
	// mistaken for a new one.
	const [ messageId ] = useState( () =>
		new URLSearchParams( window.location.search ).get( 'message_id' )
	);
	const [ isLoading, setIsLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );
	// Why the form could not be saved: missing content or a failed request.
	const [ saveError, setSaveError ] = useState( null );
	const [ formData, setFormData ] = useState( {
		content: '',
		is_active: true,
		category_id: '',
	} );
	const [ categories, setCategories ] = useState( [] );
	const editorInitialized = useRef( false );
	const headingRef = useRef( null );
	const isFormShown = ! isLoading && ! loadError;

	useEffect( () => {
		loadData();
	}, [] );

	// Initialize TinyMCE once its textarea is on the page.
	useEffect( () => {
		if ( ! isFormShown || editorInitialized.current ) {
			return;
		}

		if ( window.wp && window.wp.editor ) {
			window.wp.editor.initialize( 'extra-message-content', {
				tinymce: {
					toolbar1:
						'bold,italic,bullist,numlist,link,unlink,removeformat',
					plugins: 'lists,link',
					branding: false,
					menubar: false,
					statusbar: false,
				},
				quicktags: true,
				mediaButtons: false,
			} );
			editorInitialized.current = true;
		}

		return () => {
			if ( window.wp && window.wp.editor && editorInitialized.current ) {
				window.wp.editor.remove( 'extra-message-content' );
				editorInitialized.current = false;
			}
		};
	}, [ isFormShown ] );

	const loadData = async () => {
		// Fetch categories.
		try {
			const cats = await apiFetch( {
				path: '/wp/v2/categories?per_page=100',
			} );
			setCategories( cats );
		} catch {
			// Non-critical: categories dropdown will just show "All".
		}

		if ( messageId ) {
			try {
				const response = await apiFetch( {
					path: `/fair-audience/v1/extra-messages/${ messageId }`,
				} );
				setFormData( {
					content: response.content,
					is_active: response.is_active,
					category_id:
						response.category_id !== null
							? String( response.category_id )
							: '',
				} );
			} catch ( err ) {
				setLoadError(
					err?.message ||
						__(
							'The extra message could not be loaded.',
							'fair-audience-experimental'
						)
				);
			}
		}

		setIsLoading( false );
	};

	const handleRetryLoad = () => {
		// The retry button goes away with the error it belongs to.
		headingRef.current?.focus();
		setLoadError( null );
		setIsLoading( true );
		void loadData();
	};

	const getEditorContent = () => {
		if ( window.tinymce ) {
			const editor = window.tinymce.get( 'extra-message-content' );
			if ( editor ) {
				return editor.getContent();
			}
		}
		const textarea = document.getElementById( 'extra-message-content' );
		return textarea ? textarea.value : '';
	};

	const handleSubmit = async () => {
		const content = getEditorContent();
		setSaveError( null );

		if ( ! content || content === '<p></p>' || content === '<br>' ) {
			setSaveError(
				__(
					'Please enter message content.',
					'fair-audience-experimental'
				)
			);
			return;
		}

		setIsSaving( true );

		try {
			const method = messageId ? 'PUT' : 'POST';
			const path = messageId
				? `/fair-audience/v1/extra-messages/${ messageId }`
				: '/fair-audience/v1/extra-messages';

			await apiFetch( {
				path,
				method,
				data: {
					content,
					is_active: formData.is_active,
					category_id: formData.category_id
						? Number.parseInt( formData.category_id, 10 )
						: null,
				},
			} );

			window.location.href = LIST_URL;
		} catch ( err ) {
			setSaveError(
				err?.message ||
					__(
						'The extra message could not be saved. Your changes are still here: try again.',
						'fair-audience-experimental'
					)
			);
			setIsSaving( false );
		}
	};

	const heading = (
		<h1 ref={ headingRef } tabIndex={ -1 }>
			{ messageId
				? __( 'Edit Extra Message', 'fair-audience-experimental' )
				: __( 'Add New Extra Message', 'fair-audience-experimental' ) }
		</h1>
	);

	if ( isLoading || loadError ) {
		return (
			<div className="wrap">
				{ heading }
				{ loadError ? (
					<Notice
						status="error"
						isDismissible={ false }
						actions={ [
							{
								label: __(
									'Try again',
									'fair-audience-experimental'
								),
								onClick: handleRetryLoad,
							},
							{
								label: __(
									'Back to extra messages',
									'fair-audience-experimental'
								),
								url: LIST_URL,
							},
						] }
					>
						{ loadError }
					</Notice>
				) : (
					<Spinner />
				) }
			</div>
		);
	}

	return (
		<div className="wrap">
			{ heading }

			<div
				style={ {
					marginTop: '20px',
					backgroundColor: '#ffffff',
					border: '1px solid #ddd',
					borderRadius: '4px',
					padding: '20px',
					boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
				} }
			>
				<label
					htmlFor="extra-message-content"
					style={ {
						display: 'block',
						marginBottom: '8px',
						fontWeight: '600',
					} }
				>
					{ __( 'Content', 'fair-audience-experimental' ) }
				</label>
				<textarea
					id="extra-message-content"
					defaultValue={ formData.content }
					rows={ 10 }
					style={ { width: '100%' } }
				/>

				<div style={ { marginTop: '16px' } }>
					<SelectControl
						label={ __( 'Category', 'fair-audience-experimental' ) }
						value={ formData.category_id }
						options={ [
							{
								label: __(
									'All categories',
									'fair-audience-experimental'
								),
								value: '',
							},
							...categories.map( ( cat ) => ( {
								label: cat.name,
								value: String( cat.id ),
							} ) ),
						] }
						onChange={ ( value ) =>
							setFormData( {
								...formData,
								category_id: value,
							} )
						}
						help={ __(
							'Limit this message to events in a specific category, or leave as "All categories" for all events.',
							'fair-audience-experimental'
						) }
					/>
				</div>

				<div style={ { marginTop: '16px' } }>
					<ToggleControl
						label={ __( 'Active', 'fair-audience-experimental' ) }
						checked={ formData.is_active }
						onChange={ ( value ) =>
							setFormData( { ...formData, is_active: value } )
						}
						help={ __(
							'Active messages are appended to system emails.',
							'fair-audience-experimental'
						) }
					/>
				</div>
			</div>

			{ saveError && (
				<Notice status="error" isDismissible={ false }>
					{ saveError }
				</Notice>
			) }

			<div style={ { marginTop: '20px' } }>
				<Button
					isPrimary
					onClick={ handleSubmit }
					disabled={ isSaving }
				>
					{ isSaving
						? __( 'Saving...', 'fair-audience-experimental' )
						: messageId
							? __(
									'Update Message',
									'fair-audience-experimental'
								)
							: __(
									'Create Message',
									'fair-audience-experimental'
								) }
				</Button>{ ' ' }
				<Button isSecondary href={ LIST_URL } disabled={ isSaving }>
					{ __( 'Cancel', 'fair-audience-experimental' ) }
				</Button>
			</div>
		</div>
	);
}
