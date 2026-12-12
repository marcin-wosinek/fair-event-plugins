import './style.css';

import { useBlockProps, InspectorControls } from '@wordpress/block-editor';
import { __ } from '@wordpress/i18n';
import CategoryPreferencesPanel from 'fair-events-shared/src/CategoryPreferencesPanel.js';
import { registerFormBlockType } from '../shared/register-form-block.js';

/**
 * Category panel labels, declared here so they are extracted into the
 * fair-form catalog.
 *
 * @return {Object} Labels for CategoryPreferencesPanel.
 */
const categoryPreferencesLabels = () => ( {
	title: __( 'Category Preferences', 'fair-form' ),
	toggle: __( 'Show category preferences', 'fair-form' ),
	toggleHelp: __(
		'Let subscribers choose which categories of content they want to receive.',
		'fair-form'
	),
	selectionHelp: __(
		'Select which categories to show in the form. If none are selected, all categories will be shown.',
		'fair-form'
	),
	available: __( 'Available categories', 'fair-form' ),
	preselected: __( 'Preselected categories', 'fair-form' ),
	preselectedHelp: __(
		'Categories checked by default when the form loads.',
		'fair-form'
	),
} );

registerFormBlockType( 'fair-form-mailing-signup', {
	edit: ( { attributes, setAttributes } ) => {
		const { showCategories } = attributes;

		const blockProps = useBlockProps( {
			className: 'fair-form-question fair-form-mailing-signup',
		} );

		return (
			<>
				<InspectorControls>
					<CategoryPreferencesPanel
						attributes={ attributes }
						setAttributes={ setAttributes }
						labels={ categoryPreferencesLabels() }
					/>
				</InspectorControls>

				<div { ...blockProps }>
					<p>
						<label>
							<input type="checkbox" disabled checked />
							{ __(
								'Sign me up for the mailing list',
								'fair-form'
							) }
						</label>
					</p>
					{ showCategories && (
						<p className="fair-form-mailing-signup-categories-preview">
							<em>
								{ __(
									'Category preferences will be shown here',
									'fair-form'
								) }
							</em>
						</p>
					) }
				</div>
			</>
		);
	},
	save: () => {
		return null;
	},
} );
