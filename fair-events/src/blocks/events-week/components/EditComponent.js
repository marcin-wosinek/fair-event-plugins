/**
 * Events Week View Block - Edit Component
 *
 * @package FairEvents
 */

import { __ } from '@wordpress/i18n';
import { useBlockProps, InspectorControls } from '@wordpress/block-editor';
import { PanelBody, ToggleControl, Notice } from '@wordpress/components';
import ServerSideRender from '@wordpress/server-side-render';
import { EventSourceSelector } from 'fair-events-shared';
import BlockCategorySelector from '../../components/BlockCategorySelector.js';
import BlockColorSettings from '../../components/BlockColorSettings.js';

const EditComponent = ( { attributes, setAttributes } ) => {
	const { showNavigation, showDrafts, eventSources, showCopySummary } =
		attributes;

	const blockProps = useBlockProps();

	const hasOldFormat =
		eventSources.length > 0 &&
		typeof eventSources[ 0 ] === 'object' &&
		'icalFeed' in eventSources[ 0 ];

	return (
		<>
			<InspectorControls>
				<PanelBody
					title={ __( 'Week View Settings', 'fair-events' ) }
					initialOpen={ true }
				>
					<ToggleControl
						label={ __( 'Show Navigation', 'fair-events' ) }
						checked={ showNavigation }
						onChange={ ( value ) =>
							setAttributes( { showNavigation: value } )
						}
						help={ __(
							'Display previous/next week navigation',
							'fair-events'
						) }
					/>

					<ToggleControl
						label={ __( 'Show Draft Events', 'fair-events' ) }
						checked={ showDrafts }
						onChange={ ( value ) =>
							setAttributes( { showDrafts: value } )
						}
					/>

					<ToggleControl
						label={ __(
							'Show Copy Summary Button',
							'fair-events'
						) }
						checked={ showCopySummary }
						onChange={ ( value ) =>
							setAttributes( { showCopySummary: value } )
						}
						help={ __(
							'Displays a button to copy week summary as text',
							'fair-events'
						) }
					/>

					<BlockCategorySelector
						attributes={ attributes }
						setAttributes={ setAttributes }
					/>
				</PanelBody>

				<BlockColorSettings
					attributes={ attributes }
					setAttributes={ setAttributes }
				/>

				<PanelBody
					title={ __( 'Event Feeds', 'fair-events' ) }
					initialOpen={ false }
				>
					{ hasOldFormat && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'Event feed format has changed. Please re-select your event feeds.',
								'fair-events'
							) }
						</Notice>
					) }
					<EventSourceSelector
						selectedSources={ eventSources }
						onChange={ ( slugs ) =>
							setAttributes( { eventSources: slugs } )
						}
						label=""
					/>
				</PanelBody>
			</InspectorControls>

			<div { ...blockProps }>
				<ServerSideRender
					block="fair-events/events-week"
					attributes={ attributes }
				/>
			</div>
		</>
	);
};

export default EditComponent;
