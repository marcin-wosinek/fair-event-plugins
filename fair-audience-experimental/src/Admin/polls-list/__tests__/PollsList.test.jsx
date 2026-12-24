/**
 * @jest-environment jsdom
 *
 * Component tests for the Polls list on DataViews (#2833): columns and server
 * order, row actions, the delete confirmation with its focus handling, and
 * the loading, empty and error states.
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
import apiFetch from '@wordpress/api-fetch';
import PollsList from '../PollsList.js';

jest.mock( '@wordpress/api-fetch' );

const LONG_QUESTION = `${ 'q'.repeat( 100 ) }END`;

const POLLS = [
	{
		id: 9,
		title: 'Zebra poll',
		question: LONG_QUESTION,
		status: 'draft',
		created_at: '2026-10-03 10:00:00',
	},
	{
		id: 4,
		title: 'Alpha poll',
		question: 'Which venue?',
		status: 'active',
		created_at: '2026-10-02 10:00:00',
	},
	{
		id: 7,
		title: 'Middle poll',
		question: 'Again?',
		status: 'closed',
		created_at: '2026-10-01 10:00:00',
	},
];

const EMPTY_MESSAGE = 'No polls found. Create your first poll to get started.';

let lists;
let deletes;

/** Queue the answers to list requests, and to deletions. */
function answer( { list, remove = [] } ) {
	lists = [ ...list ];
	deletes = [ ...remove ];
	apiFetch.mockImplementation( ( { method } ) => {
		const next = method === 'DELETE' ? deletes.shift() : lists.shift();
		return next instanceof Error
			? Promise.reject( next )
			: Promise.resolve( next );
	} );
}

const deleteCalls = () =>
	apiFetch.mock.calls.filter( ( [ { method } ] ) => method === 'DELETE' );

const rowOf = ( title ) => screen.getByText( title ).closest( 'tr' );

const actionsButton = ( title ) =>
	within( rowOf( title ) ).getByRole( 'button', { name: 'Actions' } );

async function openDelete( title ) {
	await act( async () => {
		fireEvent.click( actionsButton( title ) );
	} );
	const item = await screen.findByRole( 'menuitem', { name: 'Delete' } );
	await act( async () => {
		fireEvent.click( item );
	} );
	return screen.findByRole( 'dialog', { name: `Delete poll — ${ title }` } );
}

async function clickIn( container, name ) {
	await act( async () => {
		fireEvent.click( within( container ).getByRole( 'button', { name } ) );
	} );
}

beforeEach( () => {
	apiFetch.mockReset();
} );

test( 'shows every poll in server order with its four fields', async () => {
	answer( { list: [ POLLS ] } );
	render( <PollsList /> );

	expect( screen.getByRole( 'status' ) ).toHaveTextContent(
		'Loading polls…'
	);
	expect( screen.queryByText( EMPTY_MESSAGE ) ).not.toBeInTheDocument();

	await screen.findByText( 'Zebra poll' );
	const rows = screen.getAllByRole( 'row' ).slice( 1 );
	expect( rows ).toHaveLength( 3 );
	[ 'Zebra poll', 'Alpha poll', 'Middle poll' ].forEach( ( title, i ) =>
		expect( rows[ i ] ).toHaveTextContent( title )
	);
	[ 'Draft', 'Active', 'Closed' ].forEach( ( status, i ) =>
		expect( rows[ i ] ).toHaveTextContent( status )
	);
	expect( rows[ 0 ] ).toHaveTextContent( `${ 'q'.repeat( 100 ) }...` );
	expect( rows[ 0 ] ).not.toHaveTextContent( 'END' );
	expect( rows[ 1 ] ).toHaveTextContent(
		new Date( POLLS[ 1 ].created_at ).toLocaleDateString()
	);

	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/fair-audience/v1/polls',
	} );
} );

test( 'offers Add New and a visible Edit per row, and no bulk selection', async () => {
	answer( { list: [ POLLS ] } );
	render( <PollsList /> );
	await screen.findByText( 'Zebra poll' );

	expect( screen.getByRole( 'link', { name: 'Add New' } ) ).toHaveAttribute(
		'href',
		'admin.php?page=fair-audience-edit-poll'
	);
	expect( screen.getAllByRole( 'button', { name: 'Edit' } ) ).toHaveLength(
		3
	);
	expect( screen.queryByRole( 'checkbox' ) ).not.toBeInTheDocument();
} );

test( 'cancelling a deletion sends nothing and returns focus to the row', async () => {
	answer( { list: [ POLLS ] } );
	render( <PollsList /> );
	await screen.findByText( 'Zebra poll' );

	const dialog = await openDelete( 'Zebra poll' );
	expect( dialog ).toHaveTextContent( LONG_QUESTION );
	expect( dialog ).toHaveTextContent(
		'Invitation links already sent stop working'
	);
	await clickIn( dialog, 'Cancel' );

	await waitFor( () =>
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
	);
	expect( actionsButton( 'Zebra poll' ) ).toHaveFocus();
	expect( deleteCalls() ).toHaveLength( 0 );
} );

test( 'a failed deletion stays in the dialog, and a retry removes the poll', async () => {
	answer( {
		list: [ POLLS, POLLS.slice( 1 ) ],
		remove: [ new Error( 'Server is busy.' ), { deleted: true } ],
	} );
	render( <PollsList /> );
	await screen.findByText( 'Zebra poll' );

	const dialog = await openDelete( 'Zebra poll' );
	await clickIn( dialog, 'Delete poll' );
	expect(
		within( dialog ).getByText( 'Server is busy.', {
			selector: '.components-notice__content',
		} )
	).toBeInTheDocument();
	expect( screen.getByText( 'Zebra poll' ) ).toBeInTheDocument();

	await clickIn( dialog, 'Delete poll' );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
	);
	expect( screen.queryByText( 'Zebra poll' ) ).not.toBeInTheDocument();
	expect(
		screen.getByText( 'Poll “Zebra poll” deleted.', {
			selector: '.components-notice__content',
		} )
	).toBeInTheDocument();
	expect( screen.getByRole( 'link', { name: 'Add New' } ) ).toHaveFocus();
	expect( deleteCalls() ).toHaveLength( 2 );
	expect( deleteCalls()[ 1 ][ 0 ].path ).toBe( '/fair-audience/v1/polls/9' );
} );

test( 'a failed refresh keeps the remaining polls and can be retried', async () => {
	answer( {
		list: [ POLLS, new Error( 'Refresh failed.' ), [ POLLS[ 1 ] ] ],
		remove: [ { deleted: true } ],
	} );
	render( <PollsList /> );
	await screen.findByText( 'Zebra poll' );

	await clickIn( await openDelete( 'Zebra poll' ), 'Delete poll' );
	await screen.findByText( 'Refresh failed.', {
		selector: '.components-notice__content',
	} );
	expect( screen.queryByText( 'Zebra poll' ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Alpha poll' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Middle poll' ) ).toBeInTheDocument();

	await clickIn( document.body, 'Try again' );
	await waitFor( () =>
		expect( screen.queryByText( 'Middle poll' ) ).not.toBeInTheDocument()
	);
	expect( screen.getByText( 'Alpha poll' ) ).toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Try again' } )
	).not.toBeInTheDocument();
} );

test( 'a failed first load never claims there are no polls', async () => {
	answer( { list: [ new Error( 'No connection.' ), [] ] } );
	render( <PollsList /> );
	await screen.findByText( 'No connection.', {
		selector: '.components-notice__content',
	} );
	expect( screen.queryByText( EMPTY_MESSAGE ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'table' ) ).not.toBeInTheDocument();

	await clickIn( document.body, 'Try again' );
	expect( await screen.findByText( EMPTY_MESSAGE ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Add New' } )
	).toBeInTheDocument();
} );
