/**
 * @jest-environment jsdom
 *
 * Tests for the Marketing tab of Manage Event (#2733): registration (one
 * Marketing tab, no Production tab), the Production and Ready to publish
 * sections with their counts and empty states, creating ordered frames
 * with the Media Library notice and a reordered frame, a failed save that
 * keeps the editor, a new revision, moving a revision to Ready to publish
 * with text and days, a Ready to publish item that keeps revision 1 while
 * revision 2 is in Production and its explicit update, team member links
 * that need the name confirmation, deleting a deliverable named in the
 * confirmation, an open editor kept in the tab draft, and editing the files
 * of an occasion's Ready to publish item (#2808). Recording, correcting and
 * removing publications (#2746).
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
import { occasionOwner } from '../owner.js';
import '../index.js';

jest.mock( '@wordpress/api-fetch' );
jest.mock( '../marketing-assets.css', () => ( {} ), { virtual: true } );
jest.mock( '../../components/review-requests.css', () => ( {} ), {
	virtual: true,
} );

const DELIVERABLES = '/fair-events/v1/event-dates/7/marketing-deliverables';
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
	schedule: { available: false, items: [] },
	share_url: 'https://example.org/?fair_marketing_assets=7',
	index_url: 'https://example.org/?fair_marketing_assets=all',
	max_label_length: 191,
	max_text_length: 10000,
	max_members: 50,
	reviews_available: false,
	...overrides,
} );

const media = ( id, role = 'image' ) => ( {
	role,
	position: 0,
	attachment_id: 100 + id,
	file: {
		available: true,
		unavailable_reason: null,
		url: `https://example.org/r${ id }.png`,
		mime_type: 'image/png',
	},
	source_attachment_id: null,
	source: null,
} );

const revision = ( id, number, overrides = {} ) => ( {
	id,
	number,
	text: `Words of revision ${ number }`,
	text_format: 'plain',
	media: [ media( id ) ],
	created_by: 'Organizer',
	created_at: '2026-12-01T10:00:00Z',
	feedback: {
		comments: [],
		verdicts: [],
		counts: { approve: 0, reject: 0 },
	},
	...overrides,
} );

const deliverable = ( overrides = {} ) => ( {
	id: 5,
	kind: 'image',
	label: 'Instagram story – early bird',
	format: 'instagram-story',
	schedule_item_id: null,
	source_deliverable_id: null,
	legacy: null,
	members: [],
	phases: { production: true, ready_to_publish: false },
	alternatives: [
		{
			id: 1,
			label: '',
			position: 1,
			created_at: '2026-12-01T10:00:00Z',
			revisions: [ revision( 10, 1 ) ],
		},
	],
	publication: null,
	created_at: '2026-12-01T10:00:00Z',
	updated_at: '2026-12-01T10:00:00Z',
	...overrides,
} );

const view = ( items ) => ( {
	items,
	counts: {
		production: items.filter( ( item ) => item.phases.production ).length,
		ready_to_publish: items.filter( ( item ) => item.publication ).length,
	},
} );

/**
 * Answer the tab's GETs from `state.items`, then whatever `writes` returns.
 */
const mockApi = ( { state, opts = options(), writes = jest.fn() } ) => {
	apiFetch.mockImplementation( ( req ) => {
		if ( ! req.method || req.method === 'GET' ) {
			if ( req.path === BRIEF ) {
				return Promise.resolve( {
					event_date_id: 7,
					image_brief: null,
					max_length: 10000,
				} );
			}
			if ( req.path.endsWith( '/options' ) ) {
				return Promise.resolve( opts );
			}
			if ( req.path === DELIVERABLES ) {
				return Promise.resolve( view( state.items ) );
			}
			return Promise.reject( { code: 'rest_no_route' } );
		}
		return writes( req );
	} );
	return writes;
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

const productionSection = () =>
	screen.getByRole( 'region', { name: 'Production' } );
const readySection = () =>
	screen.getByRole( 'region', { name: 'Ready to publish' } );

/**
 * A Media Library double that selects the given attachments.
 */
const mediaLibrary = ( attachments ) => {
	const frame = {
		handlers: {},
		on( event, cb ) {
			this.handlers[ event ] = cb;
		},
		open: jest.fn(),
		state: () => ( {
			get: () => ( {
				map: ( fn ) =>
					attachments.map( ( a ) => fn( { toJSON: () => a } ) ),
				first: () => ( { toJSON: () => attachments[ 0 ] } ),
			} ),
		} ),
	};
	window.wp = { media: jest.fn( () => frame ) };
	return frame;
};

afterEach( () => {
	delete window.wp;
	jest.clearAllMocks();
} );

describe( 'registration', () => {
	it( 'adds one Marketing tab and no Production tab', () => {
		const tabs = applyFilters( 'fairEvents.manageEvent.tabs', [], {
			eventDateId: 7,
		} );
		expect( tabs.map( ( tab ) => tab.title ) ).toEqual( [ 'Marketing' ] );
		expect( tabs[ 0 ].name ).toBe( 'marketing-assets' );
	} );
} );

describe( 'sections', () => {
	it( 'shows both sections, their counts and empty states', async () => {
		mockApi( { state: { items: [] } } );
		renderTab();
		expect(
			await screen.findByText(
				'Nothing in production. Start with New deliverable.'
			)
		).toBeInTheDocument();
		expect(
			screen.getByText( /Nothing is ready to publish yet/ )
		).toBeInTheDocument();
		expect(
			screen.getByText( '0 in Production · 0 ready to publish' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'heading', { name: 'Image brief' } )
		).toBeInTheDocument();
	} );

	it( 'shows a deliverable with an approved revision 1 and a draft revision 2 once in each section', async () => {
		const item = deliverable( {
			phases: { production: true, ready_to_publish: true },
			alternatives: [
				{
					id: 1,
					label: '',
					revisions: [
						revision( 10, 1 ),
						revision( 12, 2, {
							feedback: {
								comments: [
									{
										id: 1,
										author: 'Ana Ruiz',
										via: 'link',
										body: 'Brighter, please',
										created_at: '2026-12-02T10:00:00Z',
									},
								],
								verdicts: [
									{
										member_id: 2,
										name: 'Ana Ruiz',
										verdict: 'reject',
									},
								],
								counts: { approve: 0, reject: 1 },
							},
						} ),
					],
				},
			],
			publication: {
				id: 3,
				active: true,
				text: 'Approved words',
				text_format: 'plain',
				use_from: '2026-12-20',
				use_to: '2026-12-24',
				media: [ media( 10 ) ],
				source: { alternative_id: 1, revision_id: 10, number: 1 },
				approved_by: { id: 1, name: 'Organizer' },
				approved_at: '2026-12-01T12:00:00Z',
				legacy_import: false,
				superseded_at: null,
			},
		} );
		mockApi( { state: { items: [ item ] } } );
		renderTab();
		expect(
			await screen.findByText( '1 in Production · 1 ready to publish' )
		).toBeInTheDocument();

		const production = productionSection();
		expect(
			within( production ).getByText(
				'Alternative 1 – revision 2 (latest)'
			)
		).toBeInTheDocument();
		expect(
			within( production ).getByText( /Format: instagram-story/ )
		).toBeInTheDocument();
		expect(
			within( production ).getByText( 'Brighter, please' )
		).toBeInTheDocument();
		expect(
			within( production ).getByText( 'Ana Ruiz: Reject' )
		).toBeInTheDocument();

		const ready = readySection();
		expect(
			within( ready ).getByText( 'Approved words' )
		).toBeInTheDocument();
		expect(
			[ ...ready.querySelectorAll( '.fair-events-marketing-dates time' ) ]
				.slice( 0, 2 )
				.map( ( time ) => time.getAttribute( 'datetime' ) )
		).toEqual( [ '2026-12-20', '2026-12-24' ] );
		expect(
			within( ready ).getByText( 'From Alternative 1, revision 1.' )
		).toBeInTheDocument();
		expect(
			within( ready ).getByText( /Approved by Organizer on/ )
		).toBeInTheDocument();
		expect(
			within( ready ).getAllByRole( 'img', { name: 'Image' } )[ 0 ]
		).toHaveAttribute( 'src', 'https://example.org/r10.png' );
		expect(
			within( ready ).getByText(
				/1 newer revision was saved after this approval/
			)
		).toBeInTheDocument();
	} );

	it( 'says a legacy import has no recorded approval', async () => {
		const item = deliverable( {
			phases: { production: false, ready_to_publish: true },
			legacy: { source: 'marketing', id: 44 },
			publication: {
				id: 3,
				text: 'Old words',
				text_format: 'plain',
				use_from: null,
				use_to: null,
				media: [ media( 10 ) ],
				source: { alternative_id: 1, revision_id: 10, number: 1 },
				approved_by: null,
				approved_at: null,
				legacy_import: true,
			},
		} );
		mockApi( { state: { items: [ item ] } } );
		renderTab();
		expect(
			await screen.findByText(
				'Imported from the earlier Marketing tab, where no approval was recorded.'
			)
		).toBeInTheDocument();
		expect(
			within( productionSection() ).getByText(
				'Nothing in production. Start with New deliverable.'
			)
		).toBeInTheDocument();
	} );
} );

describe( 'production work', () => {
	it( 'creates ordered frames in the order set', async () => {
		const state = { items: [] };
		const writes = mockApi( {
			state,
			writes: jest.fn( ( req ) => {
				state.items = [
					deliverable( { kind: 'frames', label: req.data.label } ),
				];
				return Promise.resolve( state.items[ 0 ] );
			} ),
		} );
		mediaLibrary( [
			{ id: 41, mime: 'image/png', url: '/a.png', filename: 'a.png' },
			{ id: 42, mime: 'image/png', url: '/b.png', filename: 'b.png' },
		] );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'New deliverable' } )
		);
		fireEvent.click(
			screen.getByLabelText(
				'Ordered frames, such as story frames or a carousel'
			)
		);
		fireEvent.change( screen.getByLabelText( 'Name' ), {
			target: { value: 'Story – early bird' },
		} );
		fireEvent.change( screen.getByLabelText( 'Format (optional)' ), {
			target: { value: 'instagram-story' },
		} );
		expect(
			screen.getByText( /Anyone with a file’s link can open it/, {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Add 1 to 30 frames to save.' )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Add frames' } ) );
		expect( window.wp.media ).toHaveBeenCalledWith(
			expect.objectContaining( {
				library: { type: [ 'image/png', 'image/jpeg' ] },
				multiple: 'add',
			} )
		);
		act( () => window.wp.media.mock.results[ 0 ].value.handlers.select() );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move Frame 1 later' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create deliverable' } )
		);

		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ] ).toEqual( {
			path: DELIVERABLES,
			method: 'POST',
			data: {
				kind: 'frames',
				label: 'Story – early bird',
				format: 'instagram-story',
				alternative_label: '',
				media: [
					{
						role: 'frame',
						attachment_id: 42,
						source_attachment_id: null,
					},
					{
						role: 'frame',
						attachment_id: 41,
						source_attachment_id: null,
					},
				],
				text: '',
				text_format: 'plain',
			},
		} );
		expect(
			await noticeText(
				'“Story – early bird” was created in Production.'
			)
		).toBeInTheDocument();
	} );

	it( 'keeps the editor and its input when a save fails', async () => {
		mockApi( {
			state: { items: [ deliverable() ] },
			writes: jest.fn( () =>
				Promise.reject( {
					message: 'Invalid parameter(s): media',
					data: {
						params: {
							media: 'Choose a PNG or JPEG image from the Media Library.',
						},
					},
				} )
			),
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'New revision of Alternative 1',
			} )
		);
		fireEvent.change(
			screen.getByLabelText( 'Accompanying text (optional)' ),
			{ target: { value: 'Second take' } }
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save new revision' } )
		);
		expect(
			await screen.findByText(
				'Choose a PNG or JPEG image from the Media Library.'
			)
		).toBeInTheDocument();
		expect(
			screen.getByLabelText( 'Accompanying text (optional)' )
		).toHaveValue( 'Second take' );
	} );

	it( 'saves a new revision with the latest files and new text', async () => {
		const state = { items: [ deliverable() ] };
		const writes = mockApi( {
			state,
			writes: jest.fn( () => Promise.resolve( state.items[ 0 ] ) ),
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'New revision of Alternative 1',
			} )
		);
		expect(
			screen.getByText(
				'Change a file, the order or the text to save a new revision.'
			)
		).toBeInTheDocument();
		fireEvent.change(
			screen.getByLabelText( 'Accompanying text (optional)' ),
			{ target: { value: 'Second take' } }
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save new revision' } )
		);
		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ] ).toEqual( {
			path: `${ DELIVERABLES }/5/alternatives/1/revisions`,
			method: 'POST',
			data: {
				media: [
					{
						role: 'image',
						attachment_id: 110,
						source_attachment_id: null,
					},
				],
				text: 'Second take',
				text_format: 'plain',
			},
		} );
	} );

	it( 'keeps an open editor in the tab draft and restores it', async () => {
		const setTabDraft = jest.fn();
		const setTabDirty = jest.fn();
		mockApi( { state: { items: [ deliverable() ] } } );
		const { unmount } = renderTab( { setTabDraft, setTabDirty } );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'New deliverable' } )
		);
		fireEvent.change( screen.getByLabelText( 'Name' ), {
			target: { value: 'Parked' },
		} );
		await waitFor( () =>
			expect( setTabDirty ).toHaveBeenLastCalledWith(
				'marketing-assets',
				true
			)
		);
		const draft = setTabDraft.mock.calls.at( -1 )[ 1 ];
		expect( draft.editor.form.label ).toBe( 'Parked' );
		unmount();

		renderTab( { getTabDraft: () => draft } );
		expect( await screen.findByLabelText( 'Name' ) ).toHaveValue(
			'Parked'
		);
	} );
} );

describe( 'ready to publish', () => {
	it( 'starts new work from an item with nothing in Production (#2733)', async () => {
		const published = ( overrides = {} ) =>
			deliverable( {
				phases: { production: false, ready_to_publish: true },
				publication: {
					id: 3,
					active: true,
					text: 'Approved words',
					text_format: 'plain',
					use_from: null,
					use_to: null,
					media: [ media( 10 ) ],
					source: { alternative_id: 1, revision_id: 10, number: 1 },
					approved_by: { id: 1, name: 'Organizer' },
					approved_at: '2026-12-01T12:00:00Z',
					legacy_import: false,
					superseded_at: null,
				},
				...overrides,
			} );
		const state = { items: [ published() ] };
		const writes = mockApi( {
			state,
			writes: jest.fn( () => Promise.resolve( state.items[ 0 ] ) ),
		} );
		renderTab();
		const ready = await waitFor( () => readySection() );
		expect(
			await within( ready ).findByText( 'Approved words' )
		).toBeInTheDocument();
		expect(
			within( ready ).getByRole( 'button', { name: 'Add alternative' } )
		).toBeInTheDocument();

		fireEvent.click(
			within( ready ).getByRole( 'button', { name: 'New revision' } )
		);
		expect(
			screen.getByText(
				'New revision of Instagram story – early bird – Alternative 1'
			)
		).toBeInTheDocument();
		fireEvent.change(
			screen.getByLabelText( 'Accompanying text (optional)' ),
			{ target: { value: 'Second take' } }
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save new revision' } )
		);
		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			path: `${ DELIVERABLES }/5/alternatives/1/revisions`,
			method: 'POST',
			data: { text: 'Second take' },
		} );
	} );

	it( 'leaves new work to the Production card when the item has work there', async () => {
		mockApi( {
			state: {
				items: [
					deliverable( {
						phases: { production: true, ready_to_publish: true },
						alternatives: [
							{
								id: 1,
								label: '',
								revisions: [
									revision( 10, 1 ),
									revision( 11, 2 ),
								],
							},
						],
						publication: {
							id: 3,
							active: true,
							text: 'Approved words',
							text_format: 'plain',
							use_from: null,
							use_to: null,
							media: [ media( 10 ) ],
							source: {
								alternative_id: 1,
								revision_id: 10,
								number: 1,
							},
							approved_by: null,
							approved_at: null,
							legacy_import: true,
							superseded_at: null,
						},
					} ),
				],
			},
		} );
		renderTab();
		expect(
			await screen.findByText( '1 in Production · 1 ready to publish' )
		).toBeInTheDocument();
		const ready = readySection();
		expect(
			within( ready ).queryByRole( 'button', { name: 'New revision' } )
		).not.toBeInTheDocument();
		expect(
			within( ready ).queryByRole( 'button', { name: 'Add alternative' } )
		).not.toBeInTheDocument();
	} );

	it( 'approves a revision with text and days, whatever the verdicts', async () => {
		const state = {
			items: [
				deliverable( {
					alternatives: [
						{
							id: 1,
							label: '',
							revisions: [
								revision( 10, 1, {
									feedback: {
										comments: [],
										verdicts: [
											{
												member_id: 2,
												name: 'Ana Ruiz',
												verdict: 'reject',
											},
										],
										counts: { approve: 0, reject: 1 },
									},
								} ),
							],
						},
					],
				} ),
			],
		};
		const writes = mockApi( {
			state,
			writes: jest.fn( () => Promise.resolve( state.items[ 0 ] ) ),
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Move to Ready to publish',
			} )
		);
		const dialog = screen.getByRole( 'dialog', {
			name: 'Move to Ready to publish — Instagram story – early bird',
		} );
		expect(
			within( dialog ).getByText( '1 rejection' )
		).toBeInTheDocument();
		expect(
			within( dialog ).getByLabelText( 'Text to publish' )
		).toHaveValue( 'Words of revision 1' );
		fireEvent.change(
			within( dialog ).getByLabelText( 'Text to publish' ),
			{
				target: { value: 'Final words' },
			}
		);
		fireEvent.change( within( dialog ).getByLabelText( 'From' ), {
			target: { value: '2026-12-20' },
		} );
		fireEvent.change( within( dialog ).getByLabelText( 'To' ), {
			target: { value: '2026-12-19' },
		} );
		expect(
			within( dialog ).getByText(
				'The last day cannot be before the first day.'
			)
		).toBeInTheDocument();
		fireEvent.change( within( dialog ).getByLabelText( 'To' ), {
			target: { value: '2026-12-24' },
		} );
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Move to Ready to publish',
			} )
		);
		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ] ).toEqual( {
			path: `${ DELIVERABLES }/5/publication`,
			method: 'PUT',
			data: {
				revision_id: 10,
				text: 'Final words',
				text_format: 'plain',
				use_from: '2026-12-20',
				use_to: '2026-12-24',
			},
		} );
		expect(
			await noticeText(
				'“Instagram story – early bird” is ready to publish.'
			)
		).toBeInTheDocument();
	} );

	it( 'updates the approved version from a newer revision only when asked', async () => {
		const state = {
			items: [
				deliverable( {
					phases: { production: true, ready_to_publish: true },
					alternatives: [
						{
							id: 1,
							label: '',
							revisions: [ revision( 10, 1 ), revision( 12, 2 ) ],
						},
					],
					publication: {
						id: 3,
						text: 'Approved words',
						text_format: 'plain',
						use_from: '2026-12-20',
						use_to: null,
						media: [ media( 10 ) ],
						source: {
							alternative_id: 1,
							revision_id: 10,
							number: 1,
						},
						approved_by: { id: 1, name: 'Organizer' },
						approved_at: '2026-12-01T12:00:00Z',
						legacy_import: false,
					},
				} ),
			],
		};
		const writes = mockApi( {
			state,
			writes: jest.fn( () => Promise.resolve( state.items[ 0 ] ) ),
		} );
		renderTab();
		fireEvent.click(
			await within(
				await screen.findByRole( 'region', {
					name: 'Ready to publish',
				} )
			).findByRole( 'button', { name: 'Update from a newer revision' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect( within( dialog ).getByLabelText( 'Revision' ) ).toHaveValue(
			'12'
		);
		expect(
			within( dialog ).getByLabelText( 'Text to publish' )
		).toHaveValue( 'Words of revision 2' );
		expect( within( dialog ).getByLabelText( 'From' ) ).toHaveValue(
			'2026-12-20'
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Update Ready to publish item',
			} )
		);
		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			revision_id: 12,
			text: 'Words of revision 2',
			text_format: 'plain',
			use_from: '2026-12-20',
			use_to: null,
		} );
	} );

	it( 'edits the text of the approved revision without changing the revision', async () => {
		const state = {
			items: [
				deliverable( {
					phases: { production: false, ready_to_publish: true },
					publication: {
						id: 3,
						text: 'Approved words',
						text_format: 'plain',
						use_from: null,
						use_to: null,
						media: [ media( 10 ) ],
						source: {
							alternative_id: 1,
							revision_id: 10,
							number: 1,
						},
						approved_by: { id: 1, name: 'Organizer' },
						approved_at: '2026-12-01T12:00:00Z',
						legacy_import: false,
					},
				} ),
			],
		};
		mockApi( { state } );
		renderTab();
		expect(
			within(
				await screen.findByRole( 'region', {
					name: 'Ready to publish',
				} )
			).queryByRole( 'button', { name: 'Update from a newer revision' } )
		).not.toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit text and dates' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect( within( dialog ).getByLabelText( 'Revision' ) ).toHaveValue(
			'10'
		);
		expect(
			within( dialog ).getByLabelText( 'Text to publish' )
		).toHaveValue( 'Approved words' );
	} );
} );

describe( 'details and deletion', () => {
	it( 'links a team member only with the public-name confirmation', async () => {
		const state = { items: [ deliverable() ] };
		const writes = mockApi( {
			state,
			writes: jest.fn( () => Promise.resolve( state.items[ 0 ] ) ),
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Edit details' } )
		);
		fireEvent.click( screen.getByLabelText( 'Ana Ruiz' ) );
		expect(
			screen.getByText(
				/Confirm that the names of the team members you added will be public/
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Save details' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click(
			screen.getByLabelText(
				'Show these names on the public marketing assets page'
			)
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save details' } )
		);
		await waitFor( () => expect( writes ).toHaveBeenCalled() );
		expect( writes.mock.calls[ 0 ][ 0 ] ).toEqual( {
			path: `${ DELIVERABLES }/5`,
			method: 'PATCH',
			data: { member_ids: [ 2 ], publish_member_names: true },
		} );
	} );

	it( 'names the deliverable and its revisions before deleting it', async () => {
		const state = { items: [ deliverable() ] };
		const writes = mockApi( {
			state,
			writes: jest.fn( () => {
				state.items = [];
				return Promise.resolve( { deleted: true } );
			} ),
		} );
		renderTab();
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Delete' } )
		);
		const dialog = screen.getByRole( 'dialog', {
			name: 'Delete deliverable — Instagram story – early bird',
		} );
		expect(
			within( dialog ).getByText(
				/is deleted with its 1 revision and all feedback on it/
			)
		).toBeInTheDocument();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete deliverable',
			} )
		);
		await waitFor( () =>
			expect( writes ).toHaveBeenCalledWith( {
				path: `${ DELIVERABLES }/5`,
				method: 'DELETE',
			} )
		);
		expect(
			await noticeText( '“Instagram story – early bird” was deleted.' )
		).toBeInTheDocument();
	} );

	it( 'offers no delete for a deliverable that is ready to publish', async () => {
		mockApi( {
			state: {
				items: [
					deliverable( {
						phases: { production: true, ready_to_publish: true },
						publication: {
							id: 3,
							text: '',
							text_format: 'plain',
							media: [ media( 10 ) ],
							source: {
								alternative_id: 1,
								revision_id: 10,
								number: 1,
							},
							legacy_import: true,
						},
					} ),
				],
			},
		} );
		renderTab();
		await screen.findByRole( 'button', {
			name: 'Update Ready to publish item',
		} );
		expect(
			screen.queryByRole( 'button', { name: 'Delete' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'media of a Ready to publish item', () => {
	const owner = occasionOwner( 9 );
	const ITEM = `${ owner.paths.deliverables }/5`;

	const published = ( overrides = {} ) =>
		deliverable( {
			phases: { production: false, ready_to_publish: true },
			publication: {
				id: 3,
				active: true,
				text: 'Approved words',
				text_format: 'plain',
				use_from: '2026-12-20',
				use_to: null,
				media: [ media( 10 ) ],
				source: { alternative_id: 1, revision_id: 10, number: 1 },
				approved_by: { id: 1, name: 'Organizer' },
				approved_at: '2026-12-01T12:00:00Z',
				legacy_import: false,
				superseded_at: null,
			},
			...overrides,
		} );

	/**
	 * Open the media editor of one occasion item.
	 *
	 * @param {Object}   item   Deliverable.
	 * @param {Function} writes Answers the saves.
	 * @return {Promise<Object>} `{ dialog, trigger }`.
	 */
	const openEditor = async ( item, writes = jest.fn() ) => {
		apiFetch.mockImplementation( ( req ) => {
			if ( req.method && 'GET' !== req.method ) {
				return writes( req );
			}
			if ( req.path === owner.paths.imageBrief ) {
				return Promise.resolve( { image_brief: null } );
			}
			return Promise.resolve(
				req.path === owner.paths.options ? options() : view( [ item ] )
			);
		} );
		renderTab( { owner, eventDateId: undefined } );
		const trigger = await screen.findByRole( 'button', {
			name: 'Edit media',
		} );
		act( () => trigger.focus() );
		fireEvent.click( trigger );
		return { dialog: screen.getByRole( 'dialog' ), trigger };
	};

	const pick = ( dialog, name, attachments ) => {
		const frame = mediaLibrary( attachments );
		fireEvent.click( within( dialog ).getByRole( 'button', { name } ) );
		act( () => frame.handlers.select() );
	};

	it( 'is not offered on an event date', async () => {
		mockApi( { state: { items: [ published() ] } } );
		renderTab();
		await screen.findByRole( 'button', { name: 'Edit text and dates' } );
		expect(
			screen.queryByRole( 'button', { name: 'Edit media' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the selection after a failed save and retries it once', async () => {
		let finish;
		const writes = jest
			.fn()
			.mockRejectedValueOnce( { message: 'Server unavailable' } )
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						finish = () => resolve( published() );
					} )
			);
		const { dialog } = await openEditor( published(), writes );
		const save = within( dialog ).getByRole( 'button', {
			name: 'Save media',
		} );
		expect( dialog ).toHaveTextContent( 'r10.png' );
		expect( dialog ).toHaveTextContent(
			'Change a file or the order to save.'
		);

		pick( dialog, 'Replace image', [
			{ id: 41, mime: 'image/png', url: '/a.png', filename: 'a.png' },
		] );
		expect( dialog ).not.toHaveTextContent( 'r10.png' );
		fireEvent.click( save );
		expect(
			await within( dialog ).findByText( 'Server unavailable' )
		).toBeInTheDocument();
		expect( dialog ).toHaveTextContent( 'a.png' );

		fireEvent.click( save );
		fireEvent.click( save );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		fireEvent.keyDown( dialog, { key: 'Escape', code: 'Escape' } );
		expect( screen.getByRole( 'dialog' ) ).toBeInTheDocument();
		await act( async () => finish() );

		expect( writes ).toHaveBeenCalledTimes( 2 );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: `${ ITEM }/publication`,
			method: 'PUT',
			data: {
				publication_id: 3,
				media: [
					{
						role: 'image',
						attachment_id: 41,
						source_attachment_id: null,
					},
				],
			},
		} );
		expect(
			await noticeText(
				'The media of “Instagram story – early bird” was updated.'
			)
		).toBeInTheDocument();
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
	} );

	it( 'starts from the approved files when newer work is pending', async () => {
		const { dialog } = await openEditor(
			published( {
				phases: { production: true, ready_to_publish: true },
				alternatives: [
					{
						id: 1,
						label: '',
						revisions: [ revision( 10, 1 ), revision( 12, 2 ) ],
					},
				],
			} )
		);
		expect( dialog ).toHaveTextContent( 'r10.png' );
		expect( dialog ).not.toHaveTextContent( 'r12.png' );
		expect(
			within( dialog ).getByText(
				/1 newer revision was saved after this approval/,
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
	} );

	it( 'lets an unavailable image go only when there is text', async () => {
		const gone = {
			...media( 10 ),
			file: {
				available: false,
				unavailable_reason: 'missing',
				url: null,
				mime_type: null,
			},
		};
		const item = published();
		item.publication.media = [ gone ];
		const { dialog } = await openEditor( item );
		expect( dialog ).toHaveTextContent(
			'Replace or remove the files that cannot be used to save.'
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Remove Image' } )
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Save media' } )
		).not.toHaveAttribute( 'aria-disabled', 'true' );
		// The removed row held the focus: it stays in the dialog.
		expect( dialog ).toContainElement( document.activeElement );
	} );

	it( 'asks for an image when the item has no text', async () => {
		const item = published();
		item.publication.text = '';
		const { dialog } = await openEditor( item );
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Remove Image' } )
		);
		expect( dialog ).toHaveTextContent(
			'Choose an image to save. This item has no text to publish without one.'
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Save media' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );
} );

describe( 'publication records (#2746)', () => {
	const RECORDS = `${ DELIVERABLES }/5/publication-records`;
	const published = ( overrides = {} ) => ( {
		id: 31,
		owner: { type: 'event_date', id: 7, name: 'Jam', date: '2026-12-20' },
		item: { id: 5, label: 'Story', kind: 'image', exists: true },
		approval_id: 3,
		current: true,
		revision: { id: 10, number: 1 },
		text: 'Approved words',
		text_format: 'plain',
		media: [ { ...media( 10 ), filename: 'r10.png' } ],
		channel: 'instagram-story',
		published_on: '2026-12-19',
		published_by: 'Alma',
		url: 'https://example.org/post',
		task: null,
		...overrides,
	} );
	const ready = ( records = [] ) =>
		deliverable( {
			label: 'Story',
			phases: { production: false, ready_to_publish: true },
			publication: {
				id: 3,
				text: 'Approved words',
				text_format: 'plain',
				media: [ media( 10 ) ],
				source: { alternative_id: 1, revision_id: 10, number: 1 },
				approved_by: { id: 1, name: 'Organizer' },
				approved_at: '2026-12-01T12:00:00Z',
				legacy_import: false,
			},
			publication_records: records,
		} );

	/** The tab with the given item; the list answers with `recording`. */
	const open = async ( state, writes ) => {
		mockApi( { state, writes } );
		const answer = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( async ( req ) => {
			const body = await answer( req );
			return ! req.method && req.path === DELIVERABLES
				? {
						...body,
						unpublished: state.unpublished,
						recording: {
							today: '2026-12-19',
							publisher: 'Organizer',
						},
					}
				: body;
		} );
		renderTab();
		await screen.findByRole( 'region', { name: 'Story' } );
	};

	it( 'records one, keeping what was typed when it fails', async () => {
		const state = { items: [ ready() ], unpublished: 1 };
		const writes = jest
			.fn()
			.mockRejectedValueOnce( {
				message: 'Invalid parameter(s): url',
				data: { params: { url: 'Enter the full web address.' } },
			} )
			.mockImplementationOnce( () => {
				state.items = [ ready( [ published() ] ) ];
				state.unpublished = 0;
				return Promise.resolve( published() );
			} );
		await open( state, writes );
		expect(
			screen.getByText(
				'0 in Production · 1 ready to publish · 1 not published yet'
			)
		).toBeInTheDocument();
		expect( screen.getByText( 'Not published yet' ) ).toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Record publication' } )
		);
		const dialog = screen.getByRole( 'dialog', {
			name: 'Record publication — Story',
		} );
		const save = within( dialog ).getByRole( 'button', {
			name: 'Record publication',
		} );
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			within( dialog ).getByLabelText( 'Published by (required)' )
		).toHaveValue( 'Organizer' );
		const date = within( dialog ).getByLabelText( 'Date (required)' );
		expect( date ).toHaveValue( '2026-12-19' );
		fireEvent.change(
			within( dialog ).getByLabelText( 'Published on (required)' ),
			{ target: { value: 'instagram-story' } }
		);
		fireEvent.change( date, { target: { value: '2026-12-20' } } );
		expect(
			within( dialog ).getByText( 'The date cannot be in the future.' )
		).toBeInTheDocument();
		fireEvent.change( date, { target: { value: '2026-12-19' } } );
		const url = within( dialog ).getByLabelText( 'Link to the post' );
		fireEvent.change( url, { target: { value: 'nope' } } );
		await act( async () => {
			fireEvent.click( save );
		} );
		expect( url ).toHaveValue( 'nope' );
		expect(
			within( dialog ).getAllByText( 'Enter the full web address.' )
				.length
		).toBeGreaterThan( 0 );

		fireEvent.change( url, { target: { value: '' } } );
		await act( async () => {
			fireEvent.click( save );
			fireEvent.click( save );
		} );
		expect( writes ).toHaveBeenCalledTimes( 2 );
		expect( writes ).toHaveBeenLastCalledWith( {
			path: RECORDS,
			method: 'POST',
			data: {
				approval_id: 3,
				channel: 'instagram-story',
				published_on: '2026-12-19',
				published_by: 'Organizer',
				url: '',
			},
		} );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( /^Published: Instagram story on/ )
		).toBeInTheDocument();
		expect(
			screen.getByText( '0 in Production · 1 ready to publish' )
		).toBeInTheDocument();
	} );

	it( 'shows the published words of an earlier version', async () => {
		await open( {
			items: [
				ready( [
					published( { current: false, text: 'Earlier words' } ),
				] ),
			],
			unpublished: 1,
		} );
		expect(
			screen.getByText(
				'This version is not published yet. An earlier version was.'
			)
		).toBeInTheDocument();
		const records = screen.getByRole( 'button', {
			name: 'Publications (1)',
		} );
		const history = screen.getByRole( 'button', {
			name: 'Source and review history',
		} );
		expect( records ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.queryByText( 'Earlier words' ) ).toBeNull();

		fireEvent.click( records );
		expect( screen.getByText( 'Earlier words' ) ).toBeInTheDocument();
		expect( history ).toHaveAttribute( 'aria-expanded', 'false' );

		fireEvent.click( history );
		expect( screen.getByText( 'Words of revision 1' ) ).toBeInTheDocument();
		expect( records ).toHaveAttribute( 'aria-expanded', 'true' );

		fireEvent.click( records );
		expect( screen.queryByText( 'Earlier words' ) ).toBeNull();
		fireEvent.click( records );
		expect( screen.getByText( 'Earlier words' ) ).toBeInTheDocument();
	} );

	it( 'names the record and its task before removing it', async () => {
		const state = {
			items: [
				ready( [
					published( { task: { id: 2, title: 'Post the story' } } ),
				] ),
			],
			unpublished: 0,
		};
		const writes = jest.fn( () => {
			state.items = [ ready() ];
			return Promise.resolve( { deleted: true } );
		} );
		await open( state, writes );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Publications (1)' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', {
				name: /^Remove: Instagram story on/,
			} )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect( dialog ).toHaveTextContent( 'by Alma' );
		expect( dialog ).toHaveTextContent(
			'The task “Post the story” reopens'
		);
		await act( async () => {
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Remove record',
				} )
			);
		} );
		expect( writes ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/marketing-publications/31',
			method: 'DELETE',
		} );
		expect( screen.getByText( 'Not published yet' ) ).toBeInTheDocument();
	} );
} );
