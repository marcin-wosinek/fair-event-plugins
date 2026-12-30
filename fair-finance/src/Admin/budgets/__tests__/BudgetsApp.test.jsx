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

/** Open a budget's overflow menu, which holds Archive and Delete. */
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
	const OLDER = { ...OLD, id: 10, name: 'Spring' };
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
		await openMenu( name );
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: 'Archive' } )
		);
		return screen.getByRole( 'dialog', {
			name: `Archive budget — ${ name }`,
		} );
	};
	const summary = ( count = 1 ) =>
		screen.findByRole( 'button', {
			name: `Archived budgets (${ count })`,
		} );
	const expand = async ( count ) => fireEvent.click( await summary( count ) );
	const rowNames = () =>
		screen
			.getAllByRole( 'row' )
			.slice( 1 )
			.map(
				( item ) =>
					item.querySelector( 'td strong, td em, td button' )
						?.textContent || item.querySelector( 'td' ).textContent
			);
	const total = () => row( 'Total' ).textContent;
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

	it( 'keeps archived budgets collapsed below Unbudgeted, and expands them in place', async () => {
		budgets = [ OLD, OLDER, RESERVE, VENUE ];
		balances[ 9 ] = {
			total_income: 300.1,
			total_cost: 260,
			balance: 40.1,
			total_count: 2,
		};
		balances[ 10 ] = {
			total_income: 50.2,
			total_cost: 150,
			balance: -99.8,
			total_count: 2,
		};
		balances.unbudgeted = { balance: 5 };
		render( <BudgetsApp /> );

		const toggle = await summary( 2 );
		const collapsed = [
			'Reserve',
			'Venue',
			'Unbudgeted',
			'Archived budgets (2)',
			'Total',
		];
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( rowNames() ).toEqual( collapsed );

		const combined = within( toggle.closest( 'tr' ) );
		expect( combined.getByText( '-€59.70' ) ).toBeInTheDocument();
		expect( combined.getByText( /Income: €350.30/ ) ).toBeInTheDocument();
		expect( combined.getByText( /Costs: €410.00/ ) ).toBeInTheDocument();
		// 120.50 + 10 + 5 - 59.70: each budget counts once.
		expect( total() ).toContain( '€75.80' );

		fireEvent.click( toggle );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'true' );
		expect(
			document.getElementById( toggle.getAttribute( 'aria-controls' ) )
		).toContainElement( row( 'Autumn' ) );
		expect( rowNames() ).toEqual( [
			'Reserve',
			'Venue',
			'Unbudgeted',
			'Archived budgets (2)',
			'Autumn',
			'Spring',
			'Total',
		] );
		expect( total() ).toContain( '€75.80' );

		// The rest of the row toggles too.
		fireEvent.click( combined.getByText( '-€59.70' ) );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( rowNames() ).toEqual( collapsed );
	} );

	it( 'leaves the group out when no budget is archived', async () => {
		budgets = [ RESERVE, VENUE ];
		render( <BudgetsApp /> );
		await screen.findByText( 'Venue' );
		expect( rowNames() ).toEqual( [
			'Reserve',
			'Venue',
			'Unbudgeted',
			'Total',
		] );
	} );

	it( 'puts Archive above Delete, and only Delete on an archived budget', async () => {
		render( <BudgetsApp /> );
		await openMenu( 'Venue' );
		await screen.findByRole( 'menuitem', { name: 'Archive' } );
		const items = () =>
			screen
				.getAllByRole( 'menuitem' )
				.map( ( item ) => item.textContent );
		expect( items() ).toEqual( [ 'Archive', 'Delete' ] );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Archive' } ) );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );

		await expand();
		await openMenu( 'Autumn' );
		await screen.findByRole( 'menuitem', { name: 'Delete' } );
		expect( items() ).toEqual( [ 'Delete' ] );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Delete' } ) );
		expect(
			screen.getByRole( 'dialog', { name: 'Delete budget — Autumn' } )
		).toBeInTheDocument();
	} );

	it( 'shows an archived budget with status, statistics and links', async () => {
		render( <BudgetsApp /> );
		await expand();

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
			archived.getByRole( 'button', { name: 'Edit' } )
		).toBeInTheDocument();
		expect(
			within( row( 'Venue' ) ).queryByText( 'Archived' )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the balance by default', async () => {
		onPost = () => {
			budgets = [ OLD, RESERVE, { ...VENUE, is_active: false } ];
			return Promise.resolve( {} );
		};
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
		// The group takes the budget in, and focus follows it there.
		const toggle = await summary( 2 );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( toggle ).toHaveFocus();
		expect(
			within( toggle.closest( 'tr' ) ).getByText( '€160.50' )
		).toBeInTheDocument();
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
		await expand();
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
		// The choice to expand outlived the failed attempt.
		reactivate.focus();
		await act( async () => fireEvent.click( reactivate ) );
		expect( posts()[ 1 ].path ).toBe(
			'/fair-finance/v1/budgets/9/reactivate'
		);
		expect(
			screen.getByRole( 'button', {
				name: 'More actions for “Autumn”',
			} )
		).toHaveFocus();
		expect(
			screen.queryByRole( 'button', { name: /^Archived budgets/ } )
		).not.toBeInTheDocument();
		expect(
			screen.getByText( 'Budget “Autumn” reactivated.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );
