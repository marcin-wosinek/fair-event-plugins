/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import CheckoutDiagnosticsPage, {
	dateRangeError,
	requestQuery,
} from '../CheckoutDiagnosticsPage.js';
import { describeEvent } from '../labels.js';

jest.mock( '@wordpress/api-fetch' );

const salsa = {
	id: 5,
	title: 'Salsa night',
	start_date: '2036-01-10',
	start_time: '20:00:00',
	all_day: false,
};

function response( overrides = {} ) {
	return {
		items: [
			{
				id: 3,
				created_at: '2036-01-02T10:15:00Z',
				stage: 'authentication',
				reason: 'invalid_nonce',
				event_date_id: 5,
				occurrence_id: 5,
				event: salsa,
				occurrence: salsa,
			},
			{
				id: 2,
				created_at: '2036-01-02T09:00:00Z',
				stage: 'checkout',
				reason: 'rate_limit_ip',
				event_date_id: null,
				occurrence_id: null,
				event: null,
				occurrence: null,
			},
		],
		total: 2,
		page: 1,
		per_page: 50,
		total_pages: 1,
		counts: {
			invalid_nonce: 7,
			spam_trap: 0,
			rate_limit_ip: 2,
			rate_limit_email: 1,
		},
		events: [ { id: 5, count: 7, event: salsa } ],
		retention_days: 30,
		max_rows: 10000,
		...overrides,
	};
}

const lastPath = () => apiFetch.mock.calls.at( -1 )[ 0 ].path;

beforeEach( () => {
	apiFetch.mockReset();
} );

describe( 'requestQuery', () => {
	it( 'sends custom dates only for the custom period', () => {
		const filters = {
			period: '7d',
			from: '2036-01-01',
			to: '2036-01-02',
			eventDateId: 0,
			reason: '',
		};
		expect( requestQuery( filters, 1 ) ).toBe(
			'page=1&per_page=50&period=7d'
		);
		expect(
			requestQuery(
				{
					...filters,
					period: 'custom',
					eventDateId: 5,
					reason: 'spam_trap',
				},
				2
			)
		).toBe(
			'page=2&per_page=50&period=custom&from=2036-01-01&to=2036-01-02&event_date_id=5&reason=spam_trap'
		);
	} );

	it( 'rejects a start date after the end date', () => {
		expect(
			dateRangeError( {
				period: 'custom',
				from: '2036-01-03',
				to: '2036-01-02',
			} )
		).toBeTruthy();
		expect(
			dateRangeError( {
				period: 'custom',
				from: '2036-01-02',
				to: '2036-01-02',
			} )
		).toBeNull();
	} );
} );

describe( 'describeEvent', () => {
	it( 'falls back to the IDs of a deleted event and occurrence', () => {
		const event = describeEvent( {
			event_date_id: 9,
			occurrence_id: 11,
			event: null,
			occurrence: null,
		} );
		expect( event.title ).toBe( 'Deleted event (ID 9)' );
		expect( event.meta ).toBe( 'Deleted date (ID 11)' );
	} );

	it( 'says the event is unknown when the request named none', () => {
		expect( describeEvent( { event_date_id: null } ) ).toEqual( {
			title: 'Unknown',
			meta: '',
			known: false,
		} );
	} );
} );

describe( 'CheckoutDiagnosticsPage', () => {
	it( 'lists blocked attempts with their reasons and the counts per reason', async () => {
		apiFetch.mockResolvedValue( response() );
		render( <CheckoutDiagnosticsPage /> );

		expect(
			await screen.findByRole( 'table', {
				name: 'Blocked checkout attempts',
			} )
		).toBeInTheDocument();
		expect( lastPath() ).toBe(
			'/fair-events/v1/checkout-diagnostics?page=1&per_page=50&period=7d'
		);
		const table = screen.getByRole( 'table' );
		expect( table ).toHaveTextContent( 'Cookie check failed' );
		expect( table ).toHaveTextContent( 'Before checkout (WordPress)' );
		expect( table ).toHaveTextContent(
			'Too many attempts from one network'
		);
		expect( table ).toHaveTextContent( 'Unknown' );
		expect( screen.getByText( '2 blocked attempts' ) ).toBeInTheDocument();

		const summary = screen.getByRole( 'region', {
			name: 'Blocked attempts by reason',
		} );
		expect( summary ).toHaveTextContent( '7 Cookie check failed' );
		expect( summary ).toHaveTextContent(
			'1 Too many checkouts for one email'
		);
	} );

	it( 'filters by reason from the summary and keeps the counts visible', async () => {
		apiFetch.mockResolvedValue( response() );
		render( <CheckoutDiagnosticsPage /> );
		await screen.findByRole( 'table' );

		apiFetch.mockResolvedValue(
			response( { items: [ response().items[ 0 ] ], total: 1 } )
		);
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: /7 Cookie check failed/ } )
			);
		} );

		expect( lastPath() ).toContain( 'reason=invalid_nonce' );
		const button = screen.getByRole( 'button', {
			name: /7 Cookie check failed/,
		} );
		expect( button ).toHaveAttribute( 'aria-pressed', 'true' );
		expect(
			screen.getByRole( 'button', { name: /2 Too many attempts/ } )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Reason: Cookie check failed' )
		).toBeInTheDocument();
	} );

	it( 'filters by event and period', async () => {
		apiFetch.mockResolvedValue( response() );
		render( <CheckoutDiagnosticsPage /> );
		await screen.findByRole( 'table' );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Event' ), {
				target: { value: '5' },
			} );
		} );
		expect( lastPath() ).toContain( 'event_date_id=5' );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Period' ), {
				target: { value: 'custom' },
			} );
		} );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'From' ), {
				target: { value: '2036-01-02' },
			} );
		} );
		expect( lastPath() ).toContain( 'period=custom&from=2036-01-02' );
	} );

	it( 'does not request an impossible date range', async () => {
		apiFetch.mockResolvedValue( response() );
		render( <CheckoutDiagnosticsPage /> );
		await screen.findByRole( 'table' );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Period' ), {
				target: { value: 'custom' },
			} );
		} );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'From' ), {
				target: { value: '2036-01-05' },
			} );
		} );
		const calls = apiFetch.mock.calls.length;
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'To' ), {
				target: { value: '2036-01-01' },
			} );
		} );

		expect( apiFetch.mock.calls ).toHaveLength( calls );
		expect(
			screen.getByText(
				'The start date must be on or before the end date.',
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();
	} );

	it( 'explains an empty log', async () => {
		apiFetch.mockResolvedValue(
			response( {
				items: [],
				total: 0,
				events: [],
				counts: {
					invalid_nonce: 0,
					spam_trap: 0,
					rate_limit_ip: 0,
					rate_limit_email: 0,
				},
			} )
		);
		render( <CheckoutDiagnosticsPage /> );

		expect(
			await screen.findByText( /No checkout attempts were blocked/ )
		).toBeInTheDocument();
		expect( screen.queryByRole( 'table' ) ).not.toBeInTheDocument();
	} );

	it( 'shows a load failure with a retry', async () => {
		apiFetch.mockRejectedValueOnce( { message: 'Server unavailable.' } );
		render( <CheckoutDiagnosticsPage /> );

		expect(
			await screen.findByText( 'Server unavailable.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();

		apiFetch.mockResolvedValue( response() );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Try again' } )
			);
		} );
		expect( await screen.findByRole( 'table' ) ).toBeInTheDocument();
		expect(
			screen.queryByText( 'Server unavailable.', {
				selector: '.components-notice__content',
			} )
		).not.toBeInTheDocument();
	} );
} );
