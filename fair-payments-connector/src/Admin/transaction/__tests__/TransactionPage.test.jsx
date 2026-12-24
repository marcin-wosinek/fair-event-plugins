/**
 * Component test for the transaction view's "Event" field (#1599).
 *
 * Mirrors the existing Participant field: search-as-you-type, save through
 * the transaction update endpoint, and a debounced, cancel/clear/error-aware
 * UI. A recurring master must never be offered as a selectable result — only
 * its individually generated occurrences.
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
import TransactionPage from '../TransactionPage.js';

jest.mock( '@wordpress/api-fetch' );

const BASE_TRANSACTION = {
	id: 42,
	mollie_payment_id: 'tr_test_42',
	post_id: null,
	post_title: '',
	user_id: null,
	user_name: '',
	participant_id: null,
	participant: null,
	amount: 12.5,
	currency: 'EUR',
	mollie_fee: null,
	application_fee: null,
	status: 'paid',
	testmode: false,
	description: '',
	redirect_url: '',
	webhook_url: '',
	checkout_url: '',
	metadata: null,
	created_at: '2026-07-01 10:00:00',
	payment_initiated_at: '',
	updated_at: '2026-07-01 10:00:00',
	line_items: [],
	event_date_id: null,
	event: null,
};

function mockApiFetch( { transaction, onUpdate, searchResults } ) {
	apiFetch.mockImplementation( ( options ) => {
		const { path, method } = options;

		if ( path.startsWith( '/fair-payments-connector/v1/transactions/' ) ) {
			if ( path.endsWith( '/log' ) ) {
				return Promise.resolve( [] );
			}
			if ( 'POST' === method ) {
				return onUpdate( options.data );
			}
			return Promise.resolve( transaction );
		}

		if ( path.startsWith( '/fair-events/v1/event-dates/all' ) ) {
			return Promise.resolve( searchResults || [] );
		}

		return Promise.reject( new Error( `Unhandled path: ${ path }` ) );
	} );
}

async function getEventRow() {
	return ( await screen.findByText( 'Event' ) ).closest( 'tr' );
}

function setTransactionId( id ) {
	window.history.pushState( {}, '', `/?transaction_id=${ id }` );
}

async function search( row, text ) {
	fireEvent.click(
		within( row ).getByRole( 'button', { name: /Add|Edit/ } )
	);
	const field = within( row ).getByRole( 'combobox', { name: 'Event' } );
	fireEvent.focus( field );
	fireEvent.change( field, { target: { value: text } } );
}

// jsdom has no layout; the suggestions scroll the active option.
beforeAll( () => {
	window.HTMLElement.prototype.scrollIntoView = jest.fn();
} );
afterAll( () => {
	delete window.HTMLElement.prototype.scrollIntoView;
} );

beforeEach( () => {
	setTransactionId( BASE_TRANSACTION.id );
} );

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'TransactionPage — Event field', () => {
	it( 'shows a "not linked" state when no event is assigned', async () => {
		mockApiFetch( { transaction: BASE_TRANSACTION } );

		render( <TransactionPage /> );

		const row = await getEventRow();
		expect( within( row ).getByText( '-' ) ).toBeInTheDocument();
	} );

	it( "renders the linked event's title, date, and manage link", async () => {
		const transaction = {
			...BASE_TRANSACTION,
			event_date_id: 7,
			event: {
				id: 7,
				title: 'Spring Meetup',
				start_date: '2027-03-01',
				start_time: '10:00:00',
				manage_url:
					'admin.php?page=fair-events-manage-event&event_date_id=7',
			},
		};
		mockApiFetch( { transaction } );

		render( <TransactionPage /> );

		const link = await screen.findByRole( 'link', {
			name: /Spring Meetup/,
		} );
		expect( link ).toHaveAttribute(
			'href',
			'admin.php?page=fair-events-manage-event&event_date_id=7'
		);
	} );

	it( 'falls back to the raw ID when a stored event cannot currently be resolved', async () => {
		const transaction = {
			...BASE_TRANSACTION,
			event_date_id: 99,
			event: null,
		};
		mockApiFetch( { transaction } );

		render( <TransactionPage /> );

		expect( await screen.findByText( '#99' ) ).toBeInTheDocument();
	} );

	it( 'flattens a recurring master into its individual occurrences and links the selected one', async () => {
		const onUpdate = jest.fn( ( data ) =>
			Promise.resolve( {
				...BASE_TRANSACTION,
				event_date_id: data.event_date_id,
				event: {
					id: data.event_date_id,
					title: 'Weekly Standup',
					start_date: '2027-04-08',
					start_time: '09:00:00',
					manage_url: `admin.php?page=fair-events-manage-event&event_date_id=${ data.event_date_id }`,
				},
			} )
		);
		const searchResults = [
			{
				id: 5,
				title: 'Weekly Standup',
				occurrence_type: 'master',
				children: [
					{
						id: 6,
						title: 'Weekly Standup',
						start_date: '2027-04-01',
						start_time: '09:00:00',
						occurrence_type: 'generated',
					},
					{
						id: 7,
						// Goes by the series title.
						title: null,
						start_date: '2027-04-08',
						start_time: '09:00:00',
						occurrence_type: 'generated',
					},
				],
			},
		];
		mockApiFetch( {
			transaction: BASE_TRANSACTION,
			onUpdate,
			searchResults,
		} );

		render( <TransactionPage /> );

		const row = await getEventRow();
		await search( row, 'Weekly' );

		// Only the two individual occurrences are offered — never the master.
		const options = await within( row ).findAllByRole( 'option', {
			name: /Weekly Standup/,
		} );
		expect( options ).toHaveLength( 2 );

		// The second occurrence (id 7, 2027-04-08) — not the master itself.
		fireEvent.click( options[ 1 ] );

		await waitFor( () =>
			expect( onUpdate ).toHaveBeenCalledWith( { event_date_id: 7 } )
		);
		expect(
			await screen.findByRole( 'link', { name: /Weekly Standup/ } )
		).toHaveAttribute(
			'href',
			'admin.php?page=fair-events-manage-event&event_date_id=7'
		);
	} );

	it( 'clears an existing event link', async () => {
		const linked = {
			...BASE_TRANSACTION,
			event_date_id: 7,
			event: {
				id: 7,
				title: 'Spring Meetup',
				start_date: '2027-03-01',
				start_time: '10:00:00',
				manage_url:
					'admin.php?page=fair-events-manage-event&event_date_id=7',
			},
		};
		const onUpdate = jest.fn( () =>
			Promise.resolve( { ...BASE_TRANSACTION } )
		);
		mockApiFetch( { transaction: linked, onUpdate } );

		render( <TransactionPage /> );

		await screen.findByRole( 'link', { name: /Spring Meetup/ } );
		const row = await getEventRow();
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Edit' } )
		);
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Remove' } )
		);

		await waitFor( () =>
			expect( onUpdate ).toHaveBeenCalledWith( { event_date_id: 0 } )
		);
		await waitFor( () =>
			expect( within( row ).getByText( '-' ) ).toBeInTheDocument()
		);
	} );

	it( 'shows an error notice when the search request fails', async () => {
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path.endsWith( '/log' ) ) {
				return Promise.resolve( [] );
			}
			if (
				options.path.startsWith(
					'/fair-payments-connector/v1/transactions/'
				)
			) {
				return Promise.resolve( BASE_TRANSACTION );
			}
			if (
				options.path.startsWith( '/fair-events/v1/event-dates/all' )
			) {
				return Promise.reject( new Error( 'network error' ) );
			}
			return Promise.reject( new Error( 'unhandled' ) );
		} );

		render( <TransactionPage /> );

		const row = await getEventRow();
		await search( row, 'Weekly' );

		expect(
			await within( row ).findByText( 'network error', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );

	it( 'shows an error notice when saving the event link fails', async () => {
		const searchResults = [
			{ id: 7, title: 'Spring Meetup', occurrence_type: 'single' },
		];
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path.endsWith( '/log' ) ) {
				return Promise.resolve( [] );
			}
			if (
				options.path.startsWith(
					'/fair-payments-connector/v1/transactions/'
				) &&
				'POST' === options.method
			) {
				return Promise.reject( new Error( 'Update failed' ) );
			}
			if (
				options.path.startsWith(
					'/fair-payments-connector/v1/transactions/'
				)
			) {
				return Promise.resolve( BASE_TRANSACTION );
			}
			if (
				options.path.startsWith( '/fair-events/v1/event-dates/all' )
			) {
				return Promise.resolve( searchResults );
			}
			return Promise.reject( new Error( 'unhandled' ) );
		} );

		render( <TransactionPage /> );

		const row = await getEventRow();
		await search( row, 'Spring' );
		fireEvent.click(
			await within( row ).findByRole( 'option', {
				name: /Spring Meetup/,
			} )
		);

		expect(
			await screen.findByText( 'Update failed', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );

	it( 'locks the editor while saving and allows a retry after a failure', async () => {
		const event = { title: 'Spring Meetup', start_date: '2027-03-01' };
		const linked = {
			...BASE_TRANSACTION,
			event_date_id: 7,
			event: { ...event, id: 7, manage_url: 'manage-7' },
		};
		let fail;
		const onUpdate = jest.fn(
			() =>
				new Promise( ( resolve, reject ) => {
					fail = reject;
				} )
		);
		mockApiFetch( {
			transaction: linked,
			onUpdate,
			// The same name on another date.
			searchResults: [ { ...event, id: 8, start_date: '2027-05-01' } ],
		} );
		render( <TransactionPage /> );
		await screen.findByRole( 'link', { name: /Spring Meetup/ } );
		const row = await getEventRow();
		const field = () => within( row ).getByRole( 'combobox' );
		const button = ( name ) =>
			within( row ).getByRole( 'button', { name } );
		const choose = async () => {
			fireEvent.focus( field() );
			fireEvent.change( field(), { target: { value: 'Spring' } } );
			await within( row ).findByRole( 'option', { name: /May 1/ } );
			// The new result comes after the linked event.
			fireEvent.keyDown( field(), {
				key: 'ArrowDown',
				code: 'ArrowDown',
			} );
			const active = field().getAttribute( 'aria-activedescendant' );
			if (
				! /May 1/.test( document.getElementById( active ).textContent )
			) {
				fireEvent.keyDown( field(), {
					key: 'ArrowDown',
					code: 'ArrowDown',
				} );
			}
			await act( async () => {
				fireEvent.keyDown( field(), { key: 'Enter', code: 'Enter' } );
			} );
		};

		fireEvent.click( button( 'Edit' ) );
		expect( field() ).toHaveValue( 'Spring Meetup — March 1, 2027' );
		await choose();
		expect( onUpdate ).toHaveBeenCalledTimes( 1 );
		expect( onUpdate ).toHaveBeenCalledWith( { event_date_id: 8 } );
		expect( field() ).toBeDisabled();
		expect( button( 'Remove' ) ).toBeDisabled();
		expect( button( 'Cancel' ) ).toBeDisabled();

		await act( async () => fail( new Error( 'Update failed' ) ) );
		expect( field() ).toBeEnabled();
		expect( field() ).toHaveValue( 'Spring Meetup — March 1, 2027' );

		onUpdate.mockResolvedValue( {
			...linked,
			event_date_id: 8,
			event: { ...linked.event, id: 8, manage_url: 'manage-8' },
		} );
		await choose();
		expect(
			await screen.findByRole( 'link', { name: /Spring Meetup/ } )
		).toHaveAttribute( 'href', 'manage-8' );
		expect( onUpdate ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'names an unresolved link by its ID while editing, and cancels', async () => {
		const onUpdate = jest.fn();
		mockApiFetch( {
			transaction: { ...BASE_TRANSACTION, event_date_id: 99 },
			onUpdate,
		} );
		render( <TransactionPage /> );
		await screen.findByText( '#99' );
		const row = await getEventRow();
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Edit' } )
		);
		expect( within( row ).getByRole( 'combobox' ) ).toHaveValue( '#99' );
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Cancel' } )
		);
		expect( within( row ).getByText( '#99' ) ).toBeInTheDocument();
		expect( onUpdate ).not.toHaveBeenCalled();
	} );
} );

describe( 'TransactionPage — Participant field', () => {
	const ANA = {
		id: 5,
		name: 'Ana García',
		email: 'ana@example.test',
		admin_url:
			'admin.php?page=fair-audience-participant-detail&participant_id=5',
	};
	const BRUNO = {
		id: 6,
		name: 'Bruno Díaz',
		email: 'bruno@example.test',
		admin_url:
			'admin.php?page=fair-audience-participant-detail&participant_id=6',
	};
	const LINKED = {
		...BASE_TRANSACTION,
		participant_id: 5,
		participant: ANA,
	};
	const WITH_BRUNO = {
		...BASE_TRANSACTION,
		participant_id: 6,
		participant: BRUNO,
	};

	function mockParticipantApi( { transaction, onUpdate, onSearch } ) {
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path.endsWith( '/log' ) ) {
				return Promise.resolve( [] );
			}
			if (
				options.path.startsWith( '/fair-audience/v1/participants?' )
			) {
				return onSearch
					? onSearch( options )
					: Promise.resolve( [
							{ ...BRUNO, name: 'Bruno', surname: 'Díaz' },
						] );
			}
			if ( 'POST' === options.method ) {
				return onUpdate( options.data );
			}
			return Promise.resolve( transaction );
		} );
	}

	const field = () => screen.getByRole( 'combobox', { name: 'Participant' } );
	const row = () =>
		screen.getByText( 'Participant', { selector: 'th' } ).closest( 'tr' );
	const button = ( name ) => within( row() ).getByRole( 'button', { name } );

	async function openEditor( name = 'Edit' ) {
		render( <TransactionPage /> );
		await screen.findByText( 'Participant', { selector: 'th' } );
		fireEvent.click( button( name ) );
	}

	function type( value ) {
		fireEvent.focus( field() );
		fireEvent.change( field(), { target: { value } } );
	}

	// The save starts with the click; let its response settle inside act().
	const click = ( element ) =>
		act( async () => {
			fireEvent.click( element );
		} );

	async function chooseBruno() {
		type( 'bruno' );
		await click(
			await screen.findByRole( 'option', { name: /Bruno Díaz/ } )
		);
	}

	it( 'saves a chosen participant at once and shows the returned identity', async () => {
		const onUpdate = jest.fn( () => Promise.resolve( WITH_BRUNO ) );
		mockParticipantApi( { transaction: LINKED, onUpdate } );
		await openEditor();
		expect( field() ).toHaveValue( 'Ana García — ana@example.test' );

		await chooseBruno();
		expect( onUpdate ).toHaveBeenCalledTimes( 1 );
		expect( onUpdate ).toHaveBeenCalledWith( { participant_id: 6 } );
		expect(
			await screen.findByRole( 'link', { name: 'Bruno Díaz' } )
		).toHaveAttribute( 'href', BRUNO.admin_url );

		const searches = apiFetch.mock.calls
			.map( ( [ options ] ) => options )
			.filter( ( { path } ) => path.includes( '/participants?' ) );
		expect( searches ).toHaveLength( 1 );
		expect( searches[ 0 ].path ).toBe(
			'/fair-audience/v1/participants?search=bruno&per_page=10'
		);
		expect( searches[ 0 ].signal ).toBeInstanceOf( AbortSignal );
	} );

	it( 'adds a participant to an unlinked transaction', async () => {
		const onUpdate = jest.fn( () => Promise.resolve( WITH_BRUNO ) );
		mockParticipantApi( { transaction: BASE_TRANSACTION, onUpdate } );
		await openEditor( 'Add' );
		expect(
			within( row() ).queryByRole( 'button', { name: 'Reset' } )
		).not.toBeInTheDocument();
		await chooseBruno();
		expect(
			await screen.findByRole( 'link', { name: 'Bruno Díaz' } )
		).toBeInTheDocument();
	} );

	it( 'removes the link at once, sending 0', async () => {
		const onUpdate = jest.fn( () => Promise.resolve( BASE_TRANSACTION ) );
		mockParticipantApi( { transaction: LINKED, onUpdate } );
		await openEditor();
		fireEvent.click( button( 'Reset' ) );
		expect( onUpdate ).toHaveBeenCalledWith( { participant_id: 0 } );
		expect( await within( row() ).findByText( '-' ) ).toBeInTheDocument();
	} );

	it( 'names a link whose identity is unavailable by its ID', async () => {
		mockParticipantApi( {
			transaction: { ...LINKED, participant: null },
		} );
		await openEditor();
		expect( field() ).toHaveValue( '#5' );
	} );

	it( 'cancelling sends no update and keeps the link', async () => {
		const onUpdate = jest.fn();
		mockParticipantApi( { transaction: LINKED, onUpdate } );
		await openEditor();
		type( 'b' );
		expect(
			screen.getByText( 'Type at least 2 characters to search.' )
		).toBeVisible();
		fireEvent.click( button( 'Cancel' ) );
		expect(
			screen.getByRole( 'link', { name: 'Ana García' } )
		).toBeInTheDocument();
		expect( onUpdate ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'choosing', chooseBruno, 6 ],
		[ 'removing', () => click( button( 'Reset' ) ), 0 ],
	] )(
		'locks the editor while %s saves, and allows a retry after a failure',
		async ( label, change, expected ) => {
			let fail;
			const onUpdate = jest.fn(
				() =>
					new Promise( ( resolve, reject ) => {
						fail = reject;
					} )
			);
			mockParticipantApi( { transaction: LINKED, onUpdate } );
			await openEditor();
			await change();
			expect( field() ).toBeDisabled();
			expect( button( 'Reset' ) ).toBeDisabled();
			expect( button( 'Cancel' ) ).toBeDisabled();

			await act( async () => fail( new Error( 'Update failed' ) ) );
			expect(
				screen.getByText( 'Update failed', {
					selector: '.components-notice__content',
				} )
			).toBeVisible();
			// Still editing, still linked to the previous participant.
			expect( field() ).toBeEnabled();
			expect( field() ).toHaveValue( 'Ana García — ana@example.test' );
			expect( button( 'Cancel' ) ).toBeEnabled();

			onUpdate.mockResolvedValue(
				expected ? WITH_BRUNO : BASE_TRANSACTION
			);
			await change();
			await waitFor( () =>
				expect( screen.queryByRole( 'combobox' ) ).toBeNull()
			);
			expect( onUpdate ).toHaveBeenCalledTimes( 2 );
			expect( onUpdate ).toHaveBeenLastCalledWith( {
				participant_id: expected,
			} );
		}
	);

	it( 'shows an error when the search fails', async () => {
		mockParticipantApi( {
			transaction: LINKED,
			onSearch: () => Promise.reject( new Error( 'Search is down' ) ),
		} );
		await openEditor();
		type( 'bruno' );
		expect(
			await screen.findByText( 'Search is down', {
				selector: '.components-notice__content',
			} )
		).toBeVisible();
	} );
} );

const deleteCalls = () =>
	apiFetch.mock.calls.filter(
		( [ options ] ) => 'DELETE' === options.method
	);

function mockDeletion( { transaction = BASE_TRANSACTION, remove } ) {
	apiFetch.mockImplementation( ( options ) => {
		if ( options.path.endsWith( '/log' ) ) {
			return Promise.resolve( [] );
		}
		if ( 'DELETE' === options.method ) {
			return remove( options );
		}
		return Promise.resolve( transaction );
	} );
}

async function openDeleteDialog() {
	fireEvent.click(
		await screen.findByRole( 'button', {
			name: 'Delete local transaction',
		} )
	);
	return screen.findByRole( 'dialog' );
}

describe( 'TransactionPage — stored text with entities (#2300)', () => {
	it( 'decodes the description, line items, event title and post title once', async () => {
		const transaction = {
			...BASE_TRANSACTION,
			post_id: 5,
			post_title: 'Rock &amp; Roll',
			description:
				'Entrada para Minifesti "La&nbsp;Mutable", 22 de noviembre',
			line_items: [
				{
					id: 1,
					name: 'Ticket for La&nbsp;Mutable',
					description: '&lt;i&gt;Early&lt;/i&gt; &amp;amp;',
					quantity: 1,
					unit_amount: 12.5,
					total_amount: 12.5,
				},
			],
			event_date_id: 7,
			event: {
				id: 7,
				title: '&#8220;Caf&eacute;&#8221; night',
				start_date: '',
				manage_url:
					'admin.php?page=fair-events-manage-event&event_date_id=7',
			},
		};
		mockApiFetch( { transaction } );

		const { container } = render( <TransactionPage /> );

		await screen.findByRole( 'link', { name: 'Rock & Roll' } );
		// textContent, not *ByText: their whitespace normalization would hide
		// whether &nbsp; became a non-breaking space.
		expect( container.textContent ).toContain(
			'Entrada para Minifesti "La\u00a0Mutable", 22 de noviembre'
		);
		expect( container.textContent ).toContain(
			'Ticket for La\u00a0Mutable'
		);
		expect( screen.getByText( '<i>Early</i> &amp;' ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: /“Café” night/ } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Rock & Roll' } )
		).toBeInTheDocument();
		expect( container ).not.toHaveTextContent( '&nbsp;' );
		expect( container.querySelector( 'i' ) ).toBeNull();
	} );
} );

describe( 'TransactionPage — delete transaction (#1618, #1773)', () => {
	it( 'names the transaction, amount, and description and states the local-only blast radius', async () => {
		mockApiFetch( {
			transaction: {
				...BASE_TRANSACTION,
				description: 'Ticket for Summer Jam',
			},
		} );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();

		expect(
			within( dialog ).getByText(
				'Permanently delete transaction #42 for 12.50 EUR? This cannot be undone.'
			)
		).toBeInTheDocument();
		expect(
			within( dialog ).getByText( 'Description: Ticket for Summer Jam' )
		).toBeInTheDocument();
		expect(
			within( dialog ).getByText( /not cancelled, refunded, or deleted/ )
		).toBeInTheDocument();
	} );

	it( 'says so when the transaction has no description', async () => {
		mockApiFetch( { transaction: BASE_TRANSACTION } );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();

		expect(
			within( dialog ).getByText( 'This transaction has no description.' )
		).toBeInTheDocument();
	} );

	it( 'cancelling the confirmation issues no request and leaves the transaction unchanged', async () => {
		mockApiFetch( { transaction: BASE_TRANSACTION } );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 0 );
	} );

	it( 'confirming sends one DELETE to the hardcoded endpoint, however often it is clicked', async () => {
		mockDeletion( {
			remove: () => Promise.resolve( { deleted: true, id: 42 } ),
		} );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();
		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Delete local transaction',
		} );
		fireEvent.click( confirm );
		fireEvent.click( confirm );

		await waitFor( () => expect( deleteCalls() ).toHaveLength( 1 ) );
		expect( deleteCalls()[ 0 ][ 0 ].path ).toBe(
			'/fair-payments-connector/v1/transactions/42'
		);
		// jsdom doesn't implement navigation, so the success redirect's
		// `window.location.href = …` logs a documented no-op console.error.
		await waitFor( () => expect( console ).toHaveErrored() );
		expect( deleteCalls() ).toHaveLength( 1 );
	} );

	it( 'stays open and busy while the deletion runs', async () => {
		mockDeletion( { remove: () => new Promise( () => {} ) } );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete local transaction',
			} )
		);

		expect(
			await within( dialog ).findByRole( 'button', { name: 'Deleting…' } )
		).toBeDisabled();
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
	} );

	it( 'keeps the transaction displayed and shows the error in the dialog when deletion fails', async () => {
		mockDeletion( {
			remove: () => Promise.reject( new Error( 'Delete failed' ) ),
		} );

		render( <TransactionPage /> );
		const dialog = await openDeleteDialog();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete local transaction',
			} )
		);

		expect(
			await within( dialog ).findByText( 'Delete failed', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'button', {
				name: 'Delete local transaction',
			} )
		).toBeEnabled();
		// The transaction detail view is still behind the dialog, not an
		// error page (the open modal hides it from the accessibility tree).
		expect(
			screen.getByRole( 'heading', {
				name: /Transaction #42/,
				hidden: true,
			} )
		).toBeInTheDocument();
	} );
} );
