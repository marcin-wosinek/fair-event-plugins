/**
 * @jest-environment jsdom
 *
 * Tests for the Team members directory page (#2394): the list, the
 * required name, server-side field errors that keep what was typed,
 * clearing optional fields, deletion blocked while the profile is on an
 * event's team, the promotional website, bio and Media Library portrait
 * (#2421), and each member's edit URL (#2811).
 */
import '@testing-library/jest-dom';
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import TeamMembersPage from '../TeamMembersPage.js';
import {
	createTeamMember,
	deleteTeamMember,
	loadAttachmentUrl,
	loadPreferencesLink,
	loadTeamMember,
	loadTeamMembers,
	updateTeamMember,
} from '../team-members-api.js';
import { navigateTo, requestedMember } from '../utils.js';

jest.mock( '../team-members-api.js' );
// Covered by its own test.
jest.mock( '../TelegramSetup.js', () => () => null );
// jsdom can't navigate, so record where the page would go.
jest.mock( '../utils.js', () => ( {
	...jest.requireActual( '../utils.js' ),
	navigateTo: jest.fn(),
} ) );

const DIRECTORY = 'admin.php?page=fair-events-team-members';

/** Put the browser on the page, with an optional `member_id` value. */
function visit( memberId ) {
	window.history.replaceState(
		null,
		'',
		undefined === memberId
			? `/wp-admin/${ DIRECTORY }`
			: `/wp-admin/${ DIRECTORY }&member_id=${ memberId }`
	);
}

const currentUrl = () => window.location.pathname + window.location.search;

/** Whether the browser would ask before leaving the page. */
function warnsBeforeUnload() {
	const event = new Event( 'beforeunload', { cancelable: true } );
	window.dispatchEvent( event );
	return event.defaultPrevented;
}

const NOTICE = { selector: '.components-notice__content' };

const profile = ( overrides = {} ) => ( {
	id: 1,
	name: 'Ana',
	surname: 'Ruiz',
	instagram: '',
	email: 'ana@example.com',
	facebook_url: '',
	phone: '+34 600 000 001',
	website_url: '',
	bio: '',
	portrait_attachment_id: null,
	gender: null,
	event_count: 0,
	...overrides,
} );

/** Open a member's overflow menu and choose one of its items. */
async function chooseMenuItem( member, item ) {
	const toggle = screen.getByRole( 'button', {
		name: `More actions for “${ member }”`,
	} );
	act( () => toggle.focus() );
	fireEvent.click( toggle );
	const menu = await screen.findByRole( 'menu', {
		name: `More actions for “${ member }”`,
	} );
	await act( async () =>
		fireEvent.click(
			within( menu ).getByRole( 'menuitem', { name: item } )
		)
	);
}

/** Stand-in for `wp.media` that selects `attachment` when opened. */
function mockMediaLibrary( attachment ) {
	const frame = {
		handlers: {},
		on( event, handler ) {
			this.handlers[ event ] = handler;
		},
		open: jest.fn( function () {
			this.handlers.select();
		} ),
		state: () => ( {
			get: () => ( { first: () => ( { toJSON: () => attachment } ) } ),
		} ),
	};
	window.wp = { media: jest.fn( () => frame ) };
	return frame;
}

/** Open the editor of Ana Ruiz by its URL and wait for her profile. */
async function editAna() {
	visit( 1 );
	render( <TeamMembersPage /> );
	await screen.findByText( 'Not on any event’s team yet.', {
		exact: false,
	} );
}

const saveMember = () =>
	act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save team member' } )
		)
	);

/** Answer the unsaved-changes dialog once it is open. */
async function answerDiscard( name ) {
	const button = await screen.findByRole( 'button', { name } );
	await act( async () => fireEvent.click( button ) );
}

afterEach( () => {
	delete window.wp;
} );

beforeEach( () => {
	jest.resetAllMocks();
	visit();
	loadAttachmentUrl.mockResolvedValue( null );
	loadPreferencesLink.mockResolvedValue( {
		state: 'none',
		url: null,
		channels: {},
	} );
	loadTeamMembers.mockResolvedValue( [
		profile(),
		profile( {
			id: 2,
			name: 'Marek',
			surname: 'Nowak',
			email: '',
			event_count: 2,
		} ),
	] );
} );

describe( 'TeamMembersPage', () => {
	it( 'lists the directory with phone numbers and event counts', async () => {
		render( <TeamMembersPage /> );

		const ana = (
			await screen.findByRole( 'link', { name: 'Ana Ruiz' } )
		).closest( 'tr' );
		expect( within( ana ).getByText( '+34 600 000 001' ) ).toBeVisible();
		expect( within( ana ).getByText( 'None' ) ).toBeVisible();
		const marek = screen
			.getByRole( 'link', { name: 'Marek Nowak' } )
			.closest( 'tr' );
		expect( within( marek ).getByText( '2 events' ) ).toBeVisible();
	} );

	it( 'requires a name and keeps typed values when the server rejects fields', async () => {
		createTeamMember.mockRejectedValue( {
			code: 'rest_invalid_param',
			message: 'Invalid parameter(s): email, facebook_url',
			data: {
				status: 400,
				params: {
					email: 'Enter a valid email address.',
					facebook_url:
						'Enter the full address of a Facebook profile.',
				},
			},
		} );
		render( <TeamMembersPage /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add team member' } )
		);
		const save = screen.getByRole( 'button', { name: 'Add team member' } );
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( screen.getByText( 'Enter a name to save.' ) ).toBeVisible();

		fireEvent.change( screen.getByLabelText( 'Name (required)' ), {
			target: { value: 'Sam' },
		} );
		fireEvent.change( screen.getByLabelText( 'Email address' ), {
			target: { value: 'not-an-email' },
		} );
		fireEvent.change( screen.getByLabelText( 'Facebook profile' ), {
			target: { value: 'https://example.com/sam' },
		} );
		await act( async () => fireEvent.click( save ) );

		expect(
			await screen.findByText(
				'The team member was not saved. Correct the highlighted fields and try again.',
				NOTICE
			)
		).toBeVisible();
		expect(
			screen.getByText( 'Enter a valid email address.' )
		).toBeVisible();
		expect(
			screen.getByText( 'Enter the full address of a Facebook profile.' )
		).toBeVisible();
		expect( screen.getByLabelText( 'Email address' ) ).toHaveValue(
			'not-an-email'
		);
		expect( createTeamMember ).toHaveBeenCalledWith(
			expect.objectContaining( {
				name: 'Sam',
				email: 'not-an-email',
				gender: null,
			} )
		);
	} );

	it( 'clears optional fields when editing a profile', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		updateTeamMember.mockImplementation( ( id, data ) =>
			Promise.resolve( { ...profile(), ...data, events: [] } )
		);
		await editAna();
		fireEvent.change( screen.getByLabelText( 'Email address' ), {
			target: { value: '' },
		} );
		fireEvent.change( screen.getByLabelText( 'Grammatical gender' ), {
			target: { value: 'female' },
		} );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save team member' } )
			)
		);

		expect( updateTeamMember ).toHaveBeenCalledWith(
			1,
			expect.objectContaining( { email: '', gender: 'female' } )
		);
		expect(
			await screen.findByText(
				'Team member saved. Every event they are on shows the new details.',
				NOTICE
			)
		).toBeVisible();
	} );

	it( 'blocks deletion while the profile is on event teams and names those events', async () => {
		loadTeamMember.mockResolvedValue( {
			...profile( { id: 2, name: 'Marek', surname: 'Nowak' } ),
			events: [
				{
					event_date_id: 7,
					title: 'Rock &amp; Roll night',
					start_date: '2035-09-03',
					is_series: false,
				},
				{
					event_date_id: 9,
					title: 'Weekly class',
					start_date: '2035-09-10',
					is_series: true,
					programme_items: [
						{ schedule_item_id: 4, title: 'Salsa &amp; more' },
						{ schedule_item_id: 5, title: '' },
					],
				},
			],
		} );
		render( <TeamMembersPage /> );
		await screen.findByRole( 'link', { name: 'Marek Nowak' } );

		await chooseMenuItem( 'Marek Nowak', 'Delete' );

		const dialog = await screen.findByRole( 'dialog', {
			name: 'Delete team member — Marek Nowak',
		} );
		expect(
			await within( dialog ).findByRole( 'link', {
				name: 'Rock & Roll night',
			} )
		).toBeVisible();
		expect(
			within( dialog ).getByText( '— series from 2035-09-10', {
				exact: false,
			} )
		).toBeVisible();
		expect(
			within( dialog ).getByText(
				'— programme items: Salsa & more, (untitled item)',
				{ exact: false }
			)
		).toBeVisible();
		expect(
			within( dialog ).getByText(
				'Marek Nowak is assigned to 2 events, on their teams or programme items.',
				{ exact: false }
			)
		).toBeVisible();
		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Delete team member',
		} );
		expect( confirm ).toBeDisabled();
		expect( deleteTeamMember ).not.toHaveBeenCalled();
	} );

	it( 'shows the events when the profile was linked meanwhile', async () => {
		deleteTeamMember.mockRejectedValue( {
			code: 'rest_team_member_linked',
			message: 'This team member is still linked to 1 event.',
			data: {
				status: 409,
				events: [
					{
						event_date_id: 7,
						title: 'Winter social',
						start_date: '2035-12-12',
						is_series: false,
					},
				],
			},
		} );
		render( <TeamMembersPage /> );
		await screen.findByRole( 'link', { name: 'Ana Ruiz' } );

		await chooseMenuItem( 'Ana Ruiz', 'Delete' );
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Delete team member — Ana Ruiz',
		} );
		await act( async () =>
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Delete team member',
				} )
			)
		);

		expect(
			await within( dialog ).findByRole( 'link', {
				name: 'Winter social',
			} )
		).toBeVisible();
		expect(
			within( dialog ).getByRole( 'button', {
				name: 'Delete team member',
			} )
		).toBeDisabled();
		// The profile stays listed behind the dialog.
		expect(
			screen.getByRole( 'link', { name: 'Ana Ruiz', hidden: true } )
		).toBeInTheDocument();
	} );

	it( 'deletes an unlinked profile', async () => {
		deleteTeamMember.mockResolvedValue( { deleted: true, id: 1 } );
		render( <TeamMembersPage /> );
		await screen.findByRole( 'link', { name: 'Ana Ruiz' } );

		await chooseMenuItem( 'Ana Ruiz', 'Delete' );
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Delete team member — Ana Ruiz',
		} );
		expect(
			within( dialog ).getByText( 'This cannot be undone.', {
				exact: false,
			} )
		).toBeVisible();
		await act( async () =>
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Delete team member',
				} )
			)
		);

		await waitFor( () =>
			expect(
				screen.queryByRole( 'link', { name: 'Ana Ruiz' } )
			).not.toBeInTheDocument()
		);
		expect(
			screen.getByText(
				'Ana Ruiz was deleted from the directory.',
				NOTICE
			)
		).toBeVisible();
		expect( deleteTeamMember ).toHaveBeenCalledWith( 1 );
	} );

	it( 'saves a website and a bio with its line breaks', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		updateTeamMember.mockImplementation( ( id, data ) =>
			Promise.resolve( { ...profile(), ...data, events: [] } )
		);
		await editAna();

		fireEvent.change( screen.getByLabelText( 'Website' ), {
			target: { value: 'https://ana.example.com' },
		} );
		fireEvent.change( screen.getByLabelText( 'Bio' ), {
			target: { value: 'Teacher.\nDancer.' },
		} );
		await saveMember();

		expect( updateTeamMember ).toHaveBeenCalledWith(
			1,
			expect.objectContaining( {
				website_url: 'https://ana.example.com',
				bio: 'Teacher.\nDancer.',
				portrait_attachment_id: null,
			} )
		);
	} );

	it( 'chooses a portrait from the Media Library and shows its preview', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		updateTeamMember.mockImplementation( ( id, data ) =>
			Promise.resolve( { ...profile(), ...data, events: [] } )
		);
		const frame = mockMediaLibrary( {
			id: 52,
			url: 'https://example.test/ana.jpg',
		} );
		await editAna();

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Choose portrait' } )
			)
		);

		expect( window.wp.media ).toHaveBeenCalledWith(
			expect.objectContaining( {
				library: { type: 'image' },
				multiple: false,
			} )
		);
		expect( frame.open ).toHaveBeenCalled();
		expect(
			screen.getByRole( 'img', { name: 'Portrait preview' } )
		).toHaveAttribute( 'src', 'https://example.test/ana.jpg' );
		expect(
			screen.getByRole( 'button', { name: 'Replace portrait' } )
		).toBeVisible();
		await saveMember();

		expect( updateTeamMember ).toHaveBeenCalledWith(
			1,
			expect.objectContaining( { portrait_attachment_id: 52 } )
		);
	} );

	it( 'removes a portrait by saving it as cleared', async () => {
		loadTeamMembers.mockResolvedValue( [
			profile( { portrait_attachment_id: 52 } ),
		] );
		loadTeamMember.mockResolvedValue( {
			...profile( { portrait_attachment_id: 52 } ),
			events: [],
		} );
		loadAttachmentUrl.mockResolvedValue( 'https://example.test/ana.jpg' );
		updateTeamMember.mockImplementation( ( id, data ) =>
			Promise.resolve( { ...profile(), ...data, events: [] } )
		);
		await editAna();

		expect(
			await screen.findByRole( 'img', { name: 'Portrait preview' } )
		).toHaveAttribute( 'src', 'https://example.test/ana.jpg' );
		expect( loadAttachmentUrl ).toHaveBeenCalledWith( 52 );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove portrait' } )
		);

		expect(
			screen.queryByRole( 'img', { name: 'Portrait preview' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Choose portrait' } )
		).toBeVisible();
		await saveMember();

		expect( updateTeamMember ).toHaveBeenCalledWith(
			1,
			expect.objectContaining( { portrait_attachment_id: null } )
		);
	} );

	it( 'explains a portrait that is no longer in the Media Library', async () => {
		loadTeamMembers.mockResolvedValue( [
			profile( { portrait_attachment_id: 77 } ),
		] );
		loadTeamMember.mockResolvedValue( {
			...profile( { portrait_attachment_id: 77 } ),
			events: [],
		} );
		await editAna();

		expect(
			await screen.findByText(
				'This image is no longer available in the Media Library',
				{ exact: false }
			)
		).toBeVisible();
		expect(
			screen.queryByRole( 'img', { name: 'Portrait preview' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Remove portrait' } )
		).toBeVisible();
	} );

	it( 'links each member to their edit URL', async () => {
		render( <TeamMembersPage /> );

		expect(
			await screen.findByRole( 'link', { name: 'Marek Nowak' } )
		).toHaveAttribute( 'href', `${ DIRECTORY }&member_id=2` );
		expect(
			screen.getByRole( 'link', { name: 'Edit “Marek Nowak”' } )
		).toHaveAttribute( 'href', `${ DIRECTORY }&member_id=2` );
	} );

	it( 'opens the member in the URL without loading the directory', async () => {
		loadTeamMember.mockResolvedValue( {
			...profile(),
			events: [
				{ event_date_id: 7, title: 'Winter social', start_date: '' },
			],
		} );
		visit( 1 );
		render( <TeamMembersPage /> );

		expect( screen.getByText( 'Loading team member…' ) ).toBeVisible();
		expect(
			await screen.findByRole( 'heading', {
				name: 'Edit team member: Ana Ruiz',
			} )
		).toBeVisible();
		expect( screen.getByLabelText( 'Email address' ) ).toHaveValue(
			'ana@example.com'
		);
		expect(
			screen.getByRole( 'link', { name: 'Winter social' } )
		).toBeVisible();
		expect( loadTeamMember ).toHaveBeenCalledWith( 1 );
		expect( loadTeamMembers ).not.toHaveBeenCalled();
	} );

	it( 'explains a member that cannot be loaded and links to the directory', async () => {
		loadTeamMember.mockRejectedValue( {
			code: 'rest_team_member_not_found',
			message: 'Team member not found.',
			data: { status: 404 },
		} );
		visit( 99 );
		render( <TeamMembersPage /> );

		expect(
			await screen.findByText( 'Team member not found.', NOTICE )
		).toBeVisible();
		expect(
			screen.getByRole( 'link', { name: '← All team members' } )
		).toHaveAttribute( 'href', DIRECTORY );
		expect(
			screen.queryByLabelText( 'Name (required)' )
		).not.toBeInTheDocument();
	} );

	it( 'rejects an invalid member ID without a request', () => {
		visit( 'abc' );
		render( <TeamMembersPage /> );

		expect(
			screen.getByText(
				'This link does not lead to a team member.',
				NOTICE
			)
		).toBeVisible();
		expect(
			screen.getByRole( 'link', { name: '← All team members' } )
		).toHaveAttribute( 'href', DIRECTORY );
		expect( loadTeamMember ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ '?page=x', null ],
		[ '?page=x&member_id=42', { id: 42 } ],
		[ '?page=x&member_id=', { id: null } ],
		[ '?page=x&member_id=0', { id: null } ],
		[ '?page=x&member_id=-1', { id: null } ],
		[ '?page=x&member_id=1.5', { id: null } ],
		[ '?page=x&member_id=99999999999999999999', { id: null } ],
	] )( 'reads the requested member from %s', ( search, expected ) => {
		expect( requestedMember( search ) ).toEqual( expected );
	} );

	it( 'moves to the edit URL after adding a member', async () => {
		createTeamMember.mockResolvedValue( {
			...profile( { id: 3, name: 'Sam', surname: '' } ),
			events: [],
		} );
		render( <TeamMembersPage /> );
		await screen.findByRole( 'link', { name: 'Ana Ruiz' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add team member' } )
		);
		fireEvent.change( screen.getByLabelText( 'Name (required)' ), {
			target: { value: 'Sam' },
		} );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Add team member' } )
			)
		);

		expect(
			screen.getByText( 'Team member added.', NOTICE )
		).toBeVisible();
		expect( currentUrl() ).toBe( `/wp-admin/${ DIRECTORY }&member_id=3` );
		expect( warnsBeforeUnload() ).toBe( false );
	} );

	it( 'stays on the edit URL after saving', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		updateTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		await editAna();
		fireEvent.change( screen.getByLabelText( 'Phone number' ), {
			target: { value: '+34 600 000 009' },
		} );
		await saveMember();

		expect( currentUrl() ).toBe( `/wp-admin/${ DIRECTORY }&member_id=1` );
	} );

	it( 'returns to the directory URL after deleting from the editor', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		deleteTeamMember.mockResolvedValue( { deleted: true, id: 1 } );
		loadTeamMembers.mockResolvedValue( [
			profile( { id: 2, name: 'Marek', surname: 'Nowak' } ),
		] );
		await editAna();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete team member' } )
		);
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Delete team member — Ana Ruiz',
		} );
		await act( async () =>
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Delete team member',
				} )
			)
		);

		expect(
			screen.getByText(
				'Ana Ruiz was deleted from the directory.',
				NOTICE
			)
		).toBeVisible();
		expect(
			await screen.findByRole( 'link', { name: 'Marek Nowak' } )
		).toBeVisible();
		expect( currentUrl() ).toBe( `/wp-admin/${ DIRECTORY }` );
	} );

	it( 'asks once before discarding unsaved changes', async () => {
		loadTeamMember.mockResolvedValue( { ...profile(), events: [] } );
		await editAna();
		expect( warnsBeforeUnload() ).toBe( false );
		fireEvent.change( screen.getByLabelText( 'Surname' ), {
			target: { value: 'Changed' },
		} );
		expect( warnsBeforeUnload() ).toBe( true );

		const back = screen.getByRole( 'link', {
			name: '← All team members',
		} );
		// fireEvent returns false when the link's navigation was prevented.
		expect( fireEvent.click( back ) ).toBe( false );
		await answerDiscard( 'Keep editing' );
		expect( screen.getByLabelText( 'Surname' ) ).toHaveValue( 'Changed' );
		expect( navigateTo ).not.toHaveBeenCalled();

		let warnedWhileLeaving;
		navigateTo.mockImplementation( () => {
			warnedWhileLeaving = warnsBeforeUnload();
		} );
		fireEvent.click( back );
		await answerDiscard( 'Discard changes' );
		expect( navigateTo ).toHaveBeenCalledTimes( 1 );
		expect( navigateTo ).toHaveBeenCalledWith( DIRECTORY );
		expect( warnedWhileLeaving ).toBe( false );
	} );

	it( 'discards a new member in place', async () => {
		render( <TeamMembersPage /> );
		await screen.findByRole( 'link', { name: 'Ana Ruiz' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add team member' } )
		);
		fireEvent.change( screen.getByLabelText( 'Name (required)' ), {
			target: { value: 'Sam' },
		} );
		fireEvent.click(
			screen.getByRole( 'link', { name: '← All team members' } )
		);
		await answerDiscard( 'Discard changes' );

		expect(
			screen.getByRole( 'link', { name: 'Ana Ruiz' } )
		).toBeVisible();
		expect( navigateTo ).not.toHaveBeenCalled();
	} );
} );
