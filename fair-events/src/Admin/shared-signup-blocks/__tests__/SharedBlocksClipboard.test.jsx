/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { pasteHandler } from '@wordpress/blocks';
import SharedBlocksClipboard from '../SharedBlocksClipboard.js';
import { parseMarkup } from '../markup.js';

// A stand-in editor store: the settings parent "root" holding a paragraph
// "p", a list "l" with an item "li", and a question "q". The keyboard flow
// with the real one is covered in e2e/user-flows/shared-signup-blocks.spec.js.
const mockState = {};
const mockNames = {
	root: 'parent',
	p: 'core/paragraph',
	l: 'core/list',
	li: 'core/list-item',
	q: 'question',
};
const mockParents = { p: 'root', l: 'root', li: 'l', q: 'root' };
const mockChildren = [ 'p', 'l', 'q' ].map( ( clientId ) => ( {
	clientId,
	name: mockNames[ clientId ],
} ) );
const mockActions = { insertBlocks: jest.fn(), removeBlocks: jest.fn() };
const mockSelectors = {
	__unstableIsFullySelected: () => mockState.isFull,
	canInsertBlockType: ( name, parent ) =>
		parent === 'l' ? name === 'core/list-item' : parent === 'root',
	getBlockIndex: ( id ) =>
		mockChildren.findIndex( ( { clientId } ) => clientId === id ),
	getBlockName: ( id ) => mockNames[ id ],
	getBlockRootClientId: ( id ) => mockParents[ id ] || '',
	getBlocks: ( id ) => ( id ? mockChildren : [ { clientId: 'root' } ] ),
	getSelectedBlockClientIds: () => mockState.selected,
	hasMultiSelection: () => mockState.selected.length > 1,
};

jest.mock( '@wordpress/data', () => {
	const registry = {
		select: () => mockSelectors,
		dispatch: () => mockActions,
	};
	return {
		useRegistry: () => registry,
		useSelect: ( read ) => read( registry.select ),
	};
} );
jest.mock( '@wordpress/block-editor', () => ( { store: 'editor' } ) );
jest.mock( '@wordpress/blocks', () => ( {
	hasBlockSupport: ( name ) => name === 'core/paragraph',
	pasteHandler: jest.fn(),
	serialize: ( blocks ) =>
		blocks.map( ( { name } ) => `<!-- wp:${ name } /-->` ).join( '' ),
} ) );
jest.mock( '../markup.js', () => ( {
	hasBlockMarkup: ( text ) => text.includes( '<!-- wp:' ),
	parseMarkup: jest.fn(),
} ) );

const MARKUP = '<!-- wp:question /-->';
const onPasteResult = jest.fn();
const known = new Set( [ 'known' ] );

function clipboard( data = {} ) {
	return {
		getData: ( type ) => data[ type ] || '',
		setData: jest.fn(),
	};
}

// fireEvent returns false when the browser's default was prevented.
const fire = ( type, clipboardData, target = screen.getByText( 'Canvas' ) ) =>
	! fireEvent[ type ]( target, { clipboardData } );

const editor = () => (
	<SharedBlocksClipboard
		getKnownQuestions={ () => known }
		onPasteResult={ onPasteResult }
	>
		<div
			className="block-editor-writing-flow"
			data-testid="canvas"
			role="textbox"
			aria-label="Editor canvas"
			tabIndex={ 0 }
		>
			<p>Canvas</p>
			<textarea aria-label="Field" />
		</div>
	</SharedBlocksClipboard>
);
let view;

beforeEach( () => {
	jest.clearAllMocks();
	Object.assign( mockState, { selected: [ 'q' ], isFull: false } );
	parseMarkup.mockReturnValue( {
		blocks: [ { name: 'question' } ],
		error: null,
	} );
	view = render( editor() );
} );

test( 'refuses a whole paste with its reason', () => {
	parseMarkup.mockReturnValue( {
		blocks: [],
		error: { message: 'No images.', line: 1 },
	} );
	expect( fire( 'paste', clipboard( { 'text/html': MARKUP } ) ) ).toBe(
		true
	);
	expect( onPasteResult ).toHaveBeenCalledWith( 'No images.' );
	expect( mockActions.insertBlocks ).not.toHaveBeenCalled();
	expect( parseMarkup ).toHaveBeenCalledWith( MARKUP, {
		known,
		parentName: 'parent',
	} );
} );

test( 'reads the copied fragment from what browsers wrap around it', () => {
	fire(
		'paste',
		clipboard( {
			'text/html': `<html><body><!--StartFragment--><meta charset="utf-8">${ MARKUP }<!--EndFragment--></body></html>`,
		} )
	);
	expect( parseMarkup.mock.calls[ 0 ][ 0 ] ).toBe( MARKUP );
} );

test( 'uses markup copied as plain text', () => {
	fire(
		'paste',
		clipboard( {
			'text/html': '<pre>code</pre>',
			'text/plain': MARKUP,
		} )
	);
	expect( parseMarkup.mock.calls[ 0 ][ 0 ] ).toBe( MARKUP );
} );

test.each( [
	[ 'at the end when nothing is selected', [], undefined ],
	[ 'at the end when the parent is selected', [ 'root' ], undefined ],
	[ 'after a block that can’t be split', [ 'q' ], 3 ],
	[ 'after the list around the caret', [ 'li' ], 2 ],
] )( 'inserts %s', ( _, selected, index ) => {
	mockState.selected = selected;
	expect( fire( 'paste', clipboard( { 'text/html': MARKUP } ) ) ).toBe(
		true
	);
	expect( mockActions.insertBlocks ).toHaveBeenCalledWith(
		[ { name: 'question' } ],
		index,
		'root'
	);
	expect( onPasteResult ).toHaveBeenCalledWith( null );
} );

test( 'leaves pastes to WordPress where it keeps every block', () => {
	const data = clipboard( { 'text/html': MARKUP } );
	// Over whole blocks, and at the caret of a paragraph.
	mockState.isFull = true;
	expect( fire( 'paste', data ) ).toBe( false );
	Object.assign( mockState, { selected: [ 'p' ], isFull: false } );
	expect( fire( 'paste', data ) ).toBe( false );
	expect( mockActions.insertBlocks ).not.toHaveBeenCalled();
} );

test( 'keeps ordinary text for fields and WordPress', () => {
	expect(
		fire(
			'paste',
			clipboard( { 'text/html': MARKUP } ),
			screen.getByLabelText( 'Field' )
		)
	).toBe( false );
	expect( fire( 'paste', clipboard( { 'text/plain': 'Hi' } ) ) ).toBe(
		false
	);
	expect( parseMarkup ).not.toHaveBeenCalled();
} );

test( 'turns ordinary text pasted on the parent into blocks', () => {
	mockState.selected = [ 'root' ];
	pasteHandler.mockReturnValue( [ { name: 'core/paragraph' } ] );
	fire( 'paste', clipboard( { 'text/plain': 'Hi' } ) );
	expect( parseMarkup.mock.calls[ 0 ][ 0 ] ).toBe(
		'<!-- wp:core/paragraph /-->'
	);
	expect( mockActions.insertBlocks ).toHaveBeenCalled();
} );

test( 'copies and cuts what is inside the parent, never the parent', () => {
	const data = clipboard();
	expect( fire( 'copy', data ) ).toBe( false );

	mockState.selected = [ 'root' ];
	expect( fire( 'copy', data ) ).toBe( true );
	expect( data.setData ).toHaveBeenCalledWith(
		'text/html',
		'<!-- wp:core/paragraph /--><!-- wp:core/list /--><!-- wp:question /-->'
	);
	expect( mockActions.removeBlocks ).not.toHaveBeenCalled();

	fire( 'cut', data );
	expect( mockActions.removeBlocks ).toHaveBeenCalledWith( [
		'p',
		'l',
		'q',
	] );
} );

test( 'takes the caret away while whole blocks are selected', () => {
	const canvas = screen.getByTestId( 'canvas' );
	// jsdom has no contentEditable property of its own.
	canvas.contentEditable = 'true';
	const update = ( state ) => {
		Object.assign( mockState, state );
		view.rerender( editor() );
	};

	update( { selected: [ 'p', 'q' ], isFull: false } );
	expect( canvas.contentEditable ).toBe( 'true' );

	update( { isFull: true } );
	expect( canvas.contentEditable ).toBe( 'false' );
	expect( canvas ).not.toHaveAttribute( 'role' );
	expect( canvas ).toHaveFocus();
} );
