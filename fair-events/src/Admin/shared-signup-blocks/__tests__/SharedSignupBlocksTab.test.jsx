/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SharedSignupBlocksTab from '../SharedSignupBlocksTab.js';
import {
	clearLanguageSharedSignupBlocks,
	loadSharedSignupBlocks,
	saveLanguageSharedSignupBlocks,
	saveSharedSignupBlocks,
} from '../api.js';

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
			<button
				type="button"
				onClick={ () =>
					onChange( [ { ...value[ 0 ], innerBlocks: [] } ] )
				}
			>
				Simulate clear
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
// A notice's heading, above its explanation.
const NOTICE_HEADING = { selector: '.components-notice__content strong' };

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

describe( 'Polylang language variants (#2635)', () => {
	const LANGUAGES = [
		{ slug: 'en', name: 'English', content: 'Hello' },
		{ slug: 'es', name: 'Español', content: null },
		{ slug: 'de', name: 'Deutsch', content: '' },
	];

	const select = () =>
		screen.getByRole( 'combobox', { name: 'Edit shared blocks for' } );

	const choose = ( slug ) =>
		fireEvent.change( select(), { target: { value: slug } } );

	const load = () =>
		renderLoaded( {
			content: 'Site',
			questions_available: true,
			languages: LANGUAGES,
		} );

	test( 'offers no language choice without Polylang languages', async () => {
		await renderLoaded( { content: 'Site', questions_available: true } );
		expect(
			screen.queryByRole( 'combobox', {
				name: 'Edit shared blocks for',
			} )
		).not.toBeInTheDocument();
	} );

	test( 'keeps each draft when switching and saves only the selected language', async () => {
		await load();
		saveLanguageSharedSignupBlocks.mockResolvedValue( {
			slug: 'en',
			name: 'English',
			content: 'Hello|Added',
			questions_available: true,
		} );

		// An unsaved site-wide edit…
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Simulate edit' } )
		);
		expect(
			screen.getByRole( 'option', {
				name: 'Site-wide default (unsaved changes)',
			} )
		).toBeInTheDocument();

		// …survives editing English.
		choose( 'en' );
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent( 'Hello' );
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Simulate edit' } )
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Save shared signup blocks for English',
				} )
			);
		} );

		expect( saveLanguageSharedSignupBlocks ).toHaveBeenCalledWith(
			'en',
			'Hello|Added'
		);
		expect( saveSharedSignupBlocks ).not.toHaveBeenCalled();
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();

		choose( '' );
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent(
			'Site|Added'
		);
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
	} );

	test( 'a language without its own blocks uses the site-wide ones until customized', async () => {
		await load();
		saveLanguageSharedSignupBlocks.mockResolvedValue( {
			slug: 'es',
			name: 'Español',
			content: 'Site',
			questions_available: true,
		} );

		choose( 'es' );
		expect(
			screen.getByText( 'Using site-wide shared blocks', NOTICE_HEADING )
		).toBeVisible();
		expect( screen.queryByTestId( 'blocks' ) ).not.toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Customize for this language',
			} )
		);
		// Starts from a copy of the site-wide blocks.
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent( 'Site' );
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Save shared signup blocks for Español',
				} )
			);
		} );
		expect( saveLanguageSharedSignupBlocks ).toHaveBeenCalledWith(
			'es',
			'Site'
		);
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
	} );

	test( 'choosing the site-wide blocks clears the variant only on save', async () => {
		await load();
		clearLanguageSharedSignupBlocks.mockResolvedValue( {
			slug: 'en',
			name: 'English',
			content: null,
			questions_available: true,
		} );

		choose( 'en' );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Use site-wide shared blocks',
			} )
		);
		expect( clearLanguageSharedSignupBlocks ).not.toHaveBeenCalled();
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
		expect(
			screen.getByRole( 'button', {
				name: 'Keep this language’s own blocks',
			} )
		).toBeVisible();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Save shared signup blocks for English',
				} )
			);
		} );
		expect( clearLanguageSharedSignupBlocks ).toHaveBeenCalledWith( 'en' );
		expect(
			screen.getByText( 'Using site-wide shared blocks', NOTICE_HEADING )
		).toBeVisible();
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
		expect(
			screen.getByRole( 'button', {
				name: 'Customize for this language',
			} )
		).toBeVisible();
	} );

	test( 'an empty variant says it has no shared blocks, and removing every block saves one', async () => {
		await load();
		choose( 'de' );
		expect(
			screen.getByText(
				'No shared blocks for this language',
				NOTICE_HEADING
			)
		).toBeVisible();

		saveLanguageSharedSignupBlocks.mockResolvedValue( {
			slug: 'en',
			name: 'English',
			content: '',
			questions_available: true,
		} );
		choose( 'en' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Simulate clear' } )
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Save shared signup blocks for English',
				} )
			);
		} );
		expect( saveLanguageSharedSignupBlocks ).toHaveBeenCalledWith(
			'en',
			''
		);
		expect(
			screen.getByText(
				'No shared blocks for this language',
				NOTICE_HEADING
			)
		).toBeVisible();
	} );

	test( 'a failed language save keeps the draft', async () => {
		await load();
		saveLanguageSharedSignupBlocks.mockRejectedValue( {
			message: 'The "core/image" block can\'t be used.',
		} );

		choose( 'en' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Simulate edit' } )
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', {
					name: 'Save shared signup blocks for English',
				} )
			);
		} );

		expect(
			await screen.findByText(
				'The "core/image" block can\'t be used.',
				NOTICE
			)
		).toBeVisible();
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent(
			'Hello|Added'
		);
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
	} );

	test( 'guards an unsaved language draft while another selection is shown', async () => {
		await load();
		choose( 'en' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Simulate edit' } )
		);
		choose( '' );

		const event = new Event( 'beforeunload', { cancelable: true } );
		window.dispatchEvent( event );
		expect( event.defaultPrevented ).toBe( true );
		expect(
			screen.getByRole( 'option', { name: 'English (unsaved changes)' } )
		).toBeInTheDocument();
	} );
} );
