/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { Profiler } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { getSettings, setSettings } from '@wordpress/date';
import TransferModal from '../TransferModal.js';

jest.mock( '@wordpress/api-fetch' );
// Its mount-time state updates would run outside act() after an in-commit
// event; the race under test is about the transfer fields.
jest.mock( '../ParticipantField.js', () => () => null );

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
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( {} );
	} );

	it( 'keeps the loaded values when a field changes as the dialog opens', async () => {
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
			// The dialog has no tag field, so it never sends one.
			expect( data ).not.toHaveProperty( 'tag' );
		}
	);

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
