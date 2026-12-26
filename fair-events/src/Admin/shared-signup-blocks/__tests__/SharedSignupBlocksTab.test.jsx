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

// Clipboard events need a real editor store; see SharedBlocksClipboard.test.
// Here a button stands in for a refused paste.
jest.mock(
	'../SharedBlocksClipboard.js',
	() =>
		function MockClipboard( { children, onPasteResult } ) {
			return (
				<div>
					<button
						type="button"
						onClick={ () => onPasteResult( 'Not supported.' ) }
					>
						Simulate refused paste
					</button>
					{ children }
				</div>
			);
		}
);

// Real markup is covered in markup.test.js. Here "BROKEN" stands for markup
// that can't be read, on line 2.
jest.mock( '../markup.js', () => ( {
	parseMarkup: ( markup ) =>
		markup.includes( 'BROKEN' )
			? { blocks: [], error: { message: 'Broken block.', line: 2 } }
			: {
					blocks: require( '@wordpress/blocks' ).parse( markup ),
					error: null,
				},
	knownQuestions: () => new Set(),
	findKeyProblems: ( markup ) =>
		markup.includes( 'TWICE' )
			? [ { message: 'Key used twice.', line: 3 } ]
			: [],
	findMissingKey: () => null,
} ) );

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
	BlockEditorKeyboardShortcuts: { Register: () => null },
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

describe( 'code editing and pasting (#2874)', () => {
	const LANGUAGES = [
		{ slug: 'en', name: 'English', content: 'Hello' },
		{ slug: 'es', name: 'Español', content: null },
	];
	const load = () =>
		renderLoaded( {
			content: 'Site',
			questions_available: true,
			languages: LANGUAGES,
		} );
	const click = ( name ) =>
		fireEvent.click( screen.getByRole( 'button', { name } ) );
	const choose = ( slug ) =>
		fireEvent.change(
			screen.getByRole( 'combobox', { name: 'Edit shared blocks for' } ),
			{ target: { value: slug } }
		);
	const code = () => screen.getByRole( 'textbox', { name: 'Block markup' } );
	const type = ( value ) => fireEvent.change( code(), { target: { value } } );

	test( 'unsaved changes survive switching views both ways', async () => {
		await load();
		click( 'Simulate edit' );
		click( 'Code' );
		expect( code() ).toHaveValue( 'Site|Added' );
		expect(
			screen.getByRole( 'button', { name: 'Code' } )
		).toHaveAttribute( 'aria-pressed', 'true' );

		type( 'Site|Typed' );
		click( 'Visual' );
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent(
			'Site|Typed'
		);
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
	} );

	test( 'only looking at the code changes nothing', async () => {
		await load();
		click( 'Code' );
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
		click( 'Visual' );
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
	} );

	test( 'invalid code is neither shown visually nor saved, and can be discarded', async () => {
		await load();
		click( 'Simulate edit' );
		click( 'Code' );
		type( 'BROKEN' );

		click( 'Visual' );
		expect(
			screen.getByText( 'Line 2: Broken block.', NOTICE )
		).toBeVisible();
		expect( code() ).toHaveValue( 'BROKEN' );
		expect( code() ).toHaveAttribute( 'aria-invalid', 'true' );

		fireEvent.click( saveButton() );
		expect( saveSharedSignupBlocks ).not.toHaveBeenCalled();

		click( /restore the last valid blocks/ );
		expect( code() ).toHaveValue( 'Site|Added' );
		expect(
			screen.queryByText( 'Line 2: Broken block.', NOTICE )
		).not.toBeInTheDocument();
	} );

	test( 'a key problem stops saving code but not showing the blocks', async () => {
		await load();
		click( 'Code' );
		type( 'TWICE' );
		fireEvent.click( saveButton() );
		expect(
			screen.getByText( 'Line 3: Key used twice.', NOTICE )
		).toBeVisible();
		expect( saveSharedSignupBlocks ).not.toHaveBeenCalled();

		click( 'Visual' );
		expect( screen.getByText( 'Key used twice.', NOTICE ) ).toBeVisible();
	} );

	test( 'saving code keeps the view, and a failure keeps the code', async () => {
		await load();
		click( 'Code' );
		type( 'New' );
		saveSharedSignupBlocks.mockRejectedValueOnce( { message: 'No.' } );
		await act( async () => {
			fireEvent.click( saveButton() );
		} );
		expect( screen.getByText( 'No.', NOTICE ) ).toBeVisible();
		expect( code() ).toHaveValue( 'New' );

		saveSharedSignupBlocks.mockResolvedValue( {
			content: 'Normalized',
			questions_available: true,
		} );
		await act( async () => {
			fireEvent.click( saveButton() );
		} );
		expect( saveSharedSignupBlocks ).toHaveBeenLastCalledWith( 'New' );
		expect( code() ).toHaveValue( 'Normalized' );
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
	} );

	test( 'edits made while saving are not overwritten', async () => {
		await load();
		click( 'Code' );
		type( 'First' );
		let finish;
		saveSharedSignupBlocks.mockReturnValue(
			new Promise( ( resolve ) => {
				finish = resolve;
			} )
		);
		fireEvent.click( saveButton() );
		type( 'Second' );
		await act( async () => {
			finish( { content: 'First', questions_available: true } );
		} );
		expect( code() ).toHaveValue( 'Second' );
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();
	} );

	test( 'each selection keeps its own view and code, also while it uses the site-wide blocks', async () => {
		await load();
		choose( 'en' );
		click( 'Code' );
		type( 'BROKEN' );
		click( 'Visual' );

		choose( '' );
		expect( screen.getByTestId( 'blocks' ) ).toHaveTextContent( 'Site' );
		expect(
			screen.getByRole( 'option', { name: 'English (unsaved changes)' } )
		).toBeInTheDocument();

		choose( 'en' );
		expect( code() ).toHaveValue( 'BROKEN' );
		expect(
			screen.getByText( 'Line 2: Broken block.', NOTICE )
		).toBeVisible();

		click( 'Use site-wide shared blocks' );
		expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
		click( 'Keep this language’s own blocks' );
		expect( code() ).toHaveValue( 'BROKEN' );
	} );

	test( 'an inherited language offers the code only once customized', async () => {
		await load();
		choose( 'es' );
		expect(
			screen.queryByRole( 'button', { name: 'Code' } )
		).not.toBeInTheDocument();
		click( 'Customize for this language' );
		click( 'Code' );
		expect( code() ).toHaveValue( 'Site' );

		type( ' ' );
		expect(
			screen.getByText(
				'No shared blocks for this language',
				NOTICE_HEADING
			)
		).toBeVisible();
	} );

	test( 'a refused paste says why until the next edit', async () => {
		await load();
		click( 'Simulate refused paste' );
		expect(
			screen.getByText( 'Nothing was pasted. Not supported.', NOTICE )
		).toBeVisible();
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();

		click( 'Simulate edit' );
		expect(
			screen.queryByText( 'Nothing was pasted. Not supported.', NOTICE )
		).not.toBeInTheDocument();
	} );
} );
