/**
 * @jest-environment jsdom
 *
 * Tests for the Marketing tab of Manage Event (#2396): registration, the
 * list with its empty, loading-error and image-removed states, creating an
 * asset with exact text, the Media Library picker and its visibility
 * notice, a failed save that keeps the edits, partial updates, deletion
 * named by label, team and schedule links while those features are off,
 * a draft kept across a tab switch, and (#2430) the public page links, the
 * public-content notice and the confirmation that publishes team names.
 * HTML text (#2521): choosing the format, reopening the saved source,
 * switching formats without losing the draft, and markup with nothing
 * readable.
 * SVG sources (#2599): upload, a refused upload keeping the stored source,
 * replace and remove without touching the image.
 * Also (#2524) the private image brief: saving exact multi-line text,
 * clearing it, a failed save, a Fair Events too old to store it, the
 * length limit and its draft parked together with an asset edit.
 * Image versions (#2607): several images under one use case, each saved as
 * its own asset with its own SVG source; a refused row kept editable for a
 * retry, an unanswered one replayed exactly and locked until then, the
 * batch parked across a tab switch, and the use case filter.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	act,
	within,
} from '@testing-library/react';
import { applyFilters } from '@wordpress/hooks';
import apiFetch from '@wordpress/api-fetch';
import MarketingAssets from '../MarketingAssets.js';
import '../index.js';

jest.mock( '@wordpress/api-fetch' );
jest.mock( '../marketing-assets.css', () => ( {} ), { virtual: true } );

const BASE = '/fair-events/v1/event-dates/7/marketing-assets';
const BRIEF = '/fair-events-experimental/v1/event-dates/7/image-brief';

const options = ( overrides = {} ) => ( {
	event_date_id: 7,
	team: {
		available: true,
		members: [
			{ id: 2, name: 'Ana', surname: 'Ruiz' },
			{ id: 3, name: 'Marek', surname: 'Nowak' },
		],
	},
	schedule: {
		available: true,
		items: [
			{
				id: 31,
				title: 'Acro workshop',
				start_datetime: '2027-05-15 10:00:00',
				end_datetime: '2027-05-15 11:00:00',
			},
		],
	},
	share_url: 'https://example.org/?fair_marketing_assets=7',
	index_url: 'https://example.org/?fair_marketing_assets=all',
	supported_mime_types: [ 'image/jpeg', 'image/png' ],
	max_label_length: 191,
	max_text_length: 10000,
	max_members: 50,
	...overrides,
} );

const asset = ( overrides = {} ) => ( {
	id: 11,
	event_date_id: 7,
	label: 'Instagram post',
	text: 'Line one\n\n  indented 🎉',
	attachment_id: null,
	image: null,
	image_removed: false,
	member_ids: [],
	members: [],
	schedule_item_id: null,
	schedule_item: null,
	created_at: '2026-11-24T10:00:00Z',
	updated_at: '2026-11-24T10:00:00Z',
	...overrides,
} );

const list = ( items ) => ( {
	items,
	total: items.length,
	page: 1,
	per_page: 100,
	total_pages: 1,
} );

const briefResponse = ( imageBrief = null ) => ( {
	event_date_id: 7,
	image_brief: imageBrief,
	max_length: 10000,
} );

/**
 * Answer the tab's GETs (the brief with `brief`, which may be a rejected
 * promise), then whatever `writes` returns.
 */
const mockApi = ( {
	opts = options(),
	items = [],
	brief = Promise.resolve( briefResponse() ),
	writes,
} = {} ) => {
	apiFetch.mockImplementation( ( req ) => {
		if ( ! req.method || req.method === 'GET' ) {
			if ( req.path === BRIEF ) {
				return brief;
			}
			if ( req.path.endsWith( '/options' ) ) {
				return Promise.resolve( opts );
			}
			return Promise.resolve( list( items ) );
		}
		return writes( req );
	} );
};

const renderTab = ( props = {} ) =>
	render(
		<MarketingAssets
			eventDateId={ 7 }
			setTabDirty={ jest.fn() }
			getTabDraft={ () => undefined }
			setTabDraft={ jest.fn() }
			{ ...props }
		/>
	);

const noticeText = ( text ) =>
	screen.findByText( text, { selector: '.components-notice__content' } );

afterEach( () => {
	jest.resetAllMocks();
	delete window.wp;
} );

describe( 'Marketing tab', () => {
	it( 'registers a Marketing tab for every date', () => {
		const tabs = applyFilters( 'fairEvents.manageEvent.tabs', [], {
			eventDateId: 7,
		} );
		const tab = tabs.find( ( t ) => t.name === 'marketing-assets' );
		expect( tab.title ).toBe( 'Marketing' );
		expect( tab.isVisible ).toBe( true );
	} );

	it( 'shows the empty state', async () => {
		mockApi();
		renderTab();
		expect(
			await screen.findByText( /No marketing assets for this date yet/ )
		).toBeInTheDocument();
	} );

	it( 'shows a load error with a retry', async () => {
		apiFetch.mockImplementation( ( req ) => {
			if ( req.path === BRIEF ) {
				return Promise.resolve( briefResponse() );
			}
			return req.path.endsWith( '/options' )
				? Promise.reject( new Error( 'Boom' ) )
				: Promise.resolve( list( [] ) );
		} );
		renderTab();
		expect(
			await screen.findByText( /Boom/, {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();

		mockApi( { items: [ asset() ] } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await screen.findByRole( 'heading', { name: 'Instagram post' } )
		).toBeInTheDocument();
	} );

	it( 'lists assets with their text exactly as stored and their links', async () => {
		mockApi( {
			items: [
				asset( {
					members: [
						{ id: 2, name: 'Ana', surname: 'Ruiz', public: true },
					],
					member_ids: [ 2 ],
					schedule_item_id: 31,
					schedule_item: { id: 31, title: 'Acro workshop' },
				} ),
			],
		} );
		const { container } = renderTab();
		await screen.findByRole( 'heading', { name: 'Instagram post' } );
		expect(
			container.querySelector( '.fair-events-marketing-text-preview' )
				.textContent
		).toBe( 'Line one\n\n  indented 🎉' );
		expect( screen.getByText( 'Team: Ana Ruiz' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Schedule item: Acro workshop' )
		).toBeInTheDocument();
	} );

	it( 'offers repair for an asset whose only image was deleted', async () => {
		mockApi( {
			items: [ asset( { text: '', image_removed: true } ) ],
		} );
		renderTab();
		expect(
			await screen.findByText( /Image removed: .* has no text/, {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Repair Instagram post' } )
		);
		expect(
			screen.getByText( /was deleted from the Media Library. Add text/ )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Save asset' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'creates an asset with exact text, members and a schedule item', async () => {
		const writes = jest.fn( ( req ) =>
			Promise.resolve(
				asset( {
					id: 12,
					label: req.data.label,
					text: req.data.text,
				} )
			)
		);
		mockApi( { writes } );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add asset' } )
		);

		const save = screen.getByRole( 'button', { name: 'Create asset' } );
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText( 'Enter what the asset is for to save it.' )
		).toBeInTheDocument();

		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'WhatsApp status' },
		} );
		expect(
			screen.getByText( 'Add text, an image, or both to save the asset.' )
		).toBeInTheDocument();

		// Browsers (and jsdom) normalize a textarea's CRLF to LF, so the
		// editor sends LF; the API itself keeps CRLF (see the API spec).
		const text = '  Hola 👋\n\tsee you\n\n';
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: text },
		} );
		fireEvent.click( screen.getByLabelText( 'Marek Nowak' ) );
		fireEvent.change( screen.getByLabelText( 'Schedule item' ), {
			target: { value: '31' },
		} );

		// Linking a member publishes their name: saving needs consent.
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText(
				/names of the team members you added will be public/
			)
		).toBeInTheDocument();
		expect(
			screen.getByText(
				'Required to link new team members. Becomes public: Marek Nowak.'
			)
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByLabelText(
				'Show these names on the public marketing assets page'
			)
		);
		fireEvent.click( save );

		await noticeText( 'Created WhatsApp status.' );
		expect( writes ).toHaveBeenCalledWith( {
			path: BASE,
			method: 'POST',
			data: {
				label: 'WhatsApp status',
				text,
				text_format: 'plain',
				attachment_id: null,
				source_attachment_id: null,
				member_ids: [ 3 ],
				schedule_item_id: 31,
				use_from: null,
				use_to: null,
				publish_member_names: true,
			},
		} );
	} );

	it( 'shows saved usage days on cards and saves, clears and validates them (#2602)', async () => {
		const writes = jest.fn( ( req ) =>
			Promise.resolve(
				asset( {
					id: 12,
					label: 'Dated',
					text: 'Hi',
					use_from: req.data.use_from ?? null,
					use_to: req.data.use_to ?? null,
				} )
			)
		);
		mockApi( {
			items: [
				asset( { use_from: '2035-10-01', use_to: null } ),
				asset( { id: 13, label: 'Undated' } ),
			],
			writes,
		} );
		const { container } = renderTab();
		await screen.findByRole( 'heading', { name: 'Instagram post' } );
		const cards = container.querySelectorAll(
			'.fair-events-marketing-dates'
		);
		expect( cards ).toHaveLength( 1 );
		expect( cards[ 0 ].querySelector( 'time' ) ).toHaveAttribute(
			'datetime',
			'2035-10-01'
		);
		expect( cards[ 0 ].textContent ).toMatch( /^From:/ );
		expect( cards[ 0 ].textContent ).not.toMatch( /To:/ );

		fireEvent.click( screen.getByRole( 'button', { name: 'Add asset' } ) );
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Dated' },
		} );
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: 'Hi' },
		} );
		fireEvent.change( screen.getByLabelText( 'From' ), {
			target: { value: '2035-10-03' },
		} );
		fireEvent.change( screen.getByLabelText( 'To' ), {
			target: { value: '2035-10-02' },
		} );
		const save = screen.getByRole( 'button', { name: 'Create asset' } );
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getAllByText(
				'The last day to use the asset cannot be before the first day.'
			).length
		).toBeGreaterThan( 0 );
		// Input is preserved while the error shows.
		expect( screen.getByLabelText( 'To' ) ).toHaveValue( '2035-10-02' );

		fireEvent.change( screen.getByLabelText( 'To' ), {
			target: { value: '2035-10-03' },
		} );
		fireEvent.click( save );
		await noticeText( 'Created Dated.' );
		expect( writes.mock.calls[ 0 ][ 0 ].data ).toMatchObject( {
			use_from: '2035-10-03',
			use_to: '2035-10-03',
		} );
	} );

	it( 'explains image visibility and links a chosen PNG', async () => {
		let onSelect;
		const frame = {
			on: ( event, cb ) => {
				onSelect = cb;
			},
			open: jest.fn(),
			state: () => ( {
				get: () => ( {
					first: () => ( {
						toJSON: () => ( {
							id: 55,
							mime: 'image/png',
							url: 'https://example.test/poster.png',
							title: 'Poster',
						} ),
					} ),
				} ),
			} ),
		};
		window.wp = { media: jest.fn( () => frame ) };
		const writes = jest.fn( () => Promise.resolve( asset( { id: 12 } ) ) );
		mockApi( { writes } );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add asset' } )
		);

		expect(
			screen.getByText(
				/Anyone with an image’s link can open it as soon as it is uploaded/,
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Choose or upload image' } )
		);
		expect( window.wp.media ).toHaveBeenCalledWith(
			expect.objectContaining( {
				library: { type: [ 'image/jpeg', 'image/png' ] },
				multiple: false,
			} )
		);
		act( () => onSelect() );
		expect( screen.getByText( 'Poster' ) ).toBeInTheDocument();

		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Instagram post' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create asset' } )
		);
		await noticeText( 'Created Instagram post.' );
		expect( writes.mock.calls[ 0 ][ 0 ].data.attachment_id ).toBe( 55 );
	} );

	it( 'refuses an unsupported image type before saving', async () => {
		mockApi();
		window.wp = {
			media: () => ( {
				on: ( e, cb ) => cb(),
				open: jest.fn(),
				state: () => ( {
					get: () => ( {
						first: () => ( {
							toJSON: () => ( {
								id: 56,
								mime: 'image/gif',
								title: 'Anim',
							} ),
						} ),
					} ),
				} ),
			} ),
		};
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add asset' } )
		);
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Story' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Choose or upload image' } )
		);
		expect(
			screen.getByText( /Only PNG and JPEG images can be used/ )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Create asset' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'uploads, replaces and removes an SVG source, keeping the image', async () => {
		const stored = {
			attachment_id: 80,
			available: true,
			unavailable_reason: null,
			url: 'https://example.test/old.svg',
			filename: 'old.svg',
			filesize: 100,
			title: 'old',
		};
		const uploaded = {
			...stored,
			attachment_id: 81,
			url: 'https://example.test/new.svg',
			filename: 'new.svg',
			title: 'new',
		};
		const image = {
			attachment_id: 55,
			available: true,
			url: 'https://example.test/poster.png',
			title: 'Poster',
		};
		const writes = jest.fn( ( req ) => {
			if ( req.path === `${ BASE }/sources` ) {
				return writes.mock.calls.length === 1
					? Promise.reject( {
							message:
								'This SVG contains scripts, animation, embedded web content or links to other files, which are not allowed.',
						} )
					: Promise.resolve( uploaded );
			}
			return Promise.resolve(
				asset( {
					attachment_id: 55,
					image,
					source_attachment_id: req.data.source_attachment_id,
					source: req.data.source_attachment_id ? uploaded : null,
				} )
			);
		} );
		mockApi( {
			items: [
				asset( {
					attachment_id: 55,
					image,
					source_attachment_id: 80,
					source: stored,
				} ),
			],
			writes,
		} );
		renderTab();
		expect(
			await screen.findByText( 'SVG source: old.svg' )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit Instagram post' } )
		);
		expect(
			screen.getByRole( 'link', { name: 'Download SVG source' } )
		).toHaveAttribute( 'href', 'https://example.test/old.svg' );

		const input = screen.getByTestId( 'fair-events-marketing-source-file' );
		const file = new window.File( [ '<svg/>' ], 'new.svg', {
			type: 'image/svg+xml',
		} );

		// A refused upload keeps the stored source.
		await act( async () => {
			fireEvent.change( input, { target: { files: [ file ] } } );
		} );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			/contains scripts/
		);
		expect( screen.getByText( 'old.svg' ) ).toBeInTheDocument();
		expect( writes.mock.calls[ 0 ][ 0 ].body ).toBeInstanceOf(
			window.FormData
		);

		await act( async () => {
			fireEvent.change( input, { target: { files: [ file ] } } );
		} );
		expect( await screen.findByText( 'new.svg' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );
		await noticeText( 'Saved Instagram post.' );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ BASE }/11`,
			method: 'PATCH',
			data: { source_attachment_id: 81 },
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit Instagram post' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove SVG source' } )
		);
		expect( screen.getByText( 'Poster' ) ).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );
		await noticeText( 'Saved Instagram post.' );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ BASE }/11`,
			method: 'PATCH',
			data: { source_attachment_id: null },
		} );
		expect( screen.queryByText( /SVG source:/ ) ).not.toBeInTheDocument();
	} );

	it( 'keeps edits after a failed save and sends only changed fields', async () => {
		const writes = jest
			.fn()
			.mockRejectedValueOnce( {
				message: 'Invalid parameter(s): member_ids',
				data: {
					params: { member_ids: 'Only members of this team.' },
				},
			} )
			.mockImplementationOnce( ( req ) =>
				Promise.resolve( asset( { text: req.data.text } ) )
			);
		mockApi( { items: [ asset( { text: 'Stored\r\ntext' } ) ], writes } );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Instagram post' },
		} );
		// Untouched text is never resent, so stored CRLF stays as it is.
		expect(
			screen.getByRole( 'button', { name: 'Save asset' } )
		).toBeEnabled();
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: 'New text' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );

		expect(
			await screen.findByText( 'Only members of this team.' )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Text' ) ).toHaveValue( 'New text' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );
		await noticeText( 'Saved Instagram post.' );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ BASE }/11`,
			method: 'PATCH',
			data: { text: 'New text' },
		} );
	} );

	it( 'creates an HTML asset and reopens its saved source', async () => {
		const sanitized =
			'<h2>Spring Jam</h2><p>Come <strong>dance</strong></p>';
		const writes = jest.fn( () =>
			Promise.resolve(
				asset( {
					id: 12,
					label: 'Newsletter',
					text: sanitized,
					text_format: 'html',
				} )
			)
		);
		mockApi( { writes } );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add asset' } )
		);

		// New assets start as plain text.
		expect( screen.getByLabelText( 'Text format' ) ).toHaveValue( 'plain' );
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Newsletter' },
		} );
		fireEvent.change( screen.getByLabelText( 'Text format' ), {
			target: { value: 'html' },
		} );
		expect(
			screen.getByText( /saving removes scripts, styles, images/ )
		).toBeInTheDocument();
		const source =
			'<h2 onclick="x()">Spring Jam</h2><p>Come <strong>dance</strong></p><script>alert(1)</script>';
		fireEvent.change( screen.getByLabelText( 'Text (HTML source)' ), {
			target: { value: source },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create asset' } )
		);

		await noticeText( 'Created Newsletter.' );
		expect( writes.mock.calls[ 0 ][ 0 ].data ).toMatchObject( {
			text: source,
			text_format: 'html',
		} );

		// The card shows the saved source as text, never as markup.
		expect(
			screen.getByText(
				'HTML source, shown formatted on the public page:'
			)
		).toBeInTheDocument();
		expect( screen.getByText( sanitized ) ).toBeInTheDocument();
		expect(
			document.querySelector( '.fair-events-marketing-card h2' )
		).toBeNull();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit Newsletter' } )
		);
		expect( screen.getByLabelText( 'Text format' ) ).toHaveValue( 'html' );
		expect( screen.getByLabelText( 'Text (HTML source)' ) ).toHaveValue(
			sanitized
		);
	} );

	it( 'switches the format keeping the draft and sends only the format', async () => {
		const writes = jest.fn( ( req ) =>
			Promise.resolve(
				asset( {
					text_format: req.data.text_format,
					text: 'A <b>b</b>',
				} )
			)
		);
		mockApi( {
			items: [ asset( { text: 'A <b>b</b>', text_format: 'plain' } ) ],
			writes,
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		expect( screen.getByLabelText( 'Text format' ) ).toHaveValue( 'plain' );
		fireEvent.change( screen.getByLabelText( 'Text format' ), {
			target: { value: 'html' },
		} );
		expect( screen.getByLabelText( 'Text (HTML source)' ) ).toHaveValue(
			'A <b>b</b>'
		);
		fireEvent.change( screen.getByLabelText( 'Text format' ), {
			target: { value: 'plain' },
		} );
		expect( screen.getByLabelText( 'Text' ) ).toHaveValue( 'A <b>b</b>' );
		fireEvent.change( screen.getByLabelText( 'Text format' ), {
			target: { value: 'html' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );

		await noticeText( 'Saved Instagram post.' );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ BASE }/11`,
			method: 'PATCH',
			data: { text_format: 'html' },
		} );
	} );

	it( 'needs readable HTML or an image', async () => {
		mockApi();
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add asset' } )
		);
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Post' },
		} );
		fireEvent.change( screen.getByLabelText( 'Text format' ), {
			target: { value: 'html' },
		} );
		fireEvent.change( screen.getByLabelText( 'Text (HTML source)' ), {
			target: { value: '<p><br></p><img src="x.png">' },
		} );
		expect(
			screen.getByRole( 'button', { name: 'Create asset' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText( 'Add text, an image, or both to save the asset.' )
		).toBeInTheDocument();
	} );

	it( 'confirms deletion by label and says the image stays', async () => {
		const writes = jest.fn( () => Promise.resolve( { deleted: true } ) );
		mockApi( {
			items: [
				asset( {
					attachment_id: 55,
					image: {
						attachment_id: 55,
						available: true,
						url: 'https://example.test/p.png',
						title: 'Poster',
					},
				} ),
			],
			writes,
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Delete Instagram post',
			} )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect(
			within( dialog ).getByText(
				'Delete marketing asset — Instagram post'
			)
		).toBeInTheDocument();
		expect(
			within( dialog ).getByText( /The image stays in the Media Library/ )
		).toBeInTheDocument();
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Delete asset' } )
		);
		await noticeText(
			'Deleted Instagram post. Its image stays in the Media Library.'
		);
		expect( writes ).toHaveBeenCalledWith( {
			path: `${ BASE }/11`,
			method: 'DELETE',
		} );
		expect(
			screen.queryByRole( 'heading', { name: 'Instagram post' } )
		).not.toBeInTheDocument();
	} );

	it( 'only allows removing links while team and schedule are off', async () => {
		mockApi( {
			opts: options( {
				team: { available: false, members: [] },
				schedule: { available: false, items: [] },
			} ),
			items: [
				asset( {
					member_ids: [ 2 ],
					members: [ { id: 2, name: 'Ana', surname: 'Ruiz' } ],
					schedule_item_id: 31,
					schedule_item: { id: 31, title: 'Acro workshop' },
				} ),
			],
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		expect(
			screen.getByText( /Team management is turned off/ )
		).toBeInTheDocument();
		const ana = screen.getByLabelText( 'Ana Ruiz' );
		expect( ana ).toBeChecked();
		expect( ana ).toBeEnabled();
		expect( screen.queryByLabelText( 'Marek Nowak' ) ).toBeNull();
		fireEvent.click( ana );
		expect( screen.getByLabelText( 'Ana Ruiz' ) ).toBeDisabled();

		const select = screen.getByLabelText( 'Schedule item' );
		expect(
			within( select )
				.getAllByRole( 'option' )
				.map( ( o ) => o.value )
		).toEqual( [ '', '31' ] );
	} );

	it( 'links the public page and says the assets are public', async () => {
		mockApi();
		renderTab();
		const open = await screen.findByRole( 'link', {
			name: 'Open public page',
		} );
		expect( open ).toHaveAttribute(
			'href',
			'https://example.org/?fair_marketing_assets=7'
		);
		expect(
			screen.getByRole( 'link', { name: 'All events’ public pages' } )
		).toHaveAttribute(
			'href',
			'https://example.org/?fair_marketing_assets=all'
		);
		expect(
			screen.getByRole( 'button', { name: 'Copy public page link' } )
		).toBeInTheDocument();
		expect(
			screen.getByText( /Every asset is public on this date’s/ )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Add asset' } ) );
		expect(
			screen.getByText(
				/is shown on this date’s public marketing assets page as soon as it is saved/
			)
		).toBeInTheDocument();
		expect(
			screen.getByText(
				/The name and surname of each linked team member are shown/
			)
		).toBeInTheDocument();
	} );

	it( 'keeps legacy member names private until a save publishes them', async () => {
		const writes = jest.fn( ( req ) =>
			Promise.resolve(
				asset( {
					text: req.data.text ?? 'Line one\n\n  indented 🎉',
					member_ids: [ 2 ],
					members: [
						{
							id: 2,
							name: 'Ana',
							surname: 'Ruiz',
							public: !! req.data.publish_member_names,
						},
					],
				} )
			)
		);
		mockApi( {
			items: [
				asset( {
					member_ids: [ 2 ],
					members: [
						{ id: 2, name: 'Ana', surname: 'Ruiz', public: false },
					],
				} ),
			],
			writes,
		} );
		renderTab();
		expect(
			await screen.findByText( 'Team: Ana Ruiz (name not public)' )
		).toBeInTheDocument();

		const edit = () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Edit Instagram post' } )
			);

		// A content edit leaves the name private and the links untouched.
		edit();
		expect(
			screen.getByLabelText( 'Ana Ruiz (name not public)' )
		).toBeChecked();
		expect(
			screen.getByText(
				'Optional. Becomes public: Ana Ruiz. Leave it unchecked to keep these names private.'
			)
		).toBeInTheDocument();
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: 'Edited' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );
		await noticeText( 'Saved Instagram post.' );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ BASE }/11`,
			method: 'PATCH',
			data: { text: 'Edited' },
		} );
		expect(
			screen.getByText( 'Team: Ana Ruiz (name not public)' )
		).toBeInTheDocument();

		// Publishing sends the member list it applies to.
		edit();
		fireEvent.click(
			screen.getByLabelText(
				'Show these names on the public marketing assets page'
			)
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Save asset' } ) );
		await waitFor( () =>
			expect( writes ).toHaveBeenLastCalledWith( {
				path: `${ BASE }/11`,
				method: 'PATCH',
				data: { member_ids: [ 2 ], publish_member_names: true },
			} )
		);
		expect(
			await screen.findByText( 'Team: Ana Ruiz' )
		).toBeInTheDocument();
	} );

	it( 'does not offer to publish names while team management is off', async () => {
		mockApi( {
			opts: options( { team: { available: false, members: [] } } ),
			items: [
				asset( {
					member_ids: [ 2 ],
					members: [
						{ id: 2, name: 'Ana', surname: 'Ruiz', public: false },
					],
				} ),
			],
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		expect(
			screen.queryByLabelText(
				'Show these names on the public marketing assets page'
			)
		).toBeNull();
		expect(
			screen.getByText(
				'Names that are not public cannot be published while team management is turned off.'
			)
		).toBeInTheDocument();
	} );

	it( 'parks an unsaved edit and restores it', async () => {
		mockApi( { items: [ asset() ] } );
		const setTabDirty = jest.fn();
		const setTabDraft = jest.fn();
		const { unmount } = renderTab( { setTabDirty, setTabDraft } );
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: 'Draft text' },
		} );
		await waitFor( () =>
			expect( setTabDirty ).toHaveBeenLastCalledWith(
				'marketing-assets',
				true
			)
		);
		const draft = setTabDraft.mock.calls.at( -1 )[ 1 ];
		expect( draft.editing.form.text ).toBe( 'Draft text' );
		unmount();

		renderTab( { getTabDraft: () => draft } );
		expect( await screen.findByLabelText( 'Text' ) ).toHaveValue(
			'Draft text'
		);
	} );
} );

describe( 'Image versions', () => {
	/** A Media Library frame whose selection holds the given attachments. */
	const mediaFrame = ( attachments ) => {
		const frame = {
			on: ( event, cb ) => {
				frame.select = cb;
			},
			open: jest.fn(),
			state: () => ( {
				get: () => ( {
					map: ( fn ) =>
						attachments.map( ( attachment ) =>
							fn( { toJSON: () => attachment } )
						),
					first: () => ( { toJSON: () => attachments[ 0 ] } ),
				} ),
			} ),
		};
		window.wp = { media: jest.fn( () => frame ) };
		return frame;
	};

	const images = [
		{
			id: 61,
			mime: 'image/png',
			url: 'https://example.test/a.png',
			filename: 'poster-a.png',
			title: 'poster-a',
		},
		{
			id: 62,
			mime: 'image/jpeg',
			url: 'https://example.test/b.jpg',
			filename: 'poster-b.jpg',
			title: 'poster-b',
		},
	];

	const svg = {
		attachment_id: 71,
		available: true,
		unavailable_reason: null,
		url: 'https://example.test/b.svg',
		filename: 'poster-b.svg',
		title: 'poster-b',
	};

	const row = ( name ) =>
		screen.getByRole( 'listitem', { name: new RegExp( name ) } );

	/** Open the batch, name it and choose both images. */
	const startBatch = async () => {
		const frame = mediaFrame( images );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add image versions' } )
		);
		expect(
			screen.getByText( 'Event date: Summer jam, July 10, 2035' )
		).toBeInTheDocument();
		fireEvent.change( screen.getByLabelText( 'Use case' ), {
			target: { value: 'Poster' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Choose or upload images' } )
		);
		expect( window.wp.media ).toHaveBeenCalledWith(
			expect.objectContaining( { multiple: 'add' } )
		);
		act( () => frame.select() );
		expect( screen.getByText( '2 images selected' ) ).toBeInTheDocument();
	};

	const batchProps = {
		eventTitle: 'Summer jam',
		eventDate: { start_date: '2035-07-10', all_day: true },
	};

	const creates = ( writes ) =>
		writes.mock.calls
			.map( ( [ req ] ) => req )
			.filter( ( req ) => req.path === BASE );

	it( 'saves each image as its own asset and keeps a refused one for a retry', async () => {
		let attempt = 0;
		const writes = jest.fn( ( req ) => {
			if ( req.path.endsWith( '/sources' ) ) {
				return Promise.resolve( svg );
			}
			attempt++;
			if ( 2 === attempt ) {
				return Promise.reject( {
					code: 'rest_invalid_param',
					message: 'Invalid parameter(s): source_attachment_id',
					data: {
						status: 400,
						params: {
							source_attachment_id: 'This SVG file changed.',
						},
					},
				} );
			}
			return Promise.resolve(
				asset( { id: 80 + attempt, label: req.data.label } )
			);
		} );
		mockApi( { writes } );
		renderTab( batchProps );
		await startBatch();

		fireEvent.change(
			within( row( 'poster-b.jpg' ) ).getByTestId(
				'fair-events-marketing-version-source-file'
			),
			{
				target: {
					files: [
						new window.File( [ '<svg/>' ], 'poster-b.svg', {
							type: 'image/svg+xml',
						} ),
					],
				},
			}
		);
		expect(
			await within( row( 'poster-b.jpg' ) ).findByText(
				'SVG source: poster-b.svg'
			)
		).toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save 2 image versions' } )
		);
		await noticeText(
			'Saved 1 of 2 image versions. The version still listed below was not saved: check its message and save it again.'
		);
		const [ first, second ] = creates( writes );
		expect( first.data ).toEqual( {
			label: 'Poster',
			attachment_id: 61,
			source_attachment_id: null,
			request_id: expect.stringMatching(
				/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			),
		} );
		expect( second.data ).toMatchObject( {
			attachment_id: 62,
			source_attachment_id: 71,
		} );
		expect( second.data.request_id ).not.toBe( first.data.request_id );

		// Only the refused row stays, with its pairing and its reason.
		expect(
			screen.queryByRole( 'listitem', { name: /poster-a/ } )
		).not.toBeInTheDocument();
		expect(
			within( row( 'poster-b.jpg' ) ).getByText(
				'This version was not saved: This SVG file changed.',
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
		expect(
			within( row( 'poster-b.jpg' ) ).getByText(
				'SVG source: poster-b.svg'
			)
		).toBeInTheDocument();
		// Nothing was saved, so it can still be changed.
		expect(
			within( row( 'poster-b.jpg' ) ).getByRole( 'button', {
				name: 'Remove SVG source of poster-b.jpg',
			} )
		).toBeEnabled();
		expect( screen.getByLabelText( 'Use case' ) ).toBeEnabled();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save 1 image version' } )
		);
		await noticeText( 'Saved 1 image version as “Poster”.' );
		const third = creates( writes )[ 2 ];
		expect( third.data ).toEqual( second.data );
		expect(
			screen.queryByRole( 'heading', { name: 'New image versions' } )
		).not.toBeInTheDocument();
	} );

	it( 'replays an unanswered row exactly and locks it until then', async () => {
		let attempt = 0;
		const writes = jest.fn( ( req ) => {
			attempt++;
			if ( 2 === attempt ) {
				return Promise.reject( {
					code: 'fetch_error',
					message: 'You are probably offline.',
				} );
			}
			return Promise.resolve(
				asset( { id: 90 + attempt, label: req.data.label } )
			);
		} );
		mockApi( { writes } );
		renderTab( batchProps );
		await startBatch();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save 2 image versions' } )
		);
		await noticeText(
			'Saved 1 of 2 image versions. The version still listed below was not saved: check its message and save it again.'
		);
		expect(
			within( row( 'poster-b.jpg' ) ).getByText(
				/it may already be saved/,
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Use case' ) ).toBeDisabled();
		expect(
			within( row( 'poster-b.jpg' ) ).getByRole( 'button', {
				name: 'Remove poster-b.jpg from this batch',
			} )
		).toBeDisabled();
		expect(
			within( row( 'poster-b.jpg' ) ).getByRole( 'button', {
				name: 'Upload SVG source for poster-b.jpg',
			} )
		).toHaveAttribute( 'aria-disabled', 'true' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save 1 image version' } )
		);
		await noticeText( 'Saved 1 image version as “Poster”.' );
		const sent = creates( writes );
		expect( sent ).toHaveLength( 3 );
		expect( sent[ 2 ].data ).toEqual( sent[ 1 ].data );
	} );

	it( 'parks a batch and restores it, an interrupted save as unanswered', async () => {
		mockApi( { writes: jest.fn() } );
		const setTabDirty = jest.fn();
		const setTabDraft = jest.fn();
		const { unmount } = renderTab( {
			...batchProps,
			setTabDirty,
			setTabDraft,
		} );
		await startBatch();
		await waitFor( () =>
			expect( setTabDirty ).toHaveBeenLastCalledWith(
				'marketing-assets',
				true
			)
		);
		const draft = setTabDraft.mock.calls.at( -1 )[ 1 ];
		expect( draft.batch.label ).toBe( 'Poster' );
		expect( draft.batch.rows ).toHaveLength( 2 );
		unmount();

		// The second row was being saved when the tab was left.
		const parked = {
			...draft,
			batch: {
				...draft.batch,
				rows: [
					draft.batch.rows[ 0 ],
					{
						...draft.batch.rows[ 1 ],
						status: 'saving',
						sent: {
							label: 'Poster',
							attachment_id: 62,
							source_attachment_id: null,
							request_id: draft.batch.rows[ 1 ].requestId,
						},
					},
				],
			},
		};
		renderTab( { ...batchProps, getTabDraft: () => parked } );
		expect( await screen.findByLabelText( 'Use case' ) ).toHaveValue(
			'Poster'
		);
		expect( screen.getByLabelText( 'Use case' ) ).toBeDisabled();
		expect(
			within( row( 'poster-b.jpg' ) ).getByText(
				/it may already be saved/,
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
		expect(
			within( row( 'poster-a.png' ) ).getByRole( 'button', {
				name: 'Remove poster-a.png from this batch',
			} )
		).toBeEnabled();
		expect(
			screen.getByRole( 'button', { name: 'Save 2 image versions' } )
		).toBeEnabled();
	} );

	it( 'filters the list by use case', async () => {
		apiFetch.mockImplementation( ( req ) => {
			if ( req.path === BRIEF ) {
				return Promise.resolve( briefResponse() );
			}
			if ( req.path.endsWith( '/options' ) ) {
				return Promise.resolve( options() );
			}
			const all = [
				asset( { id: 1, label: 'Poster' } ),
				asset( { id: 2, label: 'Story' } ),
			];
			const label = new URLSearchParams( req.path.split( '?' )[ 1 ] ).get(
				'label'
			);
			return Promise.resolve( {
				...list(
					label ? all.filter( ( a ) => a.label === label ) : all
				),
				labels: [ 'Poster', 'Story' ],
			} );
		} );
		renderTab();
		const filter = await screen.findByRole( 'combobox', {
			name: 'Filter by use case',
		} );
		expect( screen.getAllByRole( 'heading', { level: 3 } ) ).toHaveLength(
			2
		);
		fireEvent.change( filter, { target: { value: 'Story' } } );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'heading', { name: 'Poster' } )
			).not.toBeInTheDocument()
		);
		expect(
			screen.getByRole( 'heading', { name: 'Story' } )
		).toBeVisible();
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: `${ BASE }?per_page=100&page=1&label=Story`,
		} );

		// Filtering waits while a form is open.
		fireEvent.change( filter, { target: { value: '' } } );
		await screen.findByRole( 'heading', { name: 'Poster' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add image versions' } )
		);
		expect(
			screen.getByRole( 'combobox', { name: 'Filter by use case' } )
		).toBeDisabled();
	} );
} );

describe( 'Image brief', () => {
	const briefBox = () =>
		screen.findByRole( 'textbox', { name: 'Image brief' } );
	const saveBrief = () =>
		act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save image brief' } )
			);
		} );

	it( 'saves exact multi-line text and clears it with an empty save', async () => {
		const text =
			'Every poster says “Solsticio de Invierno”.\n\n– Ñandú, café & más!';
		const writes = jest.fn( ( req ) =>
			Promise.resolve( briefResponse( req.data.image_brief || null ) )
		);
		mockApi( {
			items: [ asset() ],
			brief: Promise.resolve( briefResponse( 'Old brief' ) ),
			writes,
		} );
		renderTab();

		expect( await briefBox() ).toHaveValue( 'Old brief' );
		expect(
			screen.getByText( /Private: it is not shown on the public/ )
		).toBeInTheDocument();
		// The assets keep loading on their own.
		expect(
			await screen.findByRole( 'heading', { name: 'Instagram post' } )
		).toBeInTheDocument();

		fireEvent.change( await briefBox(), { target: { value: text } } );
		await saveBrief();
		expect( writes ).toHaveBeenCalledWith( {
			path: BRIEF,
			method: 'POST',
			data: { image_brief: text },
		} );
		expect( await noticeText( 'Image brief saved.' ) ).toBeInTheDocument();
		expect( await briefBox() ).toHaveValue( text );

		fireEvent.change( await briefBox(), { target: { value: '' } } );
		await saveBrief();
		expect( writes ).toHaveBeenLastCalledWith(
			expect.objectContaining( { data: { image_brief: '' } } )
		);
		expect(
			await noticeText( 'Image brief cleared.' )
		).toBeInTheDocument();
		expect( await briefBox() ).toHaveValue( '' );
	} );

	it( 'keeps the typed brief after a failed save', async () => {
		const setTabDirty = jest.fn();
		mockApi( {
			writes: () =>
				Promise.reject( {
					code: 'rest_image_brief_save_failed',
					message: 'The image brief could not be saved. Try again.',
				} ),
		} );
		renderTab( { setTabDirty } );

		fireEvent.change( await briefBox(), {
			target: { value: 'Keep me' },
		} );
		await saveBrief();
		expect(
			await noticeText( 'The image brief could not be saved. Try again.' )
		).toBeInTheDocument();
		expect( await briefBox() ).toHaveValue( 'Keep me' );
		expect( setTabDirty ).toHaveBeenLastCalledWith(
			'marketing-assets',
			true
		);
	} );

	it( 'says Fair Events needs an update and keeps the assets usable', async () => {
		mockApi( {
			items: [ asset() ],
			brief: Promise.reject( {
				code: 'fair_events_image_brief_unsupported',
				message: 'Update Fair Events to add an image brief.',
			} ),
		} );
		renderTab();

		expect(
			await noticeText( /Update Fair Events to add an image brief/ )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'textbox', { name: 'Image brief' } )
		).not.toBeInTheDocument();
		expect(
			await screen.findByRole( 'button', { name: 'Edit Instagram post' } )
		).toBeEnabled();
		expect(
			screen.getByRole( 'button', { name: 'Add asset' } )
		).toBeEnabled();
	} );

	it( 'refuses a brief over the length limit with a reason', async () => {
		const writes = jest.fn();
		mockApi( { writes } );
		renderTab();

		fireEvent.change( await briefBox(), {
			target: { value: 'x'.repeat( 10001 ) },
		} );
		expect(
			screen.getByText(
				'The image brief can be up to 10000 characters long.'
			)
		).toBeInTheDocument();
		const button = screen.getByRole( 'button', {
			name: 'Save image brief',
		} );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		await saveBrief();
		expect( writes ).not.toHaveBeenCalled();
	} );

	it( 'parks the brief with an asset edit, and saving one keeps the other', async () => {
		const setTabDraft = jest.fn();
		const writes = jest.fn( ( req ) =>
			Promise.resolve( briefResponse( req.data.image_brief ) )
		);
		mockApi( { items: [ asset() ], writes } );
		const { unmount } = renderTab( { setTabDraft } );

		fireEvent.change( await briefBox(), {
			target: { value: 'Brief draft' },
		} );
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Edit Instagram post',
			} )
		);
		fireEvent.change( screen.getByLabelText( 'Text' ), {
			target: { value: 'Asset draft' },
		} );
		await waitFor( () => {
			const draft = setTabDraft.mock.calls.at( -1 )[ 1 ];
			expect( draft.imageBrief ).toBe( 'Brief draft' );
			expect( draft.editing.form.text ).toBe( 'Asset draft' );
		} );
		const parked = setTabDraft.mock.calls.at( -1 )[ 1 ];

		// Saving the brief keeps the asset edit open and parked.
		await saveBrief();
		await waitFor( () => {
			const draft = setTabDraft.mock.calls.at( -1 )[ 1 ];
			expect( draft.imageBrief ).toBeUndefined();
			expect( draft.editing.form.text ).toBe( 'Asset draft' );
		} );
		expect( screen.getByLabelText( 'Text' ) ).toHaveValue( 'Asset draft' );
		unmount();

		// Reopening the tab restores both unsaved edits.
		mockApi( { items: [ asset() ] } );
		renderTab( { getTabDraft: () => parked } );
		expect( await briefBox() ).toHaveValue( 'Brief draft' );
		expect( await screen.findByLabelText( 'Text' ) ).toHaveValue(
			'Asset draft'
		);
	} );
} );
