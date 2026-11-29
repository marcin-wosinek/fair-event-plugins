/**
 * Group block event links (#2507).
 *
 * Registers the Group link attribute, keeps each target linked from one
 * Group per article, and, while Marketing assets are on in an event
 * article, adds the Event link panel and the editor-only indicator.
 */

import { addFilter } from '@wordpress/hooks';
import { createHigherOrderComponent } from '@wordpress/compose';
import {
	InspectorControls,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { dispatch, select, subscribe, useSelect } from '@wordpress/data';
import { useMemo } from '@wordpress/element';

import {
	ATTRIBUTE,
	collectLinkedGroups,
	linkKey,
	readLink,
	reconcileClaims,
} from './claims.js';
import { buildTargets, linkStatus } from './targets.js';
import EventLinkPanel, { indicatorText } from './EventLinkPanel.js';
import { STORE_NAME, registerStore } from './store.js';
import './editor-canvas.css';

const NAMESPACE = 'fair-events-experimental/group-event-link';

const config = window.fairEventsExperimentalGroupLink || { enabled: false };
const targets = config.enabled ? buildTargets( config ) : null;

// The attribute is registered whatever the configuration, so an article
// edited while linking is unavailable keeps its links.
addFilter( 'blocks.registerBlockType', NAMESPACE, ( settings, name ) => {
	if ( 'core/group' !== name ) {
		return settings;
	}
	return {
		...settings,
		attributes: {
			...settings.attributes,
			[ ATTRIBUTE ]: { type: 'object' },
		},
	};
} );

registerStore();

// Keep claims in step with the article. A duplicated or pasted Group that
// links an already claimed target loses its link; the original keeps it.
let claimState = { claims: {}, knownIds: new Set() };
let lastBlocks = null;
subscribe( () => {
	const blocks = select( blockEditorStore ).getBlocks();
	if ( blocks === lastBlocks ) {
		return;
	}
	lastBlocks = blocks;
	claimState = reconcileClaims( claimState, blocks );
	dispatch( STORE_NAME ).setClaims( claimState.claims );
	if ( claimState.toClear.length ) {
		const editor = dispatch( blockEditorStore );
		// Part of the duplicate or paste: one undo step reverts both.
		editor.__unstableMarkNextChangeAsNotPersistent?.();
		editor.updateBlockAttributes( claimState.toClear, {
			[ ATTRIBUTE ]: undefined,
		} );
	}
}, blockEditorStore );

/**
 * Client ID of a Group other than `clientId` linking `key` in the latest
 * article, or null.
 *
 * @param {string} key      Claim key.
 * @param {string} clientId Group to leave out.
 * @return {string|null} Client ID.
 */
function findOtherLinkedBy( key, clientId ) {
	const { groups } = collectLinkedGroups(
		select( blockEditorStore ).getBlocks()
	);
	const other = groups.find(
		( group ) => group.key === key && group.clientId !== clientId
	);
	return other ? other.clientId : null;
}

function useStatus( clientId, link ) {
	const key = linkKey( link );
	const claimant = useSelect(
		( storeSelect ) => storeSelect( STORE_NAME ).getClaimant( key ),
		[ key ]
	);
	return linkStatus( link, targets, claimant, clientId );
}

function GroupEventLinkControls( { clientId, attributes, setAttributes } ) {
	const link = readLink( attributes[ ATTRIBUTE ] );
	const status = useStatus( clientId, link );
	const blocks = useSelect(
		( storeSelect ) => storeSelect( blockEditorStore ).getBlocks(),
		[]
	);
	const takenKeys = useMemo(
		() =>
			new Set(
				collectLinkedGroups( blocks )
					.groups.filter( ( group ) => group.clientId !== clientId )
					.map( ( group ) => group.key )
			),
		[ blocks, clientId ]
	);

	return (
		<InspectorControls>
			<EventLinkPanel
				clientId={ clientId }
				link={ attributes[ ATTRIBUTE ] }
				config={ config }
				targets={ targets }
				status={ status }
				takenKeys={ takenKeys }
				findOtherLinkedBy={ findOtherLinkedBy }
				setAttributes={ setAttributes }
			/>
		</InspectorControls>
	);
}

const withEventLinkPanel = createHigherOrderComponent(
	( BlockEdit ) => ( props ) => {
		if ( 'core/group' !== props.name || ! config.enabled ) {
			return <BlockEdit { ...props } />;
		}
		return (
			<>
				<BlockEdit { ...props } />
				{ props.isSelected && <GroupEventLinkControls { ...props } /> }
			</>
		);
	},
	'withFairEventsGroupEventLinkPanel'
);

function LinkedGroupBlock( { BlockListBlock, link, ...props } ) {
	const status = useStatus( props.clientId, link );
	return (
		<BlockListBlock
			{ ...props }
			className={ [
				props.className,
				'has-fair-event-link',
				`is-fair-event-link-${ status.state }`,
			]
				.filter( Boolean )
				.join( ' ' ) }
			wrapperProps={ {
				...props.wrapperProps,
				'data-fair-event-link': indicatorText( status ),
			} }
		/>
	);
}

const withEventLinkIndicator = createHigherOrderComponent(
	( BlockListBlock ) => ( props ) => {
		const link =
			'core/group' === props.name && config.enabled
				? readLink( props.attributes?.[ ATTRIBUTE ] )
				: null;
		if ( ! link ) {
			return <BlockListBlock { ...props } />;
		}
		return (
			<LinkedGroupBlock
				{ ...props }
				BlockListBlock={ BlockListBlock }
				link={ link }
			/>
		);
	},
	'withFairEventsGroupEventLinkIndicator'
);

addFilter( 'editor.BlockEdit', NAMESPACE, withEventLinkPanel );
addFilter( 'editor.BlockListBlock', NAMESPACE, withEventLinkIndicator );
