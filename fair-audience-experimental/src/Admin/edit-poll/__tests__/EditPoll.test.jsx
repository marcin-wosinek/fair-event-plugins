/**
 * @jest-environment jsdom
 *
 * Component tests for the notices of the poll editor (#2825): a poll that
 * fails to load offers a retry instead of an empty form that would create a
 * second poll, a failed save keeps the entered values, and a failed
 * statistics refresh is a warning beside the successful send.
 */
import '@testing-library/jest-dom';
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EditPoll from '../EditPoll.js';

jest.mock( '@wordpress/api-fetch' );
jest.mock( 'jspdf', () => jest.fn() );
jest.mock( 'jspdf-autotable', () => jest.fn() );

const EVENTS_PATH = '/fair-audience/v1/events';
const POLLS_PATH = '/fair-audience/v1/polls';
const POLL_PATH = `${ POLLS_PATH }/7`;
const SEND_PATH = `${ POLL_PATH }/send-invitations`;

const EVENTS = [
	{
		event_id: 3,
		title: 'Weekly class',
		participant_counts: { signed_up: 2 },
	},
];
const POLL = {
	id: 7,
	event_id: 3,
	title: 'Venue poll',
	question: 'Where do we meet?',
	status: 'active',
	options: [ { text: 'Park', order: 0 } ],
	stats: { responded: 1, sent: 2, not_sent: 0 },
};

/**
 * Answers each request with the route's next response; the last one repeats.
 *
 * @param {Object} routes Responses by "METHOD path"; an Error rejects.
 */
function mockApi( routes ) {
	const queues = Object.fromEntries(
		Object.entries( routes ).map( ( [ key, value ] ) => [
			key,
			[].concat( value ),
		] )
	);
	apiFetch.mockImplementation( ( { path, method = 'GET' } ) => {
		if ( path === EVENTS_PATH && ! queues[ `GET ${ path }` ] ) {
			return Promise.resolve( EVENTS );
		}
		const queue = queues[ `${ method } ${ path }` ];
		const response = queue.length > 1 ? queue.shift() : queue[ 0 ];
		return response instanceof Error
			? Promise.reject( response )
			: Promise.resolve( response );
	} );
}

const writes = () =>
	apiFetch.mock.calls
		.map( ( [ args ] ) => args )
		.filter( ( { method } ) => method );

const open = ( query = '' ) => {
	window.history.pushState(
		{},
		'',
		`/wp-admin/admin.php?page=fair-audience-edit-poll${ query }`
	);
	return render( <EditPoll /> );
};

const noticeWith = async ( text ) =>
	(
		await screen.findByText( text, {
			selector: '.components-notice__content',
		} )
	).closest( '.components-notice' );

const sendInvitations = async () => {
	fireEvent.click(
		await screen.findByRole( 'button', { name: 'Send Poll Invitations' } )
	);
	const dialog = screen.getByRole( 'dialog' );
	fireEvent.click(
		within( dialog ).getByRole( 'button', { name: 'Send invitations' } )
	);
	await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
};

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'EditPoll', () => {
	it( 'offers a retry, not an empty form, when the poll cannot be loaded', async () => {
		mockApi( {
			[ `GET ${ POLL_PATH }` ]: [ new Error( 'Server is down.' ), POLL ],
		} );
		open( '&poll_id=7' );

		const notice = await noticeWith( 'Server is down.' );
		expect( notice ).toHaveClass( 'is-error' );
		const heading = screen.getByRole( 'heading', { name: 'Edit Poll' } );
		expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /Create|Update/ } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Back to polls' } )
		).toHaveAttribute( 'href', 'admin.php?page=fair-audience-polls' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await screen.findByLabelText( 'Poll Title (Internal)' )
		).toHaveValue( 'Venue poll' );
		expect( heading ).toHaveFocus();
		expect( notice ).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Update Poll' } )
		).toBeInTheDocument();
		expect( writes() ).toEqual( [] );
	} );

	it( 'names what is missing when a new poll has no events to choose from', async () => {
		mockApi( { [ `GET ${ EVENTS_PATH }` ]: [ new Error( '' ), EVENTS ] } );
		open();

		await noticeWith( 'The events could not be loaded.' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await screen.findByRole( 'button', { name: 'Create Poll' } )
		).toBeInTheDocument();
	} );

	it( 'keeps the entered values after a failed save and saves on retry', async () => {
		mockApi( {
			[ `GET ${ POLL_PATH }` ]: POLL,
			[ `PUT ${ POLL_PATH }` ]: [
				new Error( 'Could not save.' ),
				// Stays pending: jsdom cannot follow the redirect to the list.
				{ then: () => {} },
			],
		} );
		open( '&poll_id=7' );

		const title = await screen.findByLabelText( 'Poll Title (Internal)' );
		fireEvent.change( title, { target: { value: 'New title' } } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Update Poll' } )
		);

		const notice = await noticeWith( 'Could not save.' );
		expect( notice ).toHaveClass( 'is-error' );
		expect( title ).toHaveValue( 'New title' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Update Poll' } )
		);
		await waitFor( () => expect( writes() ).toHaveLength( 2 ) );
		expect( notice ).not.toBeInTheDocument();
		expect( writes()[ 1 ] ).toEqual( {
			path: POLL_PATH,
			method: 'PUT',
			data: expect.objectContaining( {
				event_id: 3,
				title: 'New title',
				question: 'Where do we meet?',
			} ),
		} );
	} );

	it( 'reports a failed statistics refresh as a warning beside the send result', async () => {
		mockApi( {
			[ `GET ${ POLL_PATH }` ]: [ POLL, new Error( 'Timeout' ) ],
			[ `POST ${ SEND_PATH }` ]: { sent_count: 2, failed: [] },
		} );
		open( '&poll_id=7' );
		await sendInvitations();

		const warning = await noticeWith(
			'Invitations were sent, but the statistics could not be refreshed. Reload the page to see them.'
		);
		expect( warning ).toHaveClass( 'is-warning' );
		const result = document.querySelector(
			'.components-notice.is-success'
		);
		expect( result ).toHaveTextContent(
			'Invitations sent to 2 participants'
		);
		expect(
			document.querySelector( '.components-notice.is-error' )
		).toBeNull();
	} );

	it( 'warns when some invitations could not be sent', async () => {
		mockApi( {
			[ `GET ${ POLL_PATH }` ]: POLL,
			[ `POST ${ SEND_PATH }` ]: {
				sent_count: 1,
				failed: [
					{
						name: 'Ana Ruiz',
						email: 'ana@example.test',
						reason: 'Mailbox full',
					},
				],
			},
		} );
		open( '&poll_id=7' );
		await sendInvitations();

		await waitFor( () =>
			expect(
				document.querySelector( '.components-notice.is-warning' )
			).toHaveTextContent( 'Ana Ruiz (ana@example.test): Mailbox full' )
		);
	} );
} );
