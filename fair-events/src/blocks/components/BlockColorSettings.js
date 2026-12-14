/**
 * Event and header color panel shared by the Events Calendar and Events Week
 * editors.
 *
 * Clearing a color restores the block.json default for that attribute.
 *
 * @package FairEvents
 */

import { __ } from '@wordpress/i18n';
import { PanelColorSettings } from '@wordpress/block-editor';

/**
 * Value stored when an editor clears each color.
 */
export const DEFAULT_BLOCK_COLORS = {
	backgroundColor: 'primary',
	textColor: '#ffffff',
	headerBackgroundColor: '#f9f9f9',
};

/**
 * @param {Object}   props
 * @param {Object}   props.attributes    - The selected block's attributes.
 * @param {Function} props.setAttributes - The selected block's attribute setter.
 * @param {*}        [props.children]    - Extra content shown below the colors.
 */
export default function BlockColorSettings( {
	attributes,
	setAttributes,
	children,
} ) {
	const colorSetting = ( name, label ) => ( {
		value: attributes[ name ],
		onChange: ( color ) =>
			setAttributes( {
				[ name ]: color || DEFAULT_BLOCK_COLORS[ name ],
			} ),
		label,
	} );

	return (
		<PanelColorSettings
			title={ __( 'Colors', 'fair-events' ) }
			colorSettings={ [
				colorSetting(
					'backgroundColor',
					__( 'Event Background', 'fair-events' )
				),
				colorSetting( 'textColor', __( 'Event Text', 'fair-events' ) ),
				colorSetting(
					'headerBackgroundColor',
					__( 'Header Background', 'fair-events' )
				),
			] }
		>
			{ children }
		</PanelColorSettings>
	);
}
