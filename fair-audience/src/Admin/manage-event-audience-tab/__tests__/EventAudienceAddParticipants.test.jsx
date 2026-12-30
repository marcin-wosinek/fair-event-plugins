/**
 * @jest-environment jsdom
 *
 * Component tests for the "Add Participants" dialog of the Audience tab
 * (#2437): candidates load when it opens, the role defaults to Signed up, a
 * resolved request closes it and refreshes the list, and a rejected one
 * reports the error and keeps the selection.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	within,
	waitFor,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventAudience from '../EventAudience.js';

jest.mock( '@wordpress/api-fetch' );

const JANE = {
	id: 1,
	participant_id: 10,
	event_date_id: 5,
	is_series_pass: false,
	participant_name: 'Jane Doe',
	name: 'Jane',
	surname: 'Doe',
	participant_email: 'jane@example.com',
	email_profile: 'marketing',
	label: 'interested',
	ticket_type_id: null,
	ticket_type_name: null,
	attended_at: null,
	created_at: '2026-01-01 10:00:00',
	payment_expires_at: null,
	ticket_option_names: [],
	ticket_option_ids: [],
	admin_comment: '',
	removal_blockers: [],
};

const PROFILES = [
	{ id: 10, name: 'Jane', surname: 'Doe', email: 'jane@example.com' },
	{ id: 11, name: 'Sam', surname: 'Lee', email: 'sam@example.com' },
	{ id: 12, name: 'Sam', surname: 'Lee', email: 'sam.lee@other.test' },
];

const isBatch = ( { path, method } ) =>
	method === 'POST' && path.endsWith( '/participants/batch' );

/**
 * @param {Function} batch Answers the batch request.
 */
function mockApi( batch ) {
	apiFetch.mockImplementation( ( request ) => {
		const { path } = request;
		if ( isBatch( request ) ) {
			return batch( request );
		}
		if ( path === '/fair-audience/v1/participants?per_page=0' ) {
			return Promise.resolve( PROFILES );
		}
		if ( path.endsWith( '/participants' ) ) {
			return Promise.resolve( [ JANE ] );
		}
		if ( path.includes( '/tickets' ) ) {
			return Promise.resolve( { options: [], ticket_types: [] } );
		}
		return Promise.resolve( [] );
	} );
}

const batchCalls = () =>
	apiFetch.mock.calls.map( ( [ request ] ) => request ).filter( isBatch );

const listLoads = () =>
	apiFetch.mock.calls.filter(
		( [ { path, method } ] ) =>
			! method && path === '/fair-audience/v1/event-dates/5/participants'
	).length;

async function openAdd() {
	render(
		<EventAudience
			eventId={ 1 }
			eventDateId={ 5 }
			audienceUrl="admin.php?page=fair-audience&event_date_id="
			eventTitle="Weekly class"
		/>
	);
	fireEvent.click(
		await screen.findByRole( 'button', { name: 'Add Participants' } )
	);
	const dialog = await screen.findByRole( 'dialog', {
		name: 'Add Participants',
	} );
	await within( dialog ).findByRole( 'searchbox', {
		name: 'Search participants',
	} );
	return dialog;
}

beforeEach( () => {
	jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
	jest.spyOn( console, 'error' ).mockImplementation( () => {} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'EventAudience — Add Participants (#2437)', () => {
	it( 'offers the people not yet in the audience, told apart by email', async () => {
		mockApi( () => Promise.resolve( { added: 1 } ) );
		const dialog = await openAdd();

		expect(
			within( dialog ).queryByText( /jane@example\.com/ )
		).not.toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam@example.com',
			} )
		).toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam.lee@other.test',
			} )
		).toBeInTheDocument();
		expect( within( dialog ).getByRole( 'combobox' ) ).toHaveValue(
			'signed_up'
		);
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Select All' } )
		).not.toBeInTheDocument();
	} );

	it( 'adds the selection with the chosen role, closes and refreshes', async () => {
		mockApi( () => Promise.resolve( { added: 1 } ) );
		const dialog = await openAdd();
		const loadsBefore = listLoads();

		fireEvent.change( within( dialog ).getByRole( 'combobox' ), {
			target: { value: 'collaborator' },
		} );
		fireEvent.click(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam.lee@other.test',
			} )
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Add 1 participant',
			} )
		);

		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( batchCalls() ).toEqual( [
			expect.objectContaining( {
				path: '/fair-audience/v1/event-dates/5/participants/batch',
				data: { participant_ids: [ 12 ], label: 'collaborator' },
			} ),
		] );
		expect( listLoads() ).toBe( loadsBefore + 1 );
	} );

	it( 'reports a rejected request and keeps the selection for a retry', async () => {
		let fails = true;
		mockApi( () =>
			fails
				? Promise.reject( { message: 'Event date not found.' } )
				: Promise.resolve( { added: 1 } )
		);
		const dialog = await openAdd();

		fireEvent.click(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam@example.com',
			} )
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Add 1 participant',
			} )
		);

		expect(
			await within( dialog ).findByText( 'Event date not found.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect( dialog ).toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam@example.com',
			} )
		).toBeChecked();

		fails = false;
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Add 1 participant',
			} )
		);

		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect(
			batchCalls().map( ( request ) => request.data.participant_ids )
		).toEqual( [ [ 11 ], [ 11 ] ] );
	} );

	it( 'starts with an empty search and selection when reopened', async () => {
		mockApi( () => Promise.resolve( { added: 1 } ) );
		let dialog = await openAdd();

		fireEvent.change(
			within( dialog ).getByRole( 'searchbox', {
				name: 'Search participants',
			} ),
			{ target: { value: 'other' } }
		);
		fireEvent.click( within( dialog ).getByRole( 'checkbox' ) );
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add Participants' } )
		);
		dialog = await screen.findByRole( 'dialog', {
			name: 'Add Participants',
		} );
		const searchBox = await within( dialog ).findByRole( 'searchbox', {
			name: 'Search participants',
		} );

		expect( searchBox ).toHaveValue( '' );
		expect( within( dialog ).getAllByRole( 'checkbox' ) ).toHaveLength( 2 );
		within( dialog )
			.getAllByRole( 'checkbox' )
			.forEach( ( box ) => expect( box ).not.toBeChecked() );
	} );

	it( 'blocks closing while the request runs', async () => {
		let answer;
		mockApi(
			() =>
				new Promise( ( resolve ) => {
					answer = resolve;
				} )
		);
		const dialog = await openAdd();
		fireEvent.click(
			within( dialog ).getByRole( 'checkbox', {
				name: 'Sam Lee sam@example.com',
			} )
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Add 1 participant',
			} )
		);

		const pending = within( dialog ).getByRole( 'button', {
			name: 'Adding…',
		} );
		expect( pending ).toBeDisabled();
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Close' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( dialog, { key: 'Escape' } );
		expect( dialog ).toBeInTheDocument();
		// A second click before the re-render sends nothing more.
		fireEvent.click( pending );
		expect( batchCalls() ).toHaveLength( 1 );

		answer( { added: 1, skipped: 0, failed: 0 } );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect(
			( await screen.findAllByText( '1 participant added.' ) ).length
		).toBeGreaterThan( 0 );
	} );

	it( 'reports a partial failure and keeps only those not added selected', async () => {
		let profiles = PROFILES;
		let rows = [ JANE ];
		apiFetch.mockImplementation( ( request ) => {
			const { path } = request;
			if ( isBatch( request ) ) {
				// Sam (11) is added; the other Sam (12) was deleted meanwhile.
				rows = [ JANE, { ...JANE, id: 2, participant_id: 11 } ];
				profiles = PROFILES.filter( ( p ) => p.id !== 12 );
				return Promise.resolve( { added: 1, skipped: 0, failed: 1 } );
			}
			if ( path === '/fair-audience/v1/participants?per_page=0' ) {
				return Promise.resolve( profiles );
			}
			if ( path.endsWith( '/participants' ) ) {
				return Promise.resolve( rows );
			}
			if ( path.includes( '/tickets' ) ) {
				return Promise.resolve( { options: [], ticket_types: [] } );
			}
			return Promise.resolve( [] );
		} );
		const dialog = await openAdd();
		within( dialog )
			.getAllByRole( 'checkbox' )
			.forEach( ( box ) => fireEvent.click( box ) );
		expect(
			within( dialog ).getByText( '2 participants selected, 2 shown' )
		).toBeInTheDocument();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Add 2 participants',
			} )
		);

		expect(
			await within( dialog ).findByText(
				'1 participant could not be added. They are still selected: try again.',
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
		expect( dialog ).toBeInTheDocument();
		await waitFor( () =>
			expect(
				within( dialog ).getByText(
					'All participants are already added to this event.'
				)
			).toBeInTheDocument()
		);
		expect( batchCalls()[ 0 ].data.participant_ids ).toEqual( [ 11, 12 ] );
	} );

	const choose = ( dialog, name ) =>
		fireEvent.click( within( dialog ).getByRole( 'checkbox', { name } ) );
	const submit = ( dialog, name = 'Add 1 participant' ) =>
		fireEvent.click( within( dialog ).getByRole( 'button', { name } ) );

	it( 'names a repeated submission by the same request, and another choice by a new one', async () => {
		mockApi( () => Promise.reject( { message: 'Connection lost.' } ) );
		const dialog = await openAdd();
		const failed = async ( times ) => {
			await waitFor( () => expect( batchCalls() ).toHaveLength( times ) );
			await within( dialog ).findByRole( 'button', { name: /^Add \d/ } );
		};

		choose( dialog, 'Sam Lee sam@example.com' );
		submit( dialog );
		await failed( 1 );
		submit( dialog );
		await failed( 2 );
		choose( dialog, 'Sam Lee sam.lee@other.test' );
		submit( dialog, 'Add 2 participants' );
		await failed( 3 );

		const [ first, second, third ] = batchCalls().map(
			( { data } ) => data.request_id
		);
		expect( first ).toMatch( /^[A-Za-z0-9_-]{16,128}$/ );
		expect( second ).toBe( first );
		expect( third ).not.toBe( first );
	} );

	it( 'asks for a reason when the date is full, and sends it as a new request', async () => {
		const message = 'Weekly class would have 3 of 2 places taken.';
		mockApi( ( { data } ) =>
			Promise.resolve(
				data.override_reason
					? { added: 1, skipped: 0, failed: 0, failures: [] }
					: {
							added: 0,
							skipped: 0,
							failed: 1,
							failures: [
								{
									participant_id: 11,
									code: 'capacity_exceeded',
									message,
								},
							],
						}
			)
		);
		const dialog = await openAdd();
		choose( dialog, 'Sam Lee sam@example.com' );
		expect(
			within( dialog ).queryByRole( 'textbox', {
				name: 'Reason for going over capacity',
			} )
		).not.toBeInTheDocument();
		submit( dialog );

		expect( await within( dialog ).findByText( message ) ).toBeVisible();
		const reason = within( dialog ).getByRole( 'textbox', {
			name: 'Reason for going over capacity',
		} );
		await waitFor( () =>
			expect(
				within( dialog ).getByRole( 'button', {
					name: 'Add 1 participant',
				} )
			).toBeDisabled()
		);
		fireEvent.change( reason, { target: { value: ' One more chair ' } } );
		submit( dialog );

		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		const [ refused, approved ] = batchCalls().map( ( { data } ) => data );
		expect( refused ).not.toHaveProperty( 'override_reason' );
		expect( approved.override_reason ).toBe( 'One more chair' );
		expect( approved.request_id ).not.toBe( refused.request_id );
	} );

	it( 'says when the participant list cannot be loaded', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === '/fair-audience/v1/participants?per_page=0' ) {
				return Promise.reject( {} );
			}
			if ( path.endsWith( '/participants' ) ) {
				return Promise.resolve( [ JANE ] );
			}
			return Promise.resolve( [] );
		} );
		render(
			<EventAudience
				eventId={ 1 }
				eventDateId={ 5 }
				audienceUrl="admin.php?page=fair-audience&event_date_id="
				eventTitle="Weekly class"
			/>
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Add Participants' } )
		);
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Add Participants',
		} );
		expect(
			await within( dialog ).findByText(
				'The participant list could not be loaded. Close this dialog and try again.',
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
		expect(
			within( dialog ).queryByText(
				'All participants are already added to this event.'
			)
		).not.toBeInTheDocument();
	} );
} );
