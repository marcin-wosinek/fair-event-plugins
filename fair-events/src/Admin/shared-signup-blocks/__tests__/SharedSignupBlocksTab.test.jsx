/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SharedSignupBlocksTab from '../SharedSignupBlocksTab.js';
import { loadSharedSignupBlocks, saveSharedSignupBlocks } from '../api.js';

jest.mock( '../api.js' );

// A tiny stand-in for the block parser: one block per "|"-separated part.
jest.mock( '@wordpress/blocks', () => ( {
	parse: ( content ) =>
		content
			? content.split( '|' ).map( ( text ) => ( {
					name: 'core/paragraph',
					text,
				} ) )
			: [],
	serialize: ( blocks ) => blocks.map( ( block ) => block.text ).join( '|' ),
	createBlock: ( name, attributes, innerBlocks ) => ( {
		name,
		attributes,
		innerBlocks,
	} ),
	getBlockType: () => null,
	registerBlockType: jest.fn(),
} ) );

// The editor itself is Gutenberg's; the tab owns loading, dirty state and
// saving. The provider stand-in lets a test make an edit.
jest.mock( '@wordpress/block-editor', () => ( {
	BlockEditorProvider: ( { value, onChange, children } ) => (
		<div>
			<button
				type="button"
				onClick={ () =>
					onChange( [
						{
							...value[ 0 ],
							innerBlocks: [
								...value[ 0 ].innerBlocks,
								{ name: 'core/paragraph', text: 'Added' },
							],
						},
					] )
				}
			>
				Simulate edit
			</button>
			<output data-testid="blocks">
				{ value[ 0 ].innerBlocks
					.map( ( block ) => block.text )
					.join( '|' ) }
			</output>
			{ children }
		</div>
	),
	BlockInspector: () => null,
	BlockList: () => null,
	BlockTools: ( { children } ) => children,
	ObserveTyping: ( { children } ) => children,
	WritingFlow: ( { children } ) => children,
	InnerBlocks: { Content: () => null, ButtonBlockAppender: () => null },
	useBlockProps: ( props ) => props,
	useInnerBlocksProps: ( props ) => props,
} ) );

// Notices also speak through an a11y live region; match the visible one.
const NOTICE = { selector: '.components-notice__content' };

const saveButton = () =>
	screen.getByRole( 'button', { name: 'Save shared signup blocks' } );

async function renderLoaded( response ) {
	loadSharedSignupBlocks.mockResolvedValue( response );
	render( <SharedSignupBlocksTab /> );
	await screen.findByText( 'No unsaved changes.' );
}

afterEach( () => {
	jest.clearAllMocks();
} );

test( 'loads the saved blocks with nothing to save', async () => {
	await renderLoaded( { content: 'Intro', questions_available: true } );

	expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent( 'Intro' );
	// Focusable while disabled, so it can still explain itself.
	expect( saveButton() ).toHaveAttribute( 'aria-disabled', 'true' );
	expect(
		screen.queryByText( /Fair Form is inactive/, NOTICE )
	).not.toBeInTheDocument();
} );

test( 'saves an edit and returns to the saved state', async () => {
	await renderLoaded( { content: 'Intro', questions_available: true } );
	saveSharedSignupBlocks.mockResolvedValue( {
		content: 'Intro|Added',
		questions_available: true,
	} );

	fireEvent.click( screen.getByRole( 'button', { name: 'Simulate edit' } ) );
	expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();

	await act( async () => {
		fireEvent.click( saveButton() );
	} );

	expect( saveSharedSignupBlocks ).toHaveBeenCalledTimes( 1 );
	expect( saveSharedSignupBlocks ).toHaveBeenCalledWith( 'Intro|Added' );
	expect(
		await screen.findByText( 'Shared signup blocks saved.', NOTICE )
	).toBeVisible();
	expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
} );

test( 'keeps the edits and shows the server message when saving fails', async () => {
	await renderLoaded( { content: 'Intro', questions_available: true } );
	saveSharedSignupBlocks.mockRejectedValue( {
		message: 'Two shared questions use the key "phone".',
	} );

	fireEvent.click( screen.getByRole( 'button', { name: 'Simulate edit' } ) );
	await act( async () => {
		fireEvent.click( saveButton() );
	} );

	expect(
		await screen.findByText(
			'Two shared questions use the key "phone".',
			NOTICE
		)
	).toBeVisible();
	expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent( 'Intro|Added' );
	expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
	expect( saveButton() ).not.toHaveAttribute( 'aria-disabled', 'true' );
} );

test( 'saves an empty editor as an empty string', async () => {
	await renderLoaded( { content: '', questions_available: true } );
	saveSharedSignupBlocks.mockResolvedValue( {
		content: 'Added',
		questions_available: true,
	} );

	fireEvent.click( screen.getByRole( 'button', { name: 'Simulate edit' } ) );
	await act( async () => {
		fireEvent.click( saveButton() );
	} );
	expect( saveSharedSignupBlocks ).toHaveBeenCalledWith( 'Added' );
} );

test( 'explains that questions need Fair Form when it is inactive', async () => {
	await renderLoaded( { content: 'Intro', questions_available: false } );

	expect( screen.getByText( /Fair Form is inactive/, NOTICE ) ).toBeVisible();
	expect(
		screen.getByRole( 'link', { name: 'Manage plugins' } )
	).toHaveAttribute( 'href', 'plugins.php' );
} );

test( 'guards unsaved edits against leaving the page', async () => {
	await renderLoaded( { content: 'Intro', questions_available: true } );

	const before = new Event( 'beforeunload', { cancelable: true } );
	window.dispatchEvent( before );
	expect( before.defaultPrevented ).toBe( false );

	fireEvent.click( screen.getByRole( 'button', { name: 'Simulate edit' } ) );
	const after = new Event( 'beforeunload', { cancelable: true } );
	window.dispatchEvent( after );
	expect( after.defaultPrevented ).toBe( true );
} );

test( 'shows a load error instead of an empty editor', async () => {
	loadSharedSignupBlocks.mockRejectedValue( { message: 'Forbidden.' } );
	render( <SharedSignupBlocksTab /> );

	expect( await screen.findByText( 'Forbidden.', NOTICE ) ).toBeVisible();
	expect(
		screen.queryByRole( 'button', { name: 'Save shared signup blocks' } )
	).not.toBeInTheDocument();
} );
