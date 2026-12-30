/**
 * @jest-environment jsdom
 *
 * The pending-cleanup view of the participants list (#2943): what is
 * pending and how to finish it, retrying, raising a deletion to
 * anonymization, and reviewing profiles that only look anonymized.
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
import ParticipantCleanup from '../ParticipantCleanup.js';

jest.mock( '@wordpress/api-fetch' );

const PATH = '/fair-audience/v1/participant-cleanup';
const PLUGINS = {
	'fair-events': { name: 'Fair Events', state: 'active' },
	'fair-form': { name: 'Fair Form', state: 'inactive' },
	'fair-payments-connector': {
		name: 'Fair Payments Connector',
		state: 'outdated',
	},
	'fair-finance': { name: 'Fair Finance', state: 'missing' },
};
const job = ( id, plugin, fields = {} ) => ( {
	id,
	participant_id: 12,
	plugin,
	action: 'delete',
	status: 'waiting',
	created_at: '2026-01-02 10:00:00',
	attempted_at: null,
	...fields,
} );
const list = ( items ) => ( { total: items.length, items, plugins: PLUGINS } );
const PENDING = list( [
	job( 1, 'fair-events', { status: 'failed' } ),
	job( 2, 'fair-form', { action: 'delete_responses' } ),
	job( 3, 'fair-payments-connector' ),
	job( 4, 'fair-finance' ),
] );

let answers;
const posts = () =>
	apiFetch.mock.calls
		.map( ( [ options ] ) => options )
		.filter( ( options ) => options.method === 'POST' );

async function open() {
	render(
		<ParticipantCleanup refreshKey={ 0 } onAnonymized={ jest.fn() } />
	);
	await act( async () => {
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Data cleanup' } )
		);
	} );
	return screen.getByRole( 'dialog', { name: 'Data cleanup' } );
}

beforeEach( () => {
	answers = {
		[ PATH ]: PENDING,
		[ `${ PATH }/legacy-profiles` ]: { items: [] },
	};
	apiFetch.mockReset();
	apiFetch.mockImplementation( ( { path } ) => {
		const answer = answers[ path ];
		return answer instanceof Error || answer?.reject
			? Promise.reject( answer )
			: Promise.resolve( answer );
	} );
} );

describe( 'ParticipantCleanup', () => {
	it( 'warns on the list only while something is pending', async () => {
		const warning = /4 cleanups of deleted profiles are still pending/;
		const { unmount } = render(
			<ParticipantCleanup refreshKey={ 0 } onAnonymized={ jest.fn() } />
		);
		// The notice text is also announced, so it can be present twice.
		expect( ( await screen.findAllByText( warning ) ).length ).toBeTruthy();
		unmount();

		answers[ PATH ] = list( [] );
		const dialog = await open();
		expect( dialog ).toHaveTextContent( 'Nothing is pending' );
	} );

	it( 'says for each plugin what is pending and how to finish it', async () => {
		const dialog = await open();
		const rows = within(
			within( dialog ).getByRole( 'group', { name: 'Profile #12' } )
		).getAllByRole( 'listitem' );

		expect( rows[ 0 ] ).toHaveTextContent( 'The last attempt failed.' );
		expect( rows[ 1 ] ).toHaveTextContent(
			'Erase the linked form responses'
		);
		expect( rows[ 1 ] ).toHaveTextContent( 'Activate Fair Form' );
		expect( rows[ 2 ] ).toHaveTextContent(
			'Update Fair Payments Connector'
		);
		expect( rows[ 3 ] ).toHaveTextContent(
			'Install and activate Fair Finance again'
		);
	} );

	it( 'retries once however often it is clicked, and shows what is left', async () => {
		let finish;
		const dialog = await open();
		apiFetch.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finish = resolve;
				} )
		);
		const button = within( dialog ).getByRole( 'button', {
			name: 'Try again now',
		} );
		fireEvent.click( button );
		fireEvent.click( button );
		expect( posts() ).toEqual( [
			expect.objectContaining( { path: `${ PATH }/retry` } ),
		] );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		// Nothing closes the popup while the result is unknown.
		fireEvent.keyDown( dialog, { key: 'Escape', code: 'Escape' } );
		expect( dialog ).toBeInTheDocument();

		await act( async () => finish( list( [ job( 4, 'fair-finance' ) ] ) ) );
		expect( dialog ).toHaveTextContent( '1 cleanup is still pending.' );
	} );

	it( 'keeps the list and shows the reason when a retry fails', async () => {
		const dialog = await open();
		answers[ `${ PATH }/retry` ] = {
			reject: true,
			message: 'Database is busy.',
		};
		await act( async () => {
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Try again now',
				} )
			);
		} );
		expect( dialog ).toHaveTextContent( 'Database is busy.' );
		expect(
			within( dialog ).getByRole( 'group', { name: 'Profile #12' } )
		).toBeInTheDocument();
	} );

	it( 'anonymizes the remaining records only after confirmation', async () => {
		const dialog = await open();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Anonymize remaining records…',
			} )
		);
		expect( dialog ).toHaveTextContent(
			'Records that were already detached can no longer be found'
		);
		expect( posts() ).toEqual( [] );

		answers[ `${ PATH }/12/anonymize` ] = list( [] );
		await act( async () => {
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Anonymize remaining records',
				} )
			);
		} );
		expect( dialog ).toHaveTextContent( 'Every cleanup is finished.' );
	} );

	it( 'keeps focus in the popup when the used button disappears', async () => {
		const dialog = await open();
		const trigger = () =>
			within( dialog ).getByRole( 'button', {
				name: 'Anonymize remaining records…',
			} );
		trigger().focus();
		fireEvent.click( trigger() );
		expect(
			within( dialog ).getByRole( 'group', {
				name: 'Confirm anonymization',
			} )
		).toHaveFocus();
		const cancel = within( dialog ).getByRole( 'button', {
			name: 'Cancel',
		} );
		cancel.focus();
		fireEvent.click( cancel );
		expect( trigger() ).toHaveFocus();

		answers[ `${ PATH }/retry` ] = list( [] );
		const retry = within( dialog ).getByRole( 'button', {
			name: 'Try again now',
		} );
		retry.focus();
		await act( async () => {
			fireEvent.click( retry );
		} );
		expect( retry ).not.toBeInTheDocument();
		expect( dialog ).toContainElement( document.activeElement );
	} );

	it( 'reviews a possibly anonymized profile, and lists it again when it changed', async () => {
		answers[ PATH ] = list( [] );
		answers[ `${ PATH }/legacy-profiles` ] = {
			items: [
				{
					id: 7,
					records: { 'fair-events': 'linked', 'fair-form': 'linked' },
				},
			],
		};
		answers[ `${ PATH }/legacy-profiles/7` ] = {
			reject: true,
			code: 'legacy_profile_changed',
			message: 'Review it again.',
		};
		const dialog = await open();
		const profile = await within( dialog ).findByRole( 'group', {
			name: 'Profile #7',
		} );
		expect( profile ).toHaveTextContent(
			'Still has records in: Fair Events, Fair Form.'
		);

		fireEvent.click(
			within( profile ).getByRole( 'button', {
				name: 'Anonymize Profile #7…',
			} )
		);
		fireEvent.click(
			within( profile ).getByRole( 'button', {
				name: 'Anonymize profile',
			} )
		);
		await waitFor( () =>
			expect( dialog ).toHaveTextContent( 'Review it again.' )
		);
		expect( posts() ).toEqual( [
			expect.objectContaining( {
				path: `${ PATH }/legacy-profiles/7`,
				data: { records: [ 'fair-events', 'fair-form' ] },
			} ),
		] );
		expect(
			apiFetch.mock.calls.filter(
				( [ { path } ] ) => path === `${ PATH }/legacy-profiles`
			)
		).toHaveLength( 2 );
	} );
} );
