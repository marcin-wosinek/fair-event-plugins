/**
 * @jest-environment jsdom
 *
 * Tests for the public marketing asset pages (#2430): the index, an
 * occurrence's assets with exact text, member and label filters and
 * clearing them, text copying and its fallback, image downloads, and the
 * loading, empty, filtered-empty and error states. HTML text (#2521):
 * rendered formatting, one rich clipboard item with an HTML and a plain
 * representation, and the manual-copy guidance when writing fails.
 * Filters shared by URL (#2603): restoring, checking and updating them.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	waitFor,
	act,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import App from '../App.js';

jest.mock( '@wordpress/api-fetch' );

const ANA = { key: '0123456789abcdef', name: 'Ana', surname: 'Ruiz' };
const ANA_TWIN = { key: 'fedcba9876543210', name: 'Ana', surname: 'Ruiz' };
const EXACT_TEXT =
	'  Ven al taller 🎉\n\tPlazas: 20  \n\n<b>not bold</b> &amp;\n';

const asset = ( overrides = {} ) => ( {
	id: 1,
	label: 'Instagram post',
	text: EXACT_TEXT,
	image: null,
	image_unavailable: false,
	members: [],
	...overrides,
} );

const occurrence = ( items, overrides = {} ) => ( {
	event_date_id: 7,
	title: null,
	url: 'http://localhost/?fair_marketing_assets=7',
	index_url: 'http://localhost/?fair_marketing_assets=all',
	filters: {
		members: [ ANA, ANA_TWIN ],
		labels: [ 'Instagram post', 'WhatsApp status' ],
	},
	items,
	total: items.length,
	page: 1,
	per_page: 50,
	total_pages: 1,
	...overrides,
} );

function setClipboard( writeText ) {
	Object.defineProperty( window.navigator, 'clipboard', {
		value: writeText ? { writeText } : undefined,
		configurable: true,
	} );
}

const HTML_TEXT =
	'<h2>Spring Jam</h2><p>Come <strong>dance</strong> with <a href="https://example.org/">us</a></p><ul><li>Open floor</li></ul>';

/** A clipboard whose `write()` is the given mock, with a recording ClipboardItem. */
function setRichClipboard( write ) {
	Object.defineProperty( window.navigator, 'clipboard', {
		value: { write, writeText: jest.fn() },
		configurable: true,
	} );
	window.ClipboardItem = class {
		constructor( data ) {
			this.data = data;
		}
	};
}

const blobText = ( blob ) =>
	new Promise( ( resolve ) => {
		const reader = new window.FileReader();
		reader.onload = () => resolve( reader.result );
		reader.readAsText( blob );
	} );

afterEach( () => {
	jest.resetAllMocks();
	jest.restoreAllMocks();
	setClipboard( undefined );
	delete window.ClipboardItem;
	window.history.replaceState( null, '', '/' );
} );

const EARLY_BIRD = 'WhatsApp Status · Early Bird';
const PAGE = '/?fair_marketing_assets=7&utm_source=chat';

/**
 * Open the occurrence page at a URL, restoring its filters as index.js does.
 *
 * @param {string} href Page path and query.
 * @return {Object} Render result.
 */
function openAt( href ) {
	window.history.replaceState( null, '', href );
	const params = new URLSearchParams( window.location.search );
	return render(
		<App
			view="occurrence"
			eventDateId={ 7 }
			filters={ {
				label: params.get( 'fair_marketing_label' ) || '',
				member: params.get( 'fair_marketing_member' ) || '',
			} }
		/>
	);
}

const sharedFilters = () => {
	const params = new URLSearchParams( window.location.search );
	return {
		label: params.get( 'fair_marketing_label' ),
		member: params.get( 'fair_marketing_member' ),
	};
};

const withEarlyBird = ( items, overrides = {} ) =>
	occurrence( items, {
		filters: { members: [ ANA, ANA_TWIN ], labels: [ EARLY_BIRD, 'Post' ] },
		...overrides,
	} );

describe( 'public marketing assets', () => {
	it( 'lists every event, named by title or ID, and loads more', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				items: [
					{
						event_date_id: 9,
						title: 'Rock & Roll',
						url: 'http://localhost/?fair_marketing_assets=9',
					},
					{
						event_date_id: 8,
						title: null,
						url: 'http://localhost/?fair_marketing_assets=8',
					},
				],
				total: 3,
				page: 1,
			} )
			.mockResolvedValueOnce( {
				items: [
					{
						event_date_id: 2,
						title: null,
						url: 'http://localhost/?fair_marketing_assets=2',
					},
				],
				total: 3,
				page: 2,
			} );
		render( <App view="index" /> );

		expect( screen.getByText( 'Loading events…' ) ).toBeInTheDocument();
		expect(
			await screen.findByRole( 'link', { name: 'Rock & Roll' } )
		).toHaveAttribute(
			'href',
			'http://localhost/?fair_marketing_assets=9'
		);
		expect(
			screen.getByRole( 'link', { name: 'Event #8' } )
		).toBeInTheDocument();
		expect( screen.getByText( '3 events' ) ).toBeInTheDocument();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Show more' } )
			);
		} );
		expect(
			await screen.findByRole( 'link', { name: 'Event #2' } )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/marketing-assets?per_page=50&page=2',
		} );
		expect(
			screen.queryByRole( 'button', { name: 'Show more' } )
		).toBeNull();
	} );

	it( 'shows text exactly as stored and copies it unchanged', async () => {
		const writeText = jest.fn().mockResolvedValue();
		setClipboard( writeText );
		apiFetch.mockResolvedValue( occurrence( [ asset() ] ) );
		const { container } = render(
			<App view="occurrence" eventDateId={ 7 } />
		);

		await screen.findByRole( 'heading', { name: 'Instagram post' } );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/marketing-assets/7?per_page=50&page=1',
		} );
		const shown = container.querySelector( '.fair-marketing-assets__text' );
		expect( shown.textContent ).toBe( EXACT_TEXT );
		// Markup-like text stays text.
		expect( shown.querySelector( 'b' ) ).toBeNull();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Copy text' } )
			);
		} );
		expect( writeText ).toHaveBeenCalledWith( EXACT_TEXT );
		expect( screen.getByText( 'Text copied.' ) ).toBeInTheDocument();
	} );

	it( 'selects the text when the clipboard cannot be written', async () => {
		setClipboard( jest.fn().mockRejectedValue( new Error( 'Denied' ) ) );
		apiFetch.mockResolvedValue( occurrence( [ asset() ] ) );
		render( <App view="occurrence" eventDateId={ 7 } /> );

		const copy = await screen.findByRole( 'button', { name: 'Copy text' } );
		await act( async () => {
			fireEvent.click( copy );
		} );
		expect(
			await screen.findByText( /Couldn’t copy automatically/ )
		).toBeInTheDocument();
		expect( document.getSelection().toString() ).toBe( EXACT_TEXT );
	} );

	it( 'renders HTML text and copies it as rich HTML with readable text', async () => {
		const write = jest.fn().mockResolvedValue();
		setRichClipboard( write );
		apiFetch.mockResolvedValue(
			occurrence( [ asset( { text: HTML_TEXT, text_format: 'html' } ) ] )
		);
		const { container } = render(
			<App view="occurrence" eventDateId={ 7 } />
		);

		await screen.findByRole( 'heading', { name: 'Instagram post' } );
		const shown = container.querySelector(
			'.fair-marketing-assets__text--html'
		);
		expect( shown.querySelector( 'h2' ).textContent ).toBe( 'Spring Jam' );
		expect( shown.querySelector( 'strong' ) ).not.toBeNull();
		expect( shown.querySelector( 'a' ) ).toHaveAttribute(
			'href',
			'https://example.org/'
		);

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Copy text' } )
			);
		} );
		expect( write ).toHaveBeenCalledTimes( 1 );
		const [ items ] = write.mock.calls[ 0 ];
		expect( items ).toHaveLength( 1 );
		const { data } = items[ 0 ];
		expect( Object.keys( data ).sort() ).toEqual( [
			'text/html',
			'text/plain',
		] );
		expect( data[ 'text/html' ].type ).toBe( 'text/html' );
		expect( await blobText( data[ 'text/html' ] ) ).toBe( HTML_TEXT );
		const plain = await blobText( data[ 'text/plain' ] );
		expect( plain ).toContain( 'Spring Jam' );
		expect( plain ).toContain( 'Open floor' );
		expect( plain ).not.toMatch( /[<>]/ );
		expect( window.navigator.clipboard.writeText ).not.toHaveBeenCalled();
		expect( screen.getByText( 'Text copied.' ) ).toBeInTheDocument();
	} );

	it( 'selects rendered HTML when rich copying is unavailable or denied', async () => {
		// No ClipboardItem: the browser cannot write both formats.
		setClipboard( jest.fn() );
		apiFetch.mockResolvedValue(
			occurrence( [ asset( { text: HTML_TEXT, text_format: 'html' } ) ] )
		);
		const { unmount } = render(
			<App view="occurrence" eventDateId={ 7 } />
		);
		const copyButton = await screen.findByRole( 'button', {
			name: 'Copy text',
		} );
		await act( async () => {
			fireEvent.click( copyButton );
		} );
		expect(
			await screen.findByText(
				'Couldn’t copy automatically. The text is selected: copy it with your device’s copy command.'
			)
		).toBeInTheDocument();
		expect( document.getSelection().toString() ).toContain( 'Open floor' );
		unmount();

		setRichClipboard(
			jest.fn().mockRejectedValue( new Error( 'Denied' ) )
		);
		render( <App view="occurrence" eventDateId={ 7 } /> );
		const retryCopy = await screen.findByRole( 'button', {
			name: 'Copy text',
		} );
		await act( async () => {
			fireEvent.click( retryCopy );
		} );
		expect(
			await screen.findByText( /The text is selected/ )
		).toBeInTheDocument();
	} );

	it( 'asks for a manual selection when the text cannot be selected', async () => {
		setClipboard( jest.fn().mockRejectedValue( new Error( 'Denied' ) ) );
		jest.spyOn( document, 'getSelection' ).mockReturnValue( null );
		apiFetch.mockResolvedValue( occurrence( [ asset() ] ) );
		render( <App view="occurrence" eventDateId={ 7 } /> );
		const copyButton = await screen.findByRole( 'button', {
			name: 'Copy text',
		} );
		await act( async () => {
			fireEvent.click( copyButton );
		} );
		const guidance = await screen.findByText(
			/Select the text below, from its first word to its last/
		);
		expect( guidance ).toHaveClass( 'is-error' );
	} );

	it( 'shows saved usage days and nothing for undated assets (#2602)', async () => {
		apiFetch.mockResolvedValue(
			occurrence( [
				asset( { use_from: '2001-01-01', use_to: '2001-01-31' } ),
				asset( {
					id: 2,
					label: 'WhatsApp status',
					use_to: '2999-12-31',
				} ),
				asset( { id: 3, label: 'Undated' } ),
			] )
		);
		const { container } = render(
			<App view="occurrence" eventDateId={ 7 } />
		);
		await screen.findByRole( 'heading', { name: 'Instagram post' } );
		const lists = container.querySelectorAll(
			'.fair-marketing-assets__dates'
		);
		expect( lists ).toHaveLength( 2 );
		const first = lists[ 0 ].querySelectorAll( 'time' );
		expect(
			[ ...first ].map( ( t ) => t.getAttribute( 'datetime' ) )
		).toEqual( [ '2001-01-01', '2001-01-31' ] );
		expect( lists[ 0 ].textContent ).toMatch( /From:.*To:/ );
		expect( lists[ 1 ].textContent ).toMatch( /^To:/ );
		// Past, future and undated assets all stay listed.
		expect( screen.getAllByRole( 'article' ) ).toHaveLength( 3 );
	} );

	it( 'puts the actions and copy feedback above the image and text', async () => {
		setClipboard( jest.fn().mockResolvedValue() );
		apiFetch.mockResolvedValue(
			occurrence( [
				asset( {
					members: [ ANA ],
					image: {
						url: 'http://localhost/wp-content/uploads/poster.png',
						mime_type: 'image/png',
						alt: 'Poster with dates',
					},
				} ),
			] )
		);
		render( <App view="occurrence" eventDateId={ 7 } /> );
		const copyButton = await screen.findByRole( 'button', {
			name: 'Copy text',
		} );
		await act( async () => {
			fireEvent.click( copyButton );
		} );
		const status = await screen.findByText( 'Text copied.' );

		const card = screen.getByRole( 'article', {
			name: 'Instagram post',
		} );
		const order = [
			screen.getByRole( 'heading', { name: 'Instagram post' } ),
			screen.getByText( 'With Ana Ruiz' ),
			copyButton,
			screen.getByRole( 'link', { name: 'Download image' } ),
			status,
			screen.getByRole( 'img', { name: 'Poster with dates' } ),
			card.querySelector( '.fair-marketing-assets__text' ),
		];
		order.reduce( ( previous, element ) => {
			expect( card ).toContainElement( element );
			expect(
				// eslint-disable-next-line no-bitwise
				previous.compareDocumentPosition( element ) &
					window.Node.DOCUMENT_POSITION_FOLLOWING
			).toBeTruthy();
			return element;
		} );
	} );

	it( 'downloads images, opens cross-origin ones and flags missing ones', async () => {
		apiFetch.mockResolvedValue(
			occurrence( [
				asset( {
					id: 1,
					label: 'Poster',
					text: '',
					image: {
						url: 'http://localhost/wp-content/uploads/poster.png',
						mime_type: 'image/png',
						alt: 'Poster with dates',
					},
				} ),
				asset( {
					id: 2,
					label: 'Story',
					text: '',
					image: {
						url: 'https://cdn.example.net/story.jpg',
						mime_type: 'image/jpeg',
						alt: null,
					},
				} ),
				asset( {
					id: 3,
					label: 'Gone',
					image_unavailable: true,
				} ),
			] )
		);
		render( <App view="occurrence" eventDateId={ 7 } /> );

		const download = await screen.findByRole( 'link', {
			name: 'Download image',
		} );
		expect( download ).toHaveAttribute(
			'href',
			'http://localhost/wp-content/uploads/poster.png'
		);
		expect( download ).toHaveAttribute( 'download', 'poster.png' );
		expect(
			screen.getByRole( 'img', { name: 'Poster with dates' } )
		).toBeInTheDocument();

		const open = screen.getByRole( 'link', { name: 'Open image' } );
		expect( open ).not.toHaveAttribute( 'download' );
		expect( open ).toHaveAttribute( 'target', '_blank' );
		expect(
			screen.getByRole( 'img', { name: 'Image for Story' } )
		).toBeInTheDocument();

		expect(
			screen.getByText(
				'The image of this asset is no longer available.'
			)
		).toBeInTheDocument();
		// Text-free assets offer no copy.
		expect(
			screen.getAllByRole( 'button', { name: 'Copy text' } )
		).toHaveLength( 1 );
	} );

	it( 'filters by member and use case, and clears the filters', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.includes( 'member=' ) && path.includes( 'label=' ) ) {
				return Promise.resolve( occurrence( [] ) );
			}
			if ( path.includes( 'member=' ) ) {
				return Promise.resolve(
					occurrence( [
						asset( {
							id: 2,
							label: 'Duo',
							members: [ ANA, ANA_TWIN ],
						} ),
					] )
				);
			}
			return Promise.resolve(
				occurrence( [
					asset( { id: 1 } ),
					asset( {
						id: 2,
						label: 'Duo',
						members: [ ANA, ANA_TWIN ],
					} ),
				] )
			);
		} );
		render( <App view="occurrence" eventDateId={ 7 } /> );

		await screen.findByText( '2 assets' );
		expect(
			screen.getByText( 'With Ana Ruiz, Ana Ruiz' )
		).toBeInTheDocument();
		const member = screen.getByLabelText( 'Team member' );
		// Two people with the same name are separate choices.
		expect(
			Array.from( member.options ).map( ( option ) => option.value )
		).toEqual( [ '', ANA.key, ANA_TWIN.key ] );

		await act( async () => {
			fireEvent.change( member, { target: { value: ANA_TWIN.key } } );
		} );
		expect(
			await screen.findByText( '1 asset matches the filters.' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: `/fair-events/v1/marketing-assets/7?per_page=50&page=1&member=${ ANA_TWIN.key }`,
		} );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Use case' ), {
				target: { value: 'WhatsApp status' },
			} );
		} );
		expect(
			await screen.findByText( 'No assets match these filters.' )
		).toBeInTheDocument();

		const clears = screen.getAllByRole( 'button', {
			name: 'Clear filters',
		} );
		await act( async () => {
			fireEvent.click( clears[ 0 ] );
		} );
		expect( await screen.findByText( '2 assets' ) ).toBeInTheDocument();
		expect( screen.getByLabelText( 'Team member' ) ).toHaveValue( '' );
		expect( screen.getByLabelText( 'Use case' ) ).toHaveValue( '' );
	} );

	it( 'shows the empty state of an event without assets', async () => {
		apiFetch.mockResolvedValue(
			occurrence( [], { filters: { members: [], labels: [] } } )
		);
		render( <App view="occurrence" eventDateId={ 7 } /> );
		expect(
			await screen.findByText(
				'There are no marketing assets for this event yet. Check again later.'
			)
		).toBeInTheDocument();
		expect( screen.queryByLabelText( 'Team member' ) ).toBeNull();
	} );

	it( 'shows a load error with a retry', async () => {
		apiFetch
			.mockRejectedValueOnce( {
				message: 'This event has no marketing assets page.',
			} )
			.mockResolvedValueOnce( occurrence( [ asset() ] ) );
		render( <App view="occurrence" eventDateId={ 7 } /> );

		expect(
			await screen.findByText(
				'This event has no marketing assets page.'
			)
		).toBeInTheDocument();
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Try again' } )
			);
		} );
		await waitFor( () =>
			expect(
				screen.getByRole( 'heading', { name: 'Instagram post' } )
			).toBeInTheDocument()
		);
	} );
	it( 'restores a shared Unicode label and member after checking them', async () => {
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				path.includes( 'label=' )
					? withEarlyBird( [
							asset( {
								id: 2,
								label: EARLY_BIRD,
								members: [ ANA ],
							} ),
						] )
					: withEarlyBird( [
							asset( { id: 1, label: 'Post' } ),
							asset( {
								id: 2,
								label: EARLY_BIRD,
								members: [ ANA ],
							} ),
						] )
			)
		);
		const search = new URLSearchParams( {
			fair_marketing_label: EARLY_BIRD,
			fair_marketing_member: ANA.key,
		} );
		openAt( `${ PAGE }&${ search.toString() }#assets` );

		expect(
			await screen.findByText( '1 asset matches the filters.' )
		).toBeInTheDocument();
		expect( apiFetch.mock.calls.map( ( [ { path } ] ) => path ) ).toEqual( [
			'/fair-events/v1/marketing-assets/7?per_page=50&page=1',
			`/fair-events/v1/marketing-assets/7?per_page=50&page=1&label=WhatsApp+Status+%C2%B7+Early+Bird&member=${ ANA.key }`,
		] );
		expect( screen.getByLabelText( 'Use case' ) ).toHaveValue( EARLY_BIRD );
		expect( screen.getByLabelText( 'Team member' ) ).toHaveValue( ANA.key );
		expect( screen.queryByRole( 'heading', { name: 'Post' } ) ).toBeNull();
		expect( window.location.hash ).toBe( '#assets' );
		expect( sharedFilters() ).toEqual( {
			label: EARLY_BIRD,
			member: ANA.key,
		} );
	} );

	it( 'drops a stale label and keeps a valid member', async () => {
		apiFetch.mockResolvedValue( withEarlyBird( [ asset( { id: 1 } ) ] ) );
		openAt(
			`${ PAGE }&fair_marketing_label=Retired&fair_marketing_member=${ ANA.key }`
		);

		await screen.findByText( '1 asset matches the filters.' );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: `/fair-events/v1/marketing-assets/7?per_page=50&page=1&member=${ ANA.key }`,
		} );
		expect( screen.getByLabelText( 'Use case' ) ).toHaveValue( '' );
		expect( sharedFilters() ).toEqual( { label: null, member: ANA.key } );
		expect( window.location.search ).toContain( 'utm_source=chat' );
	} );

	it( 'drops a malformed or removed member and keeps a valid label', async () => {
		apiFetch.mockResolvedValue( withEarlyBird( [ asset( { id: 1 } ) ] ) );
		// A member whose published name was removed is no longer offered.
		openAt(
			`${ PAGE }&fair_marketing_label=Post&fair_marketing_member=%3Cscript%3E`
		);

		await screen.findByText( '1 asset matches the filters.' );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/marketing-assets/7?per_page=50&page=1&label=Post',
		} );
		expect( screen.getByLabelText( 'Team member' ) ).toHaveValue( '' );
		expect( sharedFilters() ).toEqual( { label: 'Post', member: null } );
	} );

	it( 'reuses the unfiltered page when no shared filter applies', async () => {
		apiFetch.mockResolvedValue( withEarlyBird( [ asset( { id: 1 } ) ] ) );
		openAt(
			`${ PAGE }&fair_marketing_label=&fair_marketing_member=${ 'f'.repeat(
				16
			) }`
		);

		expect( await screen.findByText( '1 asset' ) ).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( window.location.search ).toBe(
			'?fair_marketing_assets=7&utm_source=chat'
		);
	} );

	it( 'keeps a valid pair with no matches selected', async () => {
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				withEarlyBird( path.includes( 'label=' ) ? [] : [ asset() ] )
			)
		);
		openAt(
			`${ PAGE }&fair_marketing_label=Post&fair_marketing_member=${ ANA_TWIN.key }`
		);

		expect(
			await screen.findByText( 'No assets match these filters.' )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Use case' ) ).toHaveValue( 'Post' );
		expect( sharedFilters() ).toEqual( {
			label: 'Post',
			member: ANA_TWIN.key,
		} );
	} );

	it( 'keeps the shared URL when checking it fails, and retries', async () => {
		apiFetch
			.mockRejectedValueOnce( { message: 'Offline' } )
			.mockResolvedValue( withEarlyBird( [ asset( { id: 1 } ) ] ) );
		const href = `${ PAGE }&fair_marketing_label=Post`;
		openAt( href );

		expect( await screen.findByText( 'Offline' ) ).toBeInTheDocument();
		expect( window.location.pathname + window.location.search ).toBe(
			href
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Try again' } )
			);
		} );
		expect(
			await screen.findByText( '1 asset matches the filters.' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/marketing-assets/7?per_page=50&page=1&label=Post',
		} );
	} );

	it( 'puts selected filters in the URL and removes cleared ones', async () => {
		apiFetch.mockResolvedValue( withEarlyBird( [ asset( { id: 1 } ) ] ) );
		openAt( `${ PAGE }#assets` );
		await screen.findByText( '1 asset' );
		expect( sharedFilters() ).toEqual( { label: null, member: null } );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Use case' ), {
				target: { value: EARLY_BIRD },
			} );
		} );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Team member' ), {
				target: { value: ANA.key },
			} );
		} );
		await screen.findByText( '1 asset matches the filters.' );
		expect( sharedFilters() ).toEqual( {
			label: EARLY_BIRD,
			member: ANA.key,
		} );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Team member' ), {
				target: { value: '' },
			} );
		} );
		expect( sharedFilters() ).toEqual( {
			label: EARLY_BIRD,
			member: null,
		} );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Clear filters' } )
			);
		} );
		await screen.findByText( '1 asset' );
		expect( window.location.search ).toBe(
			'?fair_marketing_assets=7&utm_source=chat'
		);
		expect( window.location.hash ).toBe( '#assets' );
	} );
} );
