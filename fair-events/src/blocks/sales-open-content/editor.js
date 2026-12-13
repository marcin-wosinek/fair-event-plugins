/**
 * Sales Open Content Block - Editor Component
 *
 * A container whose nested blocks are shown on the public page only while
 * the event's ticket sales are open (see
 * FairEvents\Services\SalesOpenContent). In the editor the nested blocks
 * stay editable in every sale state.
 *
 * @package FairEvents
 */

import { registerBlockType } from '@wordpress/blocks';
import {
	useBlockProps,
	useInnerBlocksProps,
	InspectorControls,
	InnerBlocks,
} from '@wordpress/block-editor';
import { ComboboxControl, PanelBody } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import metadata from './block.json';
import useEventDateOptions, { CURRENT_EVENT_VALUE } from './event-options.js';
import './editor.css';

const TEMPLATE = [
	[
		'core/paragraph',
		{
			placeholder: __(
				'Add content visitors see while ticket sales are open…',
				'fair-events'
			),
		},
	],
];

/**
 * Edit component.
 *
 * @param {Object}   props               Block props.
 * @param {Object}   props.attributes    Block attributes.
 * @param {Function} props.setAttributes Attribute setter.
 * @return {JSX.Element} Editor markup.
 */
export function Edit( { attributes, setAttributes } ) {
	const { eventDateId = 0 } = attributes;
	const blockProps = useBlockProps( {
		className: 'fair-events-sales-open-content-editor',
	} );
	const innerBlocksProps = useInnerBlocksProps(
		{ className: 'fair-events-sales-open-content-editor__content' },
		{
			template: TEMPLATE,
			renderAppender: InnerBlocks.ButtonBlockAppender,
		}
	);
	const { options, isLoading, setSearch } = useEventDateOptions(
		eventDateId,
		__( 'Current event', 'fair-events' )
	);

	return (
		<div { ...blockProps }>
			<InspectorControls>
				<PanelBody title={ __( 'Event', 'fair-events' ) }>
					<ComboboxControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Event', 'fair-events' ) }
						help={ __(
							'Current event uses the event this page belongs to. Choose an event to use this block on any page.',
							'fair-events'
						) }
						value={
							eventDateId > 0
								? String( eventDateId )
								: CURRENT_EVENT_VALUE
						}
						options={ options }
						isLoading={ isLoading }
						onFilterValueChange={ setSearch }
						onChange={ ( value ) =>
							setAttributes( {
								eventDateId: value
									? Number.parseInt( value, 10 ) || 0
									: 0,
							} )
						}
					/>
				</PanelBody>
			</InspectorControls>
			<p className="fair-events-sales-open-content-editor__label">
				{ __(
					'Visitors see this content only while ticket sales are open.',
					'fair-events'
				) }
			</p>
			<div { ...innerBlocksProps } />
		</div>
	);
}

registerBlockType( metadata.name, {
	...metadata,
	edit: Edit,
	save: () => <InnerBlocks.Content />,
} );
