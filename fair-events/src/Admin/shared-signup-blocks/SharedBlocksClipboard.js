/**
 * Clipboard handling of the shared signup blocks editor (#2874).
 *
 * WordPress' own handler (WritingFlow) copies, cuts and pastes blocks. This
 * wrapper runs before it to cover what it doesn't: it refuses a paste
 * holding anything unsupported as a whole, where WordPress would flatten it
 * to text; it pastes into the settings parent and next to blocks that can't
 * be split; and it keeps that parent out of the clipboard.
 *
 * @package FairEvents
 */

/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { useEffect, useLayoutEffect, useRef } from '@wordpress/element';
import { useRegistry, useSelect } from '@wordpress/data';
import { hasBlockSupport, pasteHandler, serialize } from '@wordpress/blocks';
import { store as blockEditorStore } from '@wordpress/block-editor';

/**
 * Internal dependencies
 */
import { hasBlockMarkup, parseMarkup } from './markup.js';

/**
 * HTML on the clipboard without what browsers and Windows put around it.
 *
 * @param {string} html Clipboard HTML.
 * @return {string} The copied fragment.
 */
function cleanHtml( html ) {
	const [ , fragment = html ] = html.split( '<!--StartFragment-->' );
	return fragment
		.split( '<!--EndFragment-->' )[ 0 ]
		.replace( /<meta[^>]+>|<\/?(?:html|body)[^>]*>/gi, '' );
}

/**
 * Whether an event belongs to a text field, which keeps its own clipboard.
 *
 * @param {EventTarget} target Event target.
 * @return {boolean} True inside a field.
 */
function isTextField( target ) {
	return !! target?.closest?.( 'input, textarea, select' );
}

/**
 * Put the blocks inside the settings parent on the clipboard.
 *
 * @param {ClipboardEvent} event  Copy or cut event.
 * @param {Array}          blocks Blocks.
 */
function writeBlocks( event, blocks ) {
	const markup = serialize( blocks );
	const text = new window.DOMParser().parseFromString( markup, 'text/html' )
		.body.textContent;
	event.clipboardData.setData( 'text/html', markup );
	event.clipboardData.setData(
		'text/plain',
		text.trim().replace( /\n{3,}/g, '\n\n' )
	);
}

/**
 * Handle a copy or cut while the settings parent is selected.
 *
 * @param {ClipboardEvent} event    Copy or cut event.
 * @param {Object}         registry Data registry of the editor.
 * @return {boolean} Whether it was handled here.
 */
function copyParentContent( event, registry ) {
	const { getBlocks, getSelectedBlockClientIds } =
		registry.select( blockEditorStore );
	const [ root ] = getBlocks();
	if ( ! root || ! getSelectedBlockClientIds().includes( root.clientId ) ) {
		return false;
	}
	const inner = getBlocks( root.clientId );
	if ( inner.length > 0 ) {
		writeBlocks( event, inner );
		if ( event.type === 'cut' ) {
			registry
				.dispatch( blockEditorStore )
				.removeBlocks( inner.map( ( { clientId } ) => clientId ) );
		}
	}
	return true;
}

/**
 * Insert blocks next to the selection, in the closest block that takes all
 * of them.
 *
 * @param {Array}  blocks   Blocks.
 * @param {string} clientId Selected block.
 * @param {Object} registry Data registry of the editor.
 * @return {boolean} False when no place takes them.
 */
function insertAfter( blocks, clientId, registry ) {
	const { canInsertBlockType, getBlockIndex, getBlockRootClientId } =
		registry.select( blockEditorStore );
	let sibling = clientId;
	let parent = getBlockRootClientId( sibling );
	while ( parent ) {
		const target = parent;
		if (
			blocks.every( ( { name } ) => canInsertBlockType( name, target ) )
		) {
			registry
				.dispatch( blockEditorStore )
				.insertBlocks( blocks, getBlockIndex( sibling ) + 1, target );
			return true;
		}
		sibling = parent;
		parent = getBlockRootClientId( sibling );
	}
	return false;
}

/**
 * Whether WordPress pastes these blocks here without dropping any: over
 * selected blocks, or at the caret of a block that can be split.
 *
 * @param {Array}  blocks   Blocks.
 * @param {string} clientId First selected block.
 * @param {Object} registry Data registry of the editor.
 * @return {boolean} True when WordPress' handler can take over.
 */
function canPasteNatively( blocks, clientId, registry ) {
	const {
		__unstableIsFullySelected: isFullySelected,
		canInsertBlockType,
		getBlockName,
		getBlockRootClientId,
		hasMultiSelection,
	} = registry.select( blockEditorStore );
	const parent = getBlockRootClientId( clientId );
	const fits =
		blocks.every( ( { name } ) => canInsertBlockType( name, parent ) ) ||
		// WordPress adds a pasted list's items to the list around the caret.
		( getBlockName( parent ) === 'core/list' &&
			blocks.every( ( { name } ) => name === 'core/list' ) );
	return (
		fits &&
		( hasMultiSelection() ||
			isFullySelected() ||
			hasBlockSupport( getBlockName( clientId ), 'splitting', false ) )
	);
}

/**
 * Handle a paste, unless it is ordinary text or WordPress does it well.
 *
 * @param {ClipboardEvent} event    Paste event.
 * @param {Object}         registry Data registry of the editor.
 * @param {Set<string>}    known    Questions kept while Fair Form is inactive.
 * @return {{handled: boolean, error: string|null}} Whether it was handled here, and why nothing was pasted.
 */
function paste( event, registry, known ) {
	const { getBlockName, getBlockRootClientId, getBlocks } =
		registry.select( blockEditorStore );
	const selected = registry
		.select( blockEditorStore )
		.getSelectedBlockClientIds();
	const [ root ] = getBlocks();
	const intoParent =
		selected.length === 0 || selected.includes( root?.clientId );

	const html = cleanHtml( event.clipboardData.getData( 'text/html' ) );
	const plainText = event.clipboardData.getData( 'text/plain' );
	let markup = [ html, plainText ].find( hasBlockMarkup );
	const isNativeSource = markup === html || ! html;
	if ( ! markup ) {
		if ( ! intoParent || ! ( html || plainText ) ) {
			return { handled: false, error: null };
		}
		// Ordinary content on the parent: let WordPress make blocks of it.
		markup = serialize(
			pasteHandler( { HTML: html, plainText, mode: 'BLOCKS' } )
		);
	}

	const parentName = intoParent
		? null
		: getBlockName( getBlockRootClientId( selected[ 0 ] ) );
	const { blocks, error } = parseMarkup( markup, { known, parentName } );
	if ( error ) {
		return { handled: true, error: error.message };
	}
	if ( blocks.length === 0 ) {
		return { handled: true, error: null };
	}
	if ( intoParent ) {
		registry
			.dispatch( blockEditorStore )
			.insertBlocks( blocks, undefined, root.clientId );
		return { handled: true, error: null };
	}
	if (
		isNativeSource &&
		canPasteNatively( blocks, selected[ 0 ], registry )
	) {
		return { handled: false, error: null };
	}
	return {
		handled: true,
		error: insertAfter( blocks, selected[ selected.length - 1 ], registry )
			? null
			: __(
					'These blocks can’t be placed here. Select another block and paste again.',
					'fair-events'
				),
	};
}

/**
 * Keep several whole blocks selected.
 *
 * WordPress makes the canvas a text field without a text selection then.
 * Outside of the post editor's iframe the browser puts a caret back in the
 * first block, which WordPress takes for a new selection of that block
 * alone. So the canvas stops being a text field, keeping the focus, until
 * WordPress needs one again.
 *
 * @param {Object} ref Ref of the element around the canvas.
 * @return {void}
 */
function useKeepMultiSelection( ref ) {
	const wholeBlocks = useSelect( ( select ) => {
		const {
			__unstableIsFullySelected: isFullySelected,
			getSelectedBlockClientIds,
			hasMultiSelection,
		} = select( blockEditorStore );
		return hasMultiSelection() && isFullySelected()
			? getSelectedBlockClientIds().join()
			: '';
	}, [] );

	// A parent's layout effect runs after those of the canvas inside it.
	useLayoutEffect( () => {
		const canvas = ref.current.querySelector(
			'.block-editor-writing-flow'
		);
		if ( ! wholeBlocks || canvas?.contentEditable !== 'true' ) {
			return;
		}
		canvas.contentEditable = 'false';
		canvas.removeAttribute( 'role' );
		canvas.removeAttribute( 'aria-multiline' );
		canvas.ownerDocument.defaultView.getSelection().removeAllRanges();
		canvas.focus( { preventScroll: true } );
	}, [ ref, wholeBlocks ] );
}

/**
 * Wrapper around the editor canvas.
 *
 * @param {Object}                        props
 * @param {JSX.Element}                   props.children          The canvas.
 * @param {function(): Set<string>}       props.getKnownQuestions Questions that may be pasted while Fair Form is inactive.
 * @param {function((string|null)): void} props.onPasteResult     Receives why nothing was pasted, or null.
 * @return {JSX.Element} The wrapped canvas.
 */
export default function SharedBlocksClipboard( {
	children,
	getKnownQuestions,
	onPasteResult,
} ) {
	const registry = useRegistry();
	const ref = useRef();
	const callbacks = useRef();
	callbacks.current = { getKnownQuestions, onPasteResult };
	useKeepMultiSelection( ref );

	useEffect( () => {
		const node = ref.current;
		const handle = ( event ) => {
			const { hasMultiSelection } = registry.select( blockEditorStore );
			if (
				! event.clipboardData ||
				( isTextField( event.target ) && ! hasMultiSelection() )
			) {
				return;
			}
			let handled;
			if ( event.type === 'paste' ) {
				const result = paste(
					event,
					registry,
					callbacks.current.getKnownQuestions()
				);
				handled = result.handled;
				callbacks.current.onPasteResult( result.error );
			} else {
				handled = copyParentContent( event, registry );
			}
			if ( handled ) {
				event.preventDefault();
				event.stopPropagation();
			}
		};

		// Capturing, to run before the handlers of WordPress' text fields.
		const types = [ 'copy', 'cut', 'paste' ];
		types.forEach( ( type ) =>
			node.addEventListener( type, handle, true )
		);
		return () =>
			types.forEach( ( type ) =>
				node.removeEventListener( type, handle, true )
			);
	}, [ registry ] );

	return <div ref={ ref }>{ children }</div>;
}
