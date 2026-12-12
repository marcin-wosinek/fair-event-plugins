import './style.css';
import './editor.css';

import { registerBlockType } from '@wordpress/blocks';
import { useBlockProps, InspectorControls } from '@wordpress/block-editor';
import { PanelBody, TextControl, TextareaControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import ServerSideRender from '@wordpress/server-side-render';
import CategoryPreferencesPanel from 'fair-events-shared/src/CategoryPreferencesPanel.js';
import WeeklyUpdatePanel from './WeeklyUpdatePanel.js';

/**
 * Category panel labels, declared here so they are extracted into the
 * fair-audience catalog.
 *
 * @return {Object} Labels for CategoryPreferencesPanel.
 */
const categoryPreferencesLabels = () => ( {
	title: __( 'Category Preferences', 'fair-audience' ),
	toggle: __( 'Show category preferences', 'fair-audience' ),
	toggleHelp: __(
		'Let subscribers choose which categories of content they want to receive.',
		'fair-audience'
	),
	selectionHelp: __(
		'Select which categories to show in the form. If none are selected, all categories will be shown.',
		'fair-audience'
	),
	available: __( 'Available categories', 'fair-audience' ),
	preselected: __( 'Preselected categories', 'fair-audience' ),
	preselectedHelp: __(
		'Categories checked by default when the form loads.',
		'fair-audience'
	),
} );

registerBlockType( 'fair-audience/mailing-signup', {
	edit: ( { attributes, setAttributes } ) => {
		const { submitButtonText, successMessage } = attributes;

		const blockProps = useBlockProps( {
			className: 'fair-audience-mailing-signup',
		} );

		return (
			<>
				<InspectorControls>
					<PanelBody title={ __( 'Form Settings', 'fair-audience' ) }>
						<TextControl
							label={ __(
								'Submit Button Text',
								'fair-audience'
							) }
							value={ submitButtonText }
							onChange={ ( value ) =>
								setAttributes( { submitButtonText: value } )
							}
							placeholder={ __( 'Subscribe', 'fair-audience' ) }
						/>
						<TextareaControl
							label={ __( 'Success Message', 'fair-audience' ) }
							value={ successMessage }
							onChange={ ( value ) =>
								setAttributes( { successMessage: value } )
							}
							placeholder={ __(
								'Please check your email to confirm your subscription.',
								'fair-audience'
							) }
							help={ __(
								'Message shown after successful signup.',
								'fair-audience'
							) }
						/>
					</PanelBody>
					<CategoryPreferencesPanel
						attributes={ attributes }
						setAttributes={ setAttributes }
						labels={ categoryPreferencesLabels() }
					/>
					<WeeklyUpdatePanel
						attributes={ attributes }
						setAttributes={ setAttributes }
					/>
				</InspectorControls>

				<div { ...blockProps }>
					<ServerSideRender
						block="fair-audience/mailing-signup"
						attributes={ attributes }
					/>
				</div>
			</>
		);
	},
	save: () => {
		return null; // Dynamic block, rendered via PHP
	},
} );
