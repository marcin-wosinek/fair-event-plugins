/**
 * @jest-environment jsdom
 *
 * Component tests for the Connected Sites DataViews list (#2832): its states,
 * rows, pending actions and focus.
 */
import '@testing-library/jest-dom';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import ConnectedSitesApp from '../ConnectedSitesApp.js';

jest.mock( '@wordpress/api-fetch' );

const SITES_PATH = '/fair-payments-connector/v1/admin/connected-sites';
const EMPTY_TEXT =
	'No connected sites yet. Add one to pull data from another site.';

const zebra = {
	id: 7,
	label: 'Zebra Studio',
	base_url: 'https://zebra.example',
	budget_id: 3,
	scopes: [ 'transactions:read', 'events:read' ],
	status: 'connected',
	enabled: true,
	last_sync_at: '2026-12-23 18:30:00',
};

const apple = {
	id: 5,
	label: 'Apple Theatre',
	base_url: 'https://apple.example',
	budget_id: null,
	scopes: [],
	status: 'unverified',
	enabled: false,
	last_sync_at: null,
};

const deferred = () => {
	const result = {};
	result.promise = new Promise( ( resolve, reject ) => {
		result.resolve = resolve;
		result.reject = reject;
	} );
	return result;
};

// `listSites` answers each list request; `change` answers every other
// connected-sites request.
const mockApi = ( { listSites, change = () => Promise.resolve( {} ) } ) =>
	apiFetch.mockImplementation( ( { path, method } ) => {
		if ( path === '/fair-finance/v1/budgets' ) {
			return Promise.resolve( [ { id: 3, name: 'Spring festival' } ] );
		}
		return path === SITES_PATH && ! method
			? listSites()
			: change( { path, method } );
	} );

const renderApp = () => act( async () => render( <ConnectedSitesApp /> ) );
const click = ( element ) => act( async () => fireEvent.click( element ) );
const rowOf = ( site ) => screen.getByText( site.label ).closest( 'tr' );
const buttonOf = ( site, name ) =>
	within( rowOf( site ) ).getByRole( 'button', { name } );
const listCalls = () =>
	apiFetch.mock.calls.filter(
		( [ { path, method } ] ) => path === SITES_PATH && ! method
	);

afterEach( () => {
	jest.clearAllMocks();
	jest.restoreAllMocks();
} );

describe( 'ConnectedSitesApp — list (#2832)', () => {
	it( 'shows every column of each site in the order of the server', async () => {
		mockApi( { listSites: () => Promise.resolve( [ zebra, apple ] ) } );
		await renderApp();

		expect(
			screen
				.getAllByRole( 'columnheader' )
				.map( ( header ) => header.textContent )
		).toEqual( [
			'Label',
			'Base URL',
			'Scopes',
			'Budget',
			'Status',
			'Enabled',
			'Last sync',
			'Actions',
		] );
		const cells = screen
			.getAllByRole( 'row' )
			.slice( 1 )
			.map( ( row ) =>
				within( row )
					.getAllByRole( 'cell' )
					.slice( 0, 7 )
					.map( ( cell ) => cell.textContent )
			);
		expect( cells ).toEqual( [
			[
				'Zebra Studio',
				'https://zebra.example',
				'transactions:read, events:read',
				'Spring festival',
				'Connected',
				'Enabled',
				'2026-12-23 18:30:00',
			],
			[
				'Apple Theatre',
				'https://apple.example',
				'—',
				'No budget',
				'Unverified',
				'Disabled',
				'Never',
			],
		] );
	} );

	it( 'offers the four row actions and no search, selection, sorting or paging', async () => {
		mockApi( { listSites: () => Promise.resolve( [ zebra ] ) } );
		await renderApp();

		expect(
			within( screen.getByRole( 'table' ) )
				.getAllByRole( 'button' )
				.map( ( button ) => button.textContent )
		).toEqual( [ 'Test', 'Edit', 'Disable', 'Remove' ] );
		expect( screen.getAllByRole( 'button' ) ).toHaveLength( 5 );
		expect( screen.queryByRole( 'searchbox' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'checkbox' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'combobox' ) ).not.toBeInTheDocument();
	} );

	it( 'puts the same actions under the label on narrow screens', async () => {
		jest.spyOn( window, 'matchMedia' ).mockReturnValue( {
			matches: true,
			addEventListener: () => {},
			removeEventListener: () => {},
		} );
		mockApi( { listSites: () => Promise.resolve( [ zebra ] ) } );
		await renderApp();

		const labelCell = screen.getByText( zebra.label ).closest( 'td' );
		expect(
			within( labelCell )
				.getAllByRole( 'button' )
				.map( ( button ) => button.textContent )
		).toEqual( [ 'Test', 'Edit', 'Disable', 'Remove' ] );
		expect(
			screen.queryByRole( 'columnheader', { name: 'Actions' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'ConnectedSitesApp — load states (#2832)', () => {
	it( 'announces the first load, then an empty list', async () => {
		const load = deferred();
		mockApi( { listSites: () => load.promise } );
		await renderApp();

		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Loading sites…'
		);
		expect( screen.queryByText( EMPTY_TEXT ) ).not.toBeInTheDocument();

		await act( async () => load.resolve( [] ) );

		expect( screen.getByText( EMPTY_TEXT ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Loading sites…' ) ).toBeNull();
		expect( screen.queryByRole( 'table' ) ).not.toBeInTheDocument();
	} );

	it( 'reports a failed first load without calling the list empty, and retries', async () => {
		const listSites = jest
			.fn()
			.mockRejectedValueOnce( { message: 'Database is away.' } )
			.mockResolvedValueOnce( [ zebra ] );
		mockApi( { listSites } );
		await renderApp();

		expect(
			screen.getByText( 'Database is away.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect( screen.queryByText( EMPTY_TEXT ) ).not.toBeInTheDocument();

		await click( screen.getByRole( 'button', { name: 'Try again' } ) );

		expect( rowOf( zebra ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Try again' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the loaded rows when a reload fails', async () => {
		const listSites = jest
			.fn()
			.mockResolvedValueOnce( [ zebra, apple ] )
			.mockRejectedValueOnce( { message: 'Database is away.' } );
		mockApi( { listSites } );
		await renderApp();

		await click( buttonOf( zebra, 'Disable' ) );

		expect(
			screen.getByRole( 'button', { name: 'Try again' } )
		).toBeInTheDocument();
		expect( rowOf( zebra ) ).toBeInTheDocument();
		expect( rowOf( apple ) ).toBeInTheDocument();
	} );
} );

describe( 'ConnectedSitesApp — row actions (#2832)', () => {
	it.each( [
		[ 'Test', 'Edit' ],
		[ 'Disable', 'Edit' ],
	] )(
		'shows only the clicked row as busy during “%s”',
		async ( action, unaffected ) => {
			const change = deferred();
			mockApi( {
				listSites: () =>
					Promise.resolve( [
						zebra,
						{ ...apple, enabled: true },
					] ),
				change: () => change.promise,
			} );
			await renderApp();
			await click( buttonOf( zebra, action ) );

			expect( buttonOf( zebra, action ) ).toHaveClass( 'is-busy' );
			expect( buttonOf( apple, action ) ).not.toHaveClass( 'is-busy' );
			// A second request waits for the first one.
			expect( buttonOf( apple, action ) ).toBeDisabled();
			expect( buttonOf( apple, unaffected ) ).toBeEnabled();

			await act( async () => change.resolve( {} ) );

			expect( buttonOf( zebra, action ) ).not.toHaveClass( 'is-busy' );
			expect( buttonOf( apple, action ) ).toBeEnabled();
		}
	);

	it( 'removes the row even when the refresh fails, and moves focus to Add Site', async () => {
		const listSites = jest
			.fn()
			.mockResolvedValueOnce( [ zebra, apple ] )
			.mockRejectedValueOnce( { message: 'Database is away.' } );
		mockApi( { listSites } );
		await renderApp();

		buttonOf( zebra, 'Remove' ).focus();
		await click( buttonOf( zebra, 'Remove' ) );
		await click( screen.getByRole( 'button', { name: 'Remove site' } ) );

		expect( screen.queryByText( zebra.label ) ).not.toBeInTheDocument();
		expect( rowOf( apple ) ).toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Add Site' } ) ).toHaveFocus();
	} );

	it( 'ignores a list answer overtaken by a newer request', async () => {
		const stale = deferred();
		const listSites = jest
			.fn()
			.mockResolvedValueOnce( [ zebra, apple ] )
			.mockReturnValueOnce( stale.promise )
			.mockResolvedValueOnce( [ apple ] );
		mockApi( { listSites } );
		await renderApp();

		await click( buttonOf( apple, 'Enable' ) );
		await click( buttonOf( zebra, 'Remove' ) );
		await click( screen.getByRole( 'button', { name: 'Remove site' } ) );
		await act( async () => stale.resolve( [ zebra, apple ] ) );

		expect( listCalls() ).toHaveLength( 3 );
		expect( screen.queryByText( zebra.label ) ).not.toBeInTheDocument();
		expect( rowOf( apple ) ).toBeInTheDocument();
	} );
} );
