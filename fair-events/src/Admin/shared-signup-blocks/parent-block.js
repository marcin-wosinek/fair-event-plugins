/**
 * Settings-only parent block of the site-wide signup blocks (#2577).
 *
 * Fair Form questions may only be inserted inside a form-like ancestor, so
 * the Settings editor wraps the shared blocks in this block. It is never
 * saved: the tab stores only its inner blocks.
 *
 * @package FairEvents
 */

/**
 * WordPress dependencies
 */
import { getBlockType, registerBlockType } from '@wordpress/blocks';
import {
	InnerBlocks,
	useBlockProps,
	useInnerBlocksProps,
} from '@wordpress/block-editor';
import { useSelect } from '@wordpress/data';
import { __ } from '@wordpress/i18n';

export const PARENT_BLOCK_NAME = 'fair-events/shared-signup-blocks';

// Text blocks always offered.
export const TEXT_BLOCKS = [ 'core/heading', 'core/paragraph', 'core/list' ];

export const CONDITIONAL_BLOCK = 'fair-form/fair-form-conditional';

// Event Signup's question set (see event-signup/editor.js), offered while
// Fair Form is active. Uploads and mailing signup stay out.
export const QUESTION_BLOCKS = [
	'fair-form/fair-form-short-text',
	'fair-form/fair-form-long-text',
	'fair-form/fair-form-email',
	'fair-form/fair-form-phone',
	'fair-form/fair-form-url',
	'fair-form/fair-form-date',
	'fair-form/fair-form-datetime',
	'fair-form/fair-form-select-one',
	'fair-form/fair-form-radio',
	'fair-form/fair-form-multiselect',
	'fair-form/fair-form-consent',
	CONDITIONAL_BLOCK,
];

/**
 * Editor of the parent block: its inner blocks only.
 *
 * @return {JSX.Element} The inner blocks area.
 */
function Edit() {
	const blockProps = useBlockProps( {
		className: 'fair-events-shared-signup-blocks-root',
	} );

	const questionsRegistered = useSelect(
		( select ) =>
			!! select( 'core/blocks' ).getBlockType(
				'fair-form/fair-form-short-text'
			),
		[]
	);

	const innerBlocksProps = useInnerBlocksProps( blockProps, {
		allowedBlocks: questionsRegistered
			? [ ...TEXT_BLOCKS, ...QUESTION_BLOCKS ]
			: // Saved questions stay as WordPress' placeholder for a
				// missing block, which can then be cut and pasted back.
				[ ...TEXT_BLOCKS, 'core/missing' ],
		renderAppender: InnerBlocks.ButtonBlockAppender,
	} );

	return <div { ...innerBlocksProps } />;
}

/**
 * Register the parent block once.
 *
 * @return {void}
 */
export function registerParentBlock() {
	if ( getBlockType( PARENT_BLOCK_NAME ) ) {
		return;
	}
	registerBlockType( PARENT_BLOCK_NAME, {
		apiVersion: 3,
		title: __( 'Shared signup blocks', 'fair-events' ),
		category: 'widgets',
		// Not a real block: this one can't be inserted anywhere. It also
		// keeps WordPress, which removes an unchanged parent along with its
		// last block even when locked, from emptying the editor of it.
		parent: [ 'fair-events/settings-page' ],
		supports: {
			html: false,
			inserter: false,
			reusable: false,
			lock: false,
			// Its toolbar offers only actions on the parent itself, such
			// as copying it, which must stay out of the clipboard.
			__experimentalToolbar: false,
		},
		attributes: {
			lock: {
				type: 'object',
				default: { move: true, remove: true },
			},
		},
		edit: Edit,
		save: () => <InnerBlocks.Content />,
	} );
}
