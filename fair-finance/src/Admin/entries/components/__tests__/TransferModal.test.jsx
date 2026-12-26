/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { Profiler } from 'react';
import {
	act,
	render,
	screen,
	fireEvent,
	waitFor,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { getSettings, setSettings } from '@wordpress/date';
import TransferModal from '../TransferModal.js';
import {
	applyUrl,
	eventFields,
	savedData,
	urlFields,
} from './helpers/eventLinkLookup.js';
import { expectTagKeptForRetry, IN_NOTICE } from './helpers/tagRetry.js';

jest.mock( '@wordpress/api-fetch' );
// The race test leaves the participant field out: its mount-time state
// updates would run outside act() after an in-commit event.
let mockHideParticipantField = false;
jest.mock( '../ParticipantField.js', () => {
	const { default: ParticipantField } = jest.requireActual(
		'../ParticipantField.js'
	);
	return ( props ) =>
		mockHideParticipantField ? null : <ParticipantField { ...props } />;
} );

// jsdom has no layout; the participant suggestions scroll the active option.
beforeAll( () => {
	window.HTMLElement.prototype.scrollIntoView = jest.fn();
} );
afterAll( () => {
	delete window.HTMLElement.prototype.scrollIntoView;
} );

const BUDGETS = [
	{ id: 1, name: 'Venue' },
	{ id: 2, name: 'Catering' },
	{ id: 3, name: 'Reserve' },
];

const TRANSFER = {
	id: 9,
	amount: 80,
	entry_date: '2026-05-20',
	description: 'Move to catering',
	participant_id: null,
	children: [
		{
			entry_type: 'cost',
			budget_id: 1,
			event_url: '',
			event_date_id: null,
		},
		{ entry_type: 'income', budget_id: 2 },
	],
};

describe( 'TransferModal', () => {
	beforeEach( () => {
		mockHideParticipantField = false;
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( {} );
	} );

	it( 'offers active budgets, and an archived one only where it is saved', () => {
		const budgets = [
			{ ...BUDGETS[ 0 ], is_active: false },
			{ ...BUDGETS[ 1 ], is_active: true },
			{ ...BUDGETS[ 2 ], is_active: false },
		];
		const props = {
			budgets,
			eventsEnabled: false,
			onSave: jest.fn(),
			onCancel: jest.fn(),
		};
		const labels = ( name ) =>
			Array.from( screen.getByLabelText( name ).options ).map(
				( option ) => option.text
			);

		const { unmount } = render( <TransferModal { ...props } /> );
		for ( const name of [ 'From Budget (Source)', 'To Budget (Target)' ] ) {
			expect( labels( name ) ).toEqual( [
				'-- Select Budget --',
				'Catering',
			] );
		}
		unmount();

		render( <TransferModal { ...props } entry={ TRANSFER } /> );
		expect( labels( 'From Budget (Source)' ) ).toEqual( [
			'-- Select Budget --',
			'Venue (archived)',
			'Catering',
		] );
		expect( labels( 'To Budget (Target)' ) ).toEqual( [
			'-- Select Budget --',
			'Catering',
		] );
	} );

	it( 'marks a transfer created by archiving and keeps the edits after a refusal', async () => {
		const refusal =
			'The budget “Venue” is archived, so its balance cannot change. Reactivate it first. Nothing was changed.';
		apiFetch.mockImplementation( ( { method } ) =>
			method === 'PUT'
				? Promise.reject( { message: refusal } )
				: Promise.resolve( {} )
		);
		const onSave = jest.fn();
		render(
			<TransferModal
				entry={ { ...TRANSFER, archive_budget_id: 1 } }
				budgets={ BUDGETS }
				eventsEnabled={ false }
				onSave={ onSave }
				onCancel={ jest.fn() }
			/>
		);
		expect(
			screen.getByText( 'Balance transfer from archiving “Venue”' )
		).toBeInTheDocument();

		fireEvent.change( screen.getByLabelText( 'Amount' ), {
			target: { value: '95' },
		} );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			)
		);

		expect( screen.getByText( refusal, IN_NOTICE ) ).toBeInTheDocument();
		expect( screen.getByLabelText( 'Amount' ) ).toHaveValue( 95 );
		expect( onSave ).not.toHaveBeenCalled();
	} );

	it( 'keeps the loaded values when a field changes as the dialog opens', async () => {
		mockHideParticipantField = true;
		const onSave = jest.fn();
		let committed = false;
		render(
			<Profiler
				id="transfer"
				onRender={ ( id, phase ) => {
					if ( 'mount' === phase && ! committed ) {
						committed = true;
						fireEvent.change(
							screen.getByLabelText( 'To Budget (Target)' ),
							{ target: { value: '3' } }
						);
					}
				} }
			>
				<TransferModal
					entry={ TRANSFER }
					budgets={ BUDGETS }
					eventsEnabled={ false }
					onSave={ onSave }
					onCancel={ jest.fn() }
				/>
			</Profiler>
		);

		expect( screen.getByLabelText( 'Amount' ) ).toHaveValue( 80 );
		expect( screen.getByLabelText( 'Accounting date' ) ).toHaveValue(
			'2026-05-20'
		);
		expect( screen.getByLabelText( 'Description' ) ).toHaveValue(
			'Move to catering'
		);
		expect( screen.getByLabelText( 'From Budget (Source)' ) ).toHaveValue(
			'1'
		);
		expect( screen.getByLabelText( 'To Budget (Target)' ) ).toHaveValue(
			'3'
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Update Transfer' } )
		);
		await waitFor( () => expect( onSave ).toHaveBeenCalled() );
		expect( apiFetch.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			path: '/fair-finance/v1/financial-entries/transfer/9',
			method: 'PUT',
			data: {
				amount: 80,
				entry_date: '2026-05-20',
				description: 'Move to catering',
				source_budget_id: 1,
				target_budget_id: 3,
			},
		} );
	} );

	it.each( [
		[ false, {} ],
		[ true, { event_url: 'https://example.test/gala', event_date_id: 12 } ],
	] )(
		'sends event details only while the event field is shown (enabled: %s)',
		async ( eventsEnabled, expected ) => {
			const onSave = jest.fn();
			render(
				<TransferModal
					entry={ {
						...TRANSFER,
						children: [
							{
								...TRANSFER.children[ 0 ],
								event_url: 'https://example.test/gala',
								event_date_id: 12,
							},
							TRANSFER.children[ 1 ],
						],
					} }
					budgets={ BUDGETS }
					eventsEnabled={ eventsEnabled }
					onSave={ onSave }
					onCancel={ jest.fn() }
				/>
			);
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			);
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			const { data } = apiFetch.mock.calls.find(
				( [ options ] ) => options.method === 'PUT'
			)[ 0 ];
			expect( data ).toMatchObject( expected );
			if ( ! eventsEnabled ) {
				expect( data ).not.toHaveProperty( 'event_url' );
				expect( data ).not.toHaveProperty( 'event_date_id' );
			}
			// An older transfer without a tag stays untagged.
			expect( data.tag ).toBeNull();
		}
	);

	describe( 'tag', () => {
		const TAGS = [ 'catering', 'venue' ];

		const renderModal = ( entry, onSave = jest.fn() ) => {
			render(
				<TransferModal
					entry={ entry }
					budgets={ BUDGETS }
					tags={ TAGS }
					eventsEnabled={ false }
					onSave={ onSave }
					onCancel={ jest.fn() }
				/>
			);
			return onSave;
		};

		const savedData = async ( onSave, method ) => {
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			return apiFetch.mock.calls.find(
				( [ options ] ) => options.method === method
			)[ 0 ].data;
		};

		it( 'creates a transfer with a typed tag, trimmed', async () => {
			const onSave = renderModal( null );
			fireEvent.change( screen.getByLabelText( 'Amount' ), {
				target: { value: '25' },
			} );
			fireEvent.change( screen.getByLabelText( 'From Budget (Source)' ), {
				target: { value: '1' },
			} );
			fireEvent.change( screen.getByLabelText( 'To Budget (Target)' ), {
				target: { value: '2' },
			} );
			fireEvent.change( screen.getByLabelText( 'Tag' ), {
				target: { value: '  sound  ' },
			} );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Create Transfer' } )
			);

			const data = await savedData( onSave, 'POST' );
			expect( data.tag ).toBe( 'sound' );
		} );

		it( 'creates an untagged transfer with a null tag', async () => {
			const onSave = renderModal( null );
			expect( screen.getByLabelText( 'Tag' ) ).toHaveValue( '' );
			fireEvent.change( screen.getByLabelText( 'Amount' ), {
				target: { value: '25' },
			} );
			fireEvent.change( screen.getByLabelText( 'From Budget (Source)' ), {
				target: { value: '1' },
			} );
			fireEvent.change( screen.getByLabelText( 'To Budget (Target)' ), {
				target: { value: '2' },
			} );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Create Transfer' } )
			);

			const data = await savedData( onSave, 'POST' );
			expect( data.tag ).toBeNull();
		} );

		it( 'shows the saved tag and replaces it with a suggestion', async () => {
			const onSave = renderModal( { ...TRANSFER, tag: 'venue' } );
			const field = screen.getByLabelText( 'Tag' );
			expect( field ).toHaveValue( 'venue' );

			fireEvent.change( field, { target: { value: 'cater' } } );
			// Popover positions itself asynchronously.
			await act( async () => {} );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'catering' } )
			);
			expect( field ).toHaveValue( 'catering' );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			);

			const data = await savedData( onSave, 'PUT' );
			expect( data.tag ).toBe( 'catering' );
		} );

		it( 'clears the saved tag with an explicit null', async () => {
			const onSave = renderModal( { ...TRANSFER, tag: 'venue' } );
			fireEvent.change( screen.getByLabelText( 'Tag' ), {
				target: { value: '   ' },
			} );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			);

			const data = await savedData( onSave, 'PUT' );
			expect( data ).toHaveProperty( 'tag', null );
		} );

		it( 'keeps the entered tag after a failed save and sends it on retry', async () => {
			const onSave = renderModal( { ...TRANSFER, tag: 'venue' } );
			await expectTagKeptForRetry( 'Update Transfer', onSave );
		} );
	} );

	it( 'warns about matching budgets and blocks saving until they differ', () => {
		const message = 'Source and target budgets must be different.';
		render(
			<TransferModal
				entry={ TRANSFER }
				budgets={ BUDGETS }
				eventsEnabled={ false }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
			/>
		);
		const target = screen.getByLabelText( 'To Budget (Target)' );
		const save = screen.getByRole( 'button', { name: 'Update Transfer' } );
		expect( save ).toBeEnabled();

		fireEvent.change( target, { target: { value: '1' } } );

		expect(
			screen
				.getByText( message, IN_NOTICE )
				.closest( '.components-notice' )
		).toHaveClass( 'is-warning' );
		expect( save ).toBeDisabled();

		fireEvent.change( target, { target: { value: '3' } } );

		expect(
			screen.queryByText( message, IN_NOTICE )
		).not.toBeInTheDocument();
		expect( save ).toBeEnabled();
	} );

	describe( 'participant', () => {
		const ANA = { id: 5, name: 'Ana García', email: 'ana@example.test' };
		const LINKED = { ...TRANSFER, participant_id: 5, participant: ANA };
		const BRUNO = {
			id: 6,
			name: 'Bruno',
			surname: 'Díaz',
			email: 'bruno@example.test',
		};
		const NAMED_ANA = 'Ana García — ana@example.test';
		const NAMED_BRUNO = 'Bruno Díaz — bruno@example.test';

		const field = () =>
			screen.getByRole( 'combobox', { name: 'Participant' } );
		const resetButton = () =>
			screen.getByRole( 'button', { name: 'Reset' } );
		const submit = ( name = 'Update Transfer' ) =>
			fireEvent.click( screen.getByRole( 'button', { name } ) );
		const requests = ( method ) =>
			apiFetch.mock.calls
				.map( ( [ options ] ) => options )
				.filter( ( options ) =>
					method ? options.method === method : ! options.method
				);

		const renderModal = ( entry ) => {
			const callbacks = { onSave: jest.fn(), onCancel: jest.fn() };
			render(
				<TransferModal
					entry={ entry }
					budgets={ BUDGETS }
					eventsEnabled={ false }
					{ ...callbacks }
				/>
			);
			return callbacks;
		};

		/**
		 * Answer searches with people, and saves with `save`.
		 *
		 * @param {Function} save Handler for a save request.
		 */
		const mockApi = ( save = () => Promise.resolve( {} ) ) =>
			apiFetch.mockImplementation( ( options ) =>
				options.method ? save( options ) : Promise.resolve( [ BRUNO ] )
			);

		const type = ( value ) => {
			fireEvent.focus( field() );
			fireEvent.change( field(), { target: { value } } );
		};

		const chooseBruno = async () => {
			type( 'bruno' );
			fireEvent.click(
				await screen.findByRole( 'option', { name: /Bruno Díaz/ } )
			);
		};

		it( 'searches after two characters and links a new transfer on submit', async () => {
			mockApi();
			const { onSave } = renderModal( null );
			fireEvent.change( screen.getByLabelText( 'Amount' ), {
				target: { value: '25' },
			} );
			fireEvent.change( screen.getByLabelText( 'From Budget (Source)' ), {
				target: { value: '1' },
			} );
			fireEvent.change( screen.getByLabelText( 'To Budget (Target)' ), {
				target: { value: '2' },
			} );
			type( 'b' );
			expect(
				screen.getByText( 'Type at least 2 characters to search.' )
			).toBeVisible();

			await chooseBruno();
			expect( field() ).toHaveValue( NAMED_BRUNO );
			// One debounced, cancellable search; nothing saved yet.
			expect( apiFetch ).toHaveBeenCalledTimes( 1 );
			expect( requests()[ 0 ].path ).toBe(
				'/fair-audience/v1/participants?search=bruno&per_page=10'
			);
			expect( requests()[ 0 ].signal ).toBeInstanceOf( AbortSignal );

			submit( 'Create Transfer' );
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			expect( requests( 'POST' )[ 0 ].data.participant_id ).toBe( 6 );
		} );

		it( 'keeps the linked participant through an unrelated edit', async () => {
			mockApi();
			const { onSave } = renderModal( LINKED );
			expect( field() ).toHaveValue( NAMED_ANA );
			fireEvent.change( screen.getByLabelText( 'Description' ), {
				target: { value: 'Changed' },
			} );
			submit();
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			expect( requests( 'PUT' )[ 0 ].data ).toMatchObject( {
				description: 'Changed',
				participant_id: 5,
			} );
		} );

		it( 'keeps a link whose identity is unavailable', async () => {
			mockApi();
			const { onSave } = renderModal( { ...LINKED, participant: null } );
			expect( field() ).toHaveValue( '#5' );
			submit();
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			expect( requests( 'PUT' )[ 0 ].data.participant_id ).toBe( 5 );
		} );

		it( 'clears the link only when the transfer is submitted', async () => {
			mockApi();
			const { onSave } = renderModal( LINKED );
			fireEvent.click( resetButton() );
			expect( apiFetch ).not.toHaveBeenCalled();
			submit();
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			expect( requests( 'PUT' )[ 0 ].data ).toHaveProperty(
				'participant_id',
				null
			);
		} );

		it( 'cancelling saves nothing', async () => {
			mockApi();
			const { onSave, onCancel } = renderModal( LINKED );
			await chooseBruno();
			fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
			expect( onCancel ).toHaveBeenCalled();
			expect( onSave ).not.toHaveBeenCalled();
			expect( requests( 'PUT' ) ).toHaveLength( 0 );
		} );

		it( 'locks the choice while saving and keeps it after a failure', async () => {
			let fail;
			mockApi(
				() =>
					new Promise( ( resolve, reject ) => {
						fail = reject;
					} )
			);
			const { onSave } = renderModal( LINKED );
			await chooseBruno();
			submit();
			expect( field() ).toBeDisabled();
			expect( resetButton() ).toBeDisabled();

			await act( async () => fail( new Error( 'Save failed' ) ) );
			expect(
				screen.getByText( 'Save failed', IN_NOTICE )
			).toBeVisible();
			expect( field() ).toBeEnabled();
			expect( field() ).toHaveValue( NAMED_BRUNO );

			mockApi();
			submit();
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			expect( requests( 'PUT' )[ 1 ].data.participant_id ).toBe( 6 );
		} );

		it( 'reports a failed search', async () => {
			apiFetch.mockRejectedValue( {} );
			renderModal( null );
			type( 'bruno' );
			expect(
				await screen.findByText( 'Search failed. Please try again.', {
					selector: '.components-notice__content',
				} )
			).toBeVisible();
		} );
	} );

	describe( 'event link', () => {
		const LINK = 'https://example.org/meetup';

		it( 'locks the link while saving and keeps it after a failure', async () => {
			let fail;
			apiFetch.mockImplementation(
				() =>
					new Promise( ( resolve, reject ) => {
						fail = reject;
					} )
			);
			render(
				<TransferModal
					entry={ TRANSFER }
					budgets={ BUDGETS }
					eventsEnabled
					onSave={ jest.fn() }
					onCancel={ jest.fn() }
				/>
			);
			applyUrl( urlFields()[ 0 ], LINK );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			);
			const clear = screen.getByRole( 'button', { name: 'Clear' } );
			expect( clear ).toBeDisabled();
			expect( savedData() ).toMatchObject( {
				event_url: LINK,
				event_date_id: null,
			} );

			await act( async () => fail( new Error( 'Save failed' ) ) );
			expect( screen.getByRole( 'link', { name: LINK } ) ).toBeVisible();
			expect( clear ).toBeEnabled();
			fireEvent.click( clear );
			expect( eventFields() ).toHaveLength( 1 );
		} );
	} );

	describe( 'creation metadata', () => {
		let original;

		beforeEach( () => {
			// Site in Europe/Madrid: the API already returns its wall-clock
			// creation time, which must be shown without another offset.
			original = getSettings();
			setSettings( {
				...original,
				formats: { ...original.formats, datetime: 'Y-m-d H:i' },
				timezone: {
					offset: 1,
					offsetFormatted: '+01:00',
					string: 'Europe/Madrid',
				},
			} );
		} );

		afterEach( () => setSettings( original ) );

		const renderTransfer = ( overrides ) =>
			render(
				<TransferModal
					entry={ { ...TRANSFER, ...overrides } }
					budgets={ BUDGETS }
					eventsEnabled={ false }
					onSave={ jest.fn() }
					onCancel={ jest.fn() }
				/>
			);

		const valueOf = ( term ) =>
			screen.getByText( term ).closest( 'div' ).querySelector( 'dd' );

		it( 'shows the creator and the site-local creation time apart from the accounting date', () => {
			renderTransfer( {
				created_by: 4,
				created_by_name: 'Ada Admin',
				created_at: '2026-11-29 09:05:00',
				created_at_local: '2026-11-29 10:05:00',
			} );

			expect( valueOf( 'Created by' ) ).toHaveTextContent( 'Ada Admin' );
			expect( valueOf( 'Created at' ) ).toHaveTextContent(
				'2026-11-29 10:05'
			);
			expect( screen.getByLabelText( 'Accounting date' ) ).toHaveValue(
				'2026-05-20'
			);
		} );

		it( 'shows Unknown for a legacy or deleted creator and keeps the creation time', () => {
			renderTransfer( {
				created_by: null,
				created_by_name: null,
				created_at: '2026-03-01 08:00:00',
				created_at_local: '2026-03-01 09:00:00',
			} );

			expect( valueOf( 'Created by' ) ).toHaveTextContent( 'Unknown' );
			expect( valueOf( 'Created at' ) ).toHaveTextContent(
				'2026-03-01 09:00'
			);
		} );

		it( 'shows Unknown for an unusable creation time', () => {
			renderTransfer( {
				created_by_name: 'Ada Admin',
				created_at_local: null,
			} );

			expect( valueOf( 'Created at' ) ).toHaveTextContent( 'Unknown' );
		} );

		it( 'does not send creation metadata when saving', async () => {
			const onSave = jest.fn();
			render(
				<TransferModal
					entry={ {
						...TRANSFER,
						created_by: 4,
						created_by_name: 'Ada Admin',
						created_at: '2026-11-29 09:05:00',
						created_at_local: '2026-11-29 10:05:00',
					} }
					budgets={ BUDGETS }
					eventsEnabled={ false }
					onSave={ onSave }
					onCancel={ jest.fn() }
				/>
			);

			fireEvent.click(
				screen.getByRole( 'button', { name: 'Update Transfer' } )
			);
			await waitFor( () => expect( onSave ).toHaveBeenCalled() );
			const { data } = apiFetch.mock.calls[ 0 ][ 0 ];
			expect( data ).not.toHaveProperty( 'created_by' );
			expect( data ).not.toHaveProperty( 'created_at' );
		} );

		it( 'shows no creation metadata for a new transfer', () => {
			render(
				<TransferModal
					entry={ null }
					budgets={ BUDGETS }
					eventsEnabled={ false }
					onSave={ jest.fn() }
					onCancel={ jest.fn() }
				/>
			);

			expect(
				screen.queryByText( 'Created by' )
			).not.toBeInTheDocument();
		} );
	} );
} );
