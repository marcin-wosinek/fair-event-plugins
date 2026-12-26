/**
 * Component tests for the budgets list: "View" links (#1290), deleting, and
 * archiving and reactivating (#2884).
 *
 * The entries screen moved to fair-finance; these links used to point at the
 * retired `fair-payments-connector-entries` slug and 404'd. Pins the hrefs to
 * the live `fair-finance-entries` slug for both a specific budget and the
 * unbudgeted ("none") row.
 */
import '@testing-library/jest-dom';
import {
	act,
	cleanup,
	render,
	screen,
	fireEvent,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import BudgetsApp from '../BudgetsApp.js';

jest.mock( '@wordpress/api-fetch' );

const BUDGETS = [ { id: 7, name: 'Venue', description: '' } ];

const STATS = {
	7: {
		total_cost: 100,
		total_income: 0,
		balance: -100,
		total_count: 1,
	},
	unbudgeted: {
		total_cost: 0,
		total_income: 50,
		balance: 50,
		cost_count: 0,
		income_count: 1,
		total_count: 1,
	},
};

beforeAll( () => {
	// jsdom has no CSS.supports, which the row actions menu asks for.
	window.CSS = { ...window.CSS, supports: () => false };
} );

/** Open a budget's overflow menu, which holds Delete. */
const openMenu = async ( name ) =>
	fireEvent.click(
		await screen.findByRole( 'button', {
			name: `More actions for “${ name }”`,
		} )
	);

beforeEach( () => {
	apiFetch.mockImplementation( ( { path } ) => {
		if ( path === '/fair-finance/v1/budgets' ) {
			return Promise.resolve( BUDGETS );
		}
		if ( path === '/fair-finance/v1/budgets/stats' ) {
			return Promise.resolve( STATS );
		}
		return Promise.resolve( {} );
	} );
} );

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'BudgetsApp — view entries links', () => {
	it( 'links a budget row to its filtered entries on the live fair-finance slug', async () => {
		render( <BudgetsApp /> );

		const links = await screen.findAllByRole( 'link', { name: 'View' } );
		const budgetLink = links.find(
			( l ) =>
				l.getAttribute( 'href' ) ===
				'admin.php?page=fair-finance-entries&budget_id=7'
		);
		expect( budgetLink ).toBeInTheDocument();
	} );

	it( 'links the unbudgeted row to entries filtered to budget_id=none', async () => {
		render( <BudgetsApp /> );

		const links = await screen.findAllByRole( 'link', { name: 'View' } );
		const unbudgetedLink = links.find(
			( l ) =>
				l.getAttribute( 'href' ) ===
				'admin.php?page=fair-finance-entries&budget_id=none'
		);
		expect( unbudgetedLink ).toBeInTheDocument();
	} );
} );

describe( 'BudgetsApp — deleting a budget', () => {
	const deleteCalls = () =>
		apiFetch.mock.calls.filter(
			( [ options ] ) => options.method === 'DELETE'
		);

	const openDelete = async () => {
		render( <BudgetsApp /> );
		await openMenu( 'Venue' );
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: 'Delete' } )
		);
		return screen.getByRole( 'dialog', { name: 'Delete budget — Venue' } );
	};

	it( 'names the budget and its entries, and cancelling sends nothing', async () => {
		const dialog = await openDelete();

		expect(
			within( dialog ).getByText(
				'Its 1 financial entry is kept and moves to Unbudgeted.'
			)
		).toBeInTheDocument();

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 0 );
	} );

	it( 'keeps the dialog open on failure and retries', async () => {
		let attempts = 0;
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( method === 'DELETE' ) {
				attempts++;
				return attempts === 1
					? Promise.reject( { message: 'Failed to delete budget.' } )
					: Promise.resolve( { deleted: true } );
			}
			if ( path === '/fair-finance/v1/budgets' ) {
				return Promise.resolve( BUDGETS );
			}
			return Promise.resolve( STATS );
		} );
		const dialog = await openDelete();
		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Delete budget',
		} );

		await act( async () => fireEvent.click( confirm ) );

		expect(
			within( dialog ).getByText( 'Failed to delete budget.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();

		await act( async () => fireEvent.click( confirm ) );

		expect( deleteCalls() ).toHaveLength( 2 );
		expect( deleteCalls()[ 1 ][ 0 ].path ).toBe(
			'/fair-finance/v1/budgets/7'
		);
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect(
			await screen.findByText( 'Budget “Venue” deleted.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );

describe( 'BudgetsApp — archiving and reactivating (#2884)', () => {
	const VENUE = { id: 7, name: 'Venue', description: '', is_active: true };
	const RESERVE = {
		id: 8,
		name: 'Reserve',
		description: '',
		is_active: true,
	};
	const OLD = { id: 9, name: 'Autumn', description: '', is_active: false };
	const stat = ( balance ) => ( {
		total_income: 300,
		total_cost: 300 - balance,
		balance,
		total_count: 2,
	} );

	let budgets;
	let balances;
	let onPost;

	beforeEach( () => {
		budgets = [ OLD, RESERVE, VENUE ];
		balances = { 7: stat( 120.5 ), 8: stat( 10 ), 9: stat( 40 ) };
		onPost = () => Promise.resolve( {} );
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( method === 'POST' ) {
				return onPost();
			}
			return Promise.resolve(
				path === '/fair-finance/v1/budgets' ? budgets : balances
			);
		} );
	} );

	const posts = () =>
		apiFetch.mock.calls
			.map( ( [ options ] ) => options )
			.filter( ( { method } ) => method === 'POST' );
	const loads = () =>
		apiFetch.mock.calls.filter(
			( [ { path } ] ) => path === '/fair-finance/v1/budgets/stats'
		).length;
	const row = ( name ) => screen.getByText( name ).closest( 'tr' );
	const openArchive = async ( name = 'Venue' ) => {
		render( <BudgetsApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: `Archive “${ name }”` } )
		);
		return screen.getByRole( 'dialog', {
			name: `Archive budget — ${ name }`,
		} );
	};
	const confirm = ( dialog ) =>
		within( dialog ).getByRole( 'button', { name: 'Archive budget' } );
	const chooseTransfer = ( dialog, label, value ) => {
		fireEvent.click(
			within( dialog ).getByLabelText(
				'Transfer it to another active budget'
			)
		);
		if ( value ) {
			fireEvent.change( within( dialog ).getByLabelText( label ), {
				target: { value },
			} );
		}
	};

	it( 'lists active budgets first and archived ones with status, statistics and links', async () => {
		render( <BudgetsApp /> );
		await screen.findByText( 'Venue' );

		const names = screen
			.getAllByRole( 'row' )
			.map( ( item ) => item.querySelector( 'td strong' )?.textContent )
			.filter( Boolean );
		expect( names ).toEqual( [ 'Reserve', 'Venue', 'Autumn' ] );

		const archived = within( row( 'Autumn' ) );
		expect( archived.getByText( 'Archived' ) ).toBeInTheDocument();
		expect( archived.getByText( '€40.00' ) ).toBeInTheDocument();
		expect( archived.getByText( /Income: €300.00/ ) ).toBeInTheDocument();
		expect(
			archived.getByRole( 'link', { name: 'View' } )
		).toHaveAttribute(
			'href',
			'admin.php?page=fair-finance-entries&budget_id=9'
		);
		expect(
			archived.queryByRole( 'button', { name: /^Archive/ } )
		).not.toBeInTheDocument();
		expect(
			within( row( 'Venue' ) ).queryByText( 'Archived' )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the balance by default', async () => {
		const dialog = await openArchive();
		expect( within( dialog ).getByText( '€120.50' ) ).toBeInTheDocument();
		expect(
			within( dialog ).getByLabelText( 'Keep it in the archived budget' )
		).toBeChecked();

		await act( async () => fireEvent.click( confirm( dialog ) ) );

		expect( posts() ).toEqual( [
			expect.objectContaining( {
				path: '/fair-finance/v1/budgets/7/archive',
				data: { balance: 120.5, target_budget_id: null },
			} ),
		] );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( 'Budget “Venue” archived.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect( loads() ).toBe( 2 );
	} );

	it( 'sends nothing when cancelled', async () => {
		const dialog = await openArchive();
		chooseTransfer( dialog, 'Budget that receives it', '8' );
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( posts() ).toHaveLength( 0 );
	} );

	it.each( [
		[
			'surplus',
			120.5,
			'Budget that receives it',
			'€120.50 moves from “Venue” to “Reserve”.',
		],
		[
			'deficit',
			-75,
			'Budget that covers it',
			'€75.00 moves from “Reserve” to “Venue”.',
		],
	] )(
		'transfers a %s to an active budget only once one is chosen',
		async ( kind, balance, label, direction ) => {
			balances[ 7 ] = stat( balance );
			const dialog = await openArchive();
			chooseTransfer( dialog );
			expect( confirm( dialog ) ).toBeDisabled();

			const select = within( dialog ).getByLabelText( label );
			expect(
				Array.from( select.options ).map( ( option ) => option.text )
			).toEqual( [ '-- Select Budget --', 'Reserve' ] );
			fireEvent.change( select, { target: { value: '8' } } );
			expect(
				within( dialog ).getByText( direction )
			).toBeInTheDocument();

			await act( async () => fireEvent.click( confirm( dialog ) ) );
			expect( posts()[ 0 ].data ).toEqual( {
				balance,
				target_budget_id: 8,
			} );
		}
	);

	it( 'offers no transfer for a zero balance or without another active budget', async () => {
		balances[ 7 ] = stat( 0 );
		const dialog = await openArchive();
		expect(
			within( dialog ).queryByRole( 'radio' )
		).not.toBeInTheDocument();
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);
		cleanup();

		balances[ 7 ] = stat( 5 );
		budgets = [ OLD, VENUE ];
		const alone = await openArchive();
		expect(
			within( alone ).queryByRole( 'radio' )
		).not.toBeInTheDocument();
		expect(
			within( alone ).getByText( /there is no other active budget/ )
		).toBeInTheDocument();
		expect( confirm( alone ) ).toBeEnabled();
	} );

	it( 'blocks a second submission and dismissal while pending', async () => {
		let finish;
		onPost = () =>
			new Promise( ( resolve ) => {
				finish = resolve;
			} );
		const dialog = await openArchive();
		fireEvent.click( confirm( dialog ) );
		const busy = within( dialog ).getByRole( 'button', {
			name: 'Archiving…',
		} );
		fireEvent.click( busy );
		expect( posts() ).toHaveLength( 1 );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		await act( async () => finish( {} ) );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the choices after a failure', async () => {
		onPost = () => Promise.reject( { message: 'Server exploded.' } );
		const dialog = await openArchive();
		chooseTransfer( dialog, 'Budget that receives it', '8' );
		await act( async () => fireEvent.click( confirm( dialog ) ) );

		expect(
			within( dialog ).getByText( 'Server exploded.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			within( dialog ).getByLabelText( 'Budget that receives it' )
		).toHaveValue( '8' );

		onPost = () => Promise.resolve( {} );
		await act( async () => fireEvent.click( confirm( dialog ) ) );
		expect( posts()[ 1 ].data ).toEqual( {
			balance: 120.5,
			target_budget_id: 8,
		} );
	} );

	it( 'shows a balance that changed and archives only after a new confirmation', async () => {
		const message = 'The balance changed since you opened this dialog.';
		onPost = () =>
			Promise.reject( { message, data: { status: 409, balance: -20 } } );
		const dialog = await openArchive();
		chooseTransfer( dialog, 'Budget that receives it', '8' );
		await act( async () => fireEvent.click( confirm( dialog ) ) );

		expect( posts() ).toHaveLength( 1 );
		expect( within( dialog ).getByText( '-€20.00' ) ).toBeInTheDocument();
		expect(
			within( dialog ).getByText(
				'€20.00 moves from “Reserve” to “Venue”.'
			)
		).toBeInTheDocument();

		onPost = () => Promise.resolve( {} );
		await act( async () => fireEvent.click( confirm( dialog ) ) );
		expect( posts()[ 1 ].data ).toEqual( {
			balance: -20,
			target_budget_id: 8,
		} );
	} );

	it( 'reactivates an archived budget, and reports a failure', async () => {
		onPost = () => Promise.reject( { message: 'Not now.' } );
		render( <BudgetsApp /> );
		const reactivate = await screen.findByRole( 'button', {
			name: 'Reactivate “Autumn”',
		} );
		await act( async () => fireEvent.click( reactivate ) );
		expect(
			screen.getByText( 'Not now.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();

		onPost = () => {
			budgets = [ { ...OLD, is_active: true }, RESERVE, VENUE ];
			return Promise.resolve( budgets[ 0 ] );
		};
		await act( async () => fireEvent.click( reactivate ) );
		expect( posts()[ 1 ].path ).toBe(
			'/fair-finance/v1/budgets/9/reactivate'
		);
		expect(
			screen.getByRole( 'button', { name: 'Archive “Autumn”' } )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Budget “Autumn” reactivated.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );
