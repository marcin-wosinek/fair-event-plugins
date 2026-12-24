/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import MatchModal from '../MatchModal.js';
import { IN_NOTICE } from './helpers/tagRetry.js';

jest.mock( '@wordpress/api-fetch' );

const ENTRY = {
	id: 5,
	amount: 40,
	entry_type: 'income',
	entry_date: '2026-06-01',
	description: 'Ticket payout',
};

const TRANSACTION = {
	id: 12,
	amount: 40,
	currency: 'EUR',
	created_at: '2026-06-01 10:00:00',
	description: 'Workshop ticket',
	mollie_payment_id: 'tr_test12',
};

const renderModal = async () => {
	const callbacks = { onMatch: jest.fn(), onCancel: jest.fn() };
	await act( async () => {
		render( <MatchModal entry={ ENTRY } { ...callbacks } /> );
	} );
	return callbacks;
};

const click = ( name ) =>
	act( async () => {
		fireEvent.click( screen.getByRole( 'button', { name } ) );
	} );

const searchField = () => screen.getByRole( 'searchbox', { name: 'Search' } );

const expectError = ( message ) =>
	expect(
		screen.getByText( message, IN_NOTICE ).closest( '.components-notice' )
	).toHaveClass( 'is-error' );

const expectNoNotice = () =>
	expect(
		document.querySelector( '.components-notice' )
	).not.toBeInTheDocument();

describe( 'MatchModal errors', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'reports a failed load and recovers with a search', async () => {
		apiFetch
			.mockRejectedValueOnce( {} )
			.mockResolvedValueOnce( [ TRANSACTION ] );
		await renderModal();

		expectError( 'Failed to load transactions.' );

		await click( 'Search' );

		expectNoNotice();
		expect( screen.getByText( 'Workshop ticket' ) ).toBeInTheDocument();
	} );

	it( 'keeps the search term after a failed search and retries it', async () => {
		apiFetch
			.mockResolvedValueOnce( [] )
			.mockRejectedValueOnce( { message: 'Search unavailable.' } )
			.mockResolvedValueOnce( [ TRANSACTION ] );
		await renderModal();
		fireEvent.change( searchField(), { target: { value: 'ticket' } } );

		await click( 'Search' );

		expectError( 'Search unavailable.' );
		expect( searchField() ).toHaveValue( 'ticket' );

		await click( 'Search' );

		expectNoNotice();
		expect( screen.getByText( 'Workshop ticket' ) ).toBeInTheDocument();
		expect( apiFetch.mock.calls[ 2 ][ 0 ].path ).toContain(
			'search=ticket'
		);
	} );

	it( 'keeps the dialog and transactions after a failed match and retries', async () => {
		apiFetch
			.mockResolvedValueOnce( [ TRANSACTION ] )
			.mockRejectedValueOnce( { message: 'Already matched.' } )
			.mockResolvedValueOnce( {} );
		const { onMatch, onCancel } = await renderModal();

		await click( 'Match' );

		expectError( 'Already matched.' );
		expect( screen.getByText( 'Workshop ticket' ) ).toBeInTheDocument();
		expect( onMatch ).not.toHaveBeenCalled();
		expect( onCancel ).not.toHaveBeenCalled();

		await click( 'Match' );

		expectNoNotice();
		expect( onMatch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-finance/v1/financial-entries/5/match',
			method: 'POST',
			data: { transaction_id: 12, transaction_ids: [ 12 ] },
		} );
	} );
} );

describe( 'MatchModal search', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'searches only when submitted, always within the entry amount', async () => {
		apiFetch.mockResolvedValue( [ TRANSACTION ] );
		await renderModal();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		fireEvent.change( searchField(), { target: { value: 'ticket' } } );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		await click( 'Search' );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-finance/v1/transactions/search?search=ticket&amount=40',
		} );

		// Clearing prepares the next submission and keeps the results.
		await click( 'Reset search' );
		expect( searchField() ).toHaveValue( '' );
		expect( searchField() ).toHaveFocus();
		expect( screen.getByText( 'Workshop ticket' ) ).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );

		await click( 'Search' );
		expect( apiFetch ).toHaveBeenCalledTimes( 3 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-finance/v1/transactions/search?amount=40',
		} );
	} );
} );
