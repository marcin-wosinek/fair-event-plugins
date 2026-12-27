/**
 * @jest-environment jsdom
 *
 * Ticket refunds in Manage Event (#2469): the List's Refund ticket action
 * and refund states, the confirmation dialog, and the refunds Purchase
 * payments lists next to the original charge.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	waitFor,
	within,
	act,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventSignups from '../EventSignups.js';
import TicketRefundModal from '../TicketRefundModal.js';
import {
	purchasePaymentRows,
	purchaseRefundLines,
	refundForLabel,
} from '../PurchasePayments.js';
import {
	canOfferRefund,
	isRefundInProgress,
	refundRowNote,
	refundStatusHelp,
	refundStatusLabel,
	sessionRefundHelp,
} from '../ticket-refunds.js';

jest.mock( '@wordpress/api-fetch' );

const paidCharge = {
	transaction_id: 77,
	role: 'charge',
	allocated_amount: 30,
	currency: 'EUR',
	counts_as_revenue: true,
	transaction: { status: 'paid', amount: 30, currency: 'EUR' },
	transaction_missing: false,
};

function ticket( id, overrides = {} ) {
	return {
		id,
		position: id,
		reference: `REF${ id }`,
		ticket_type_id: 3,
		ticket_type_name: 'General',
		status: 'confirmed',
		attended_at: null,
		activity_ids: [],
		confirmed_activity_ids: [],
		refund: null,
		...overrides,
	};
}

function purchase( tickets, overrides = {} ) {
	return {
		id: 5,
		name: 'Ada Lovelace',
		email: 'ada@example.com',
		ticket_type_id: 3,
		ticket_type_name: 'General',
		quantity: tickets.length,
		amount: '30.00',
		status: 'confirmed',
		transaction_id: 77,
		mailing_opt_in: false,
		tickets,
		payment_history: {
			payment_information: 'available',
			currency: 'EUR',
			paid_amount: 30,
			refunded_amount: 0,
			payments: [ paidCharge ],
			refunds: [],
		},
		...overrides,
	};
}

const eligiblePreview = {
	eligible: true,
	reason: null,
	message: null,
	amount: '15.00',
	currency: 'EUR',
	transaction: {
		id: 77,
		amount: 30,
		currency: 'EUR',
		created_at: '2026-11-30T10:00:00+00:00',
		mode: 'test',
	},
	refund: null,
};

const pendingRefund = {
	id: 9,
	ticket_id: 1,
	signup_id: 5,
	transaction_id: 77,
	amount: 15,
	currency: 'EUR',
	status: 'pending',
	holds_admission: true,
	provider_status: 'pending',
	error_code: null,
	error_message: null,
};

afterEach( () => {
	jest.resetAllMocks();
} );

describe( 'ticket refund helpers', () => {
	it( 'offers a refund only for a confirmed, unchecked ticket of a paid purchase', () => {
		const signup = purchase( [ ticket( 1 ) ] );
		expect( canOfferRefund( signup, ticket( 1 ) ) ).toBe( true );
		expect(
			canOfferRefund( signup, ticket( 1, { attended_at: '2026-12-01' } ) )
		).toBe( false );
		expect(
			canOfferRefund( signup, ticket( 1, { status: 'cancelled' } ) )
		).toBe( false );
		expect(
			canOfferRefund( signup, ticket( 1, { refund: pendingRefund } ) )
		).toBe( false );
		expect(
			canOfferRefund(
				purchase( [ ticket( 1 ) ], {
					payment_history: { payments: [] },
				} ),
				ticket( 1 )
			)
		).toBe( false );
		// A failed refund leaves the ticket refundable again.
		expect(
			canOfferRefund(
				signup,
				ticket( 1, { refund: { ...pendingRefund, status: 'failed' } } )
			)
		).toBe( true );
	} );

	it( 'names every refund state', () => {
		expect( isRefundInProgress( { status: 'uncertain' } ) ).toBe( true );
		expect( isRefundInProgress( { status: 'refunded' } ) ).toBe( false );
		expect( refundStatusLabel( { status: 'uncertain' } ) ).toBe(
			'Refund pending'
		);
		expect( refundStatusLabel( { status: 'refunded' } ) ).toBe(
			'Refunded'
		);
		expect( refundStatusLabel( { status: 'not_created' } ) ).toBe(
			'Refund not made'
		);
	} );
} );

describe( 'what a completed refund means', () => {
	const refunded = { status: 'refunded' };

	it( 'says the entitlement stays until it is cancelled', () => {
		expect( refundStatusHelp( refunded ) ).toMatch(
			/still admits its holder .* until you cancel it/
		);
		expect( refundRowNote( refunded ) ).toMatch( /until you cancel/ );
		expect( sessionRefundHelp( refunded ) ).toMatch(
			/stays booked .* until you cancel it/
		);
	} );

	it( 'only names the money once the ticket or session was cancelled', () => {
		expect( refundStatusHelp( refunded, true ) ).toBe(
			'The money was returned.'
		);
		expect( sessionRefundHelp( refunded, true ) ).toBe(
			'The money was returned.'
		);
		expect( sessionRefundHelp( { status: 'failed' }, true ) ).toBe(
			'Nothing was refunded.'
		);
	} );
} );

describe( 'TicketRefundModal', () => {
	function renderModal( props = {} ) {
		const onRefunded = jest.fn();
		const onClose = jest.fn();
		render(
			<TicketRefundModal
				ticket={ ticket( 1 ) }
				ticketLabel="Ticket 1 (REF1)"
				holderName="Ada Lovelace"
				onClose={ onClose }
				onRefunded={ onRefunded }
				{ ...props }
			/>
		);
		return { onRefunded, onClose };
	}

	it( 'shows the amount, the original payment and the admission effect before confirming', async () => {
		apiFetch.mockResolvedValueOnce( eligiblePreview );
		renderModal();

		const dialog = await screen.findByRole( 'dialog', {
			name: 'Refund Ticket 1 (REF1)',
		} );

		await within( dialog ).findByText( /15\.00/ );
		expect( dialog ).toHaveTextContent( 'Held by Ada Lovelace.' );
		expect( dialog ).toHaveTextContent( '#77' );
		expect( dialog ).toHaveTextContent( '(test payment)' );
		expect( dialog ).toHaveTextContent( 'Refund pending' );
		expect( dialog ).toHaveTextContent(
			'To release its place, cancel the ticket once it is refunded.'
		);
		expect( dialog ).toHaveTextContent(
			'Other tickets of this purchase aren’t affected.'
		);
		expect(
			screen.getByRole( 'button', { name: 'Refund ticket' } )
		).toBeEnabled();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/tickets/1/refund',
		} );
	} );

	it( 'requests the refund once and blocks dismissal while it is pending', async () => {
		let resolve;
		apiFetch.mockResolvedValueOnce( eligiblePreview ).mockReturnValueOnce(
			new Promise( ( done ) => {
				resolve = done;
			} )
		);
		const { onRefunded, onClose } = renderModal();
		await screen.findByText( /15\.00/ );

		const confirm = screen.getByRole( 'button', { name: 'Refund ticket' } );
		await act( async () => {
			fireEvent.click( confirm );
		} );
		const busy = screen.getByRole( 'button', {
			name: 'Requesting refund…',
		} );
		await act( async () => {
			fireEvent.click( busy );
			fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		} );
		expect(
			apiFetch.mock.calls.filter( ( [ args ] ) => args.method === 'POST' )
		).toHaveLength( 1 );
		expect( onClose ).not.toHaveBeenCalled();

		await act( async () => resolve( pendingRefund ) );
		expect( onRefunded ).toHaveBeenCalledWith( pendingRefund );
	} );

	it( 'explains why a ticket can’t be refunded and offers no confirmation', async () => {
		apiFetch.mockResolvedValueOnce( {
			...eligiblePreview,
			eligible: false,
			reason: 'reauthorization_required',
			message:
				'The Mollie connection isn’t allowed to make refunds. A site administrator needs to reconnect Mollie in Fair Payments Connector.',
			amount: null,
			currency: null,
		} );
		renderModal();

		expect(
			await within( await screen.findByRole( 'dialog' ) ).findByText(
				/A site administrator needs to reconnect Mollie/
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Refund ticket' } )
		).toBeDisabled();
	} );

	it( 'shows a refusal from the server as the reason, without a retry', async () => {
		apiFetch
			.mockResolvedValueOnce( eligiblePreview )
			.mockRejectedValueOnce( {
				code: 'refund_unavailable',
				message:
					'This ticket was already checked in, so it can’t be refunded.',
				data: { status: 409, reason: 'checked_in' },
			} );
		const { onRefunded } = renderModal();
		await screen.findByText( /15\.00/ );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund ticket' } )
			);
		} );

		expect(
			await within( screen.getByRole( 'dialog' ) ).findByText(
				/already checked in/
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Refund ticket' } )
		).toBeDisabled();
		expect( onRefunded ).not.toHaveBeenCalled();
	} );

	it( 'keeps a failed request in the dialog so it can be retried', async () => {
		apiFetch
			.mockResolvedValueOnce( eligiblePreview )
			.mockRejectedValueOnce( { message: 'Network error' } )
			.mockResolvedValueOnce( pendingRefund );
		const { onRefunded } = renderModal();
		await screen.findByText( /15\.00/ );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund ticket' } )
			);
		} );
		expect(
			await within( screen.getByRole( 'dialog' ) ).findByText(
				'Network error'
			)
		).toBeInTheDocument();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund ticket' } )
			);
		} );
		await waitFor( () =>
			expect( onRefunded ).toHaveBeenCalledWith( pendingRefund )
		);
	} );
} );

describe( 'EventSignups — ticket refunds', () => {
	function mockList( rowsForCall ) {
		let listCalls = 0;
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( path.endsWith( '&attendance=removed' ) ) {
				return Promise.resolve( [] );
			}
			if ( path.startsWith( '/fair-events/v1/get-tickets' ) ) {
				const rows = rowsForCall( listCalls );
				listCalls++;
				return Promise.resolve( rows );
			}
			if ( path.endsWith( '/tickets' ) ) {
				return Promise.resolve( { options: [], ticket_types: [] } );
			}
			if ( path === '/fair-events/v1/tickets/1/refund' && ! method ) {
				return Promise.resolve( eligiblePreview );
			}
			if ( path === '/fair-events/v1/tickets/1/refund' ) {
				return Promise.resolve( pendingRefund );
			}
			if ( path === '/fair-events/v1/ticket-refunds/9/refresh' ) {
				return Promise.resolve( {
					...pendingRefund,
					status: 'refunded',
				} );
			}
			return Promise.reject( new Error( `Unexpected path ${ path }` ) );
		} );
	}

	it( 'refunds one ticket of a purchase and shows it as Refund pending', async () => {
		mockList( ( call ) =>
			call === 0
				? [ purchase( [ ticket( 1 ), ticket( 2 ) ] ) ]
				: [
						purchase( [
							ticket( 1, { refund: pendingRefund } ),
							ticket( 2 ),
						] ),
					]
		);
		render( <EventSignups eventDateId={ 42 } /> );
		await screen.findAllByText( 'Ada Lovelace' );

		const actions = screen.getAllByRole( 'button', {
			name: /^Refund Ticket/,
		} );
		expect( actions ).toHaveLength( 2 );

		await act( async () => {
			fireEvent.click( actions[ 0 ] );
		} );
		await screen.findByText( /15\.00/ );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund ticket' } )
			);
		} );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		const notice = document.querySelector( '.components-notice' );
		expect( notice ).toHaveTextContent( 'Refund pending for Ticket 1' );

		const row = await waitFor( () => {
			const found = document.querySelector( '[data-ticket-id="1"]' );
			expect( found ).toHaveTextContent( 'Refund pending' );
			return found;
		} );
		expect(
			within( row ).queryByRole( 'button', { name: /^Refund Ticket/ } )
		).not.toBeInTheDocument();
		// The sibling keeps its own action.
		expect(
			within(
				document.querySelector( '[data-ticket-id="2"]' )
			).getByRole( 'button', { name: /^Refund Ticket/ } )
		).toBeInTheDocument();
	} );

	it( 'checks a pending refund with Mollie and reports it completed', async () => {
		mockList( ( call ) =>
			call === 0
				? [ purchase( [ ticket( 1, { refund: pendingRefund } ) ] ) ]
				: [
						purchase(
							[
								ticket( 1, {
									status: 'refunded',
									refund: {
										...pendingRefund,
										status: 'refunded',
									},
								} ),
							],
							{ listed_ticket_ids: [] }
						),
					]
		);
		render( <EventSignups eventDateId={ 42 } /> );
		await screen.findAllByText( 'Ada Lovelace' );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Check refund status' } )
			);
		} );

		await waitFor( () =>
			expect(
				document.querySelector( '.components-notice' )
			).toHaveTextContent( 'was refunded' )
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/ticket-refunds/9/refresh',
			method: 'POST',
		} );
	} );

	it( 'offers no refund for a checked-in ticket or an unpaid purchase', async () => {
		mockList( () => [
			purchase( [ ticket( 1, { attended_at: '2026-12-01 10:00:00' } ) ] ),
			purchase( [ ticket( 2 ) ], {
				id: 6,
				name: 'Grace Hopper',
				payment_history: { payments: [], refunds: [] },
			} ),
		] );
		render( <EventSignups eventDateId={ 42 } /> );
		await screen.findAllByText( 'Grace Hopper' );

		expect(
			screen.queryByRole( 'button', { name: /^Refund Ticket/ } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'PurchasePayments — refunds beside the charge', () => {
	it( 'keeps pending refunds apart from completed ones, and names a full refund', () => {
		const lines = ( history ) =>
			purchaseRefundLines( {
				payment_history: { currency: 'EUR', ...history },
			} ).join( '; ' );

		expect(
			lines( {
				refund_state: 'none',
				refunded_amount: 0,
				pending_refund_amount: 0,
			} )
		).toBe( '' );
		expect(
			lines( {
				refund_state: 'partial',
				refunded_amount: 15,
				pending_refund_amount: 10,
			} )
		).toMatch( /15\.00 refunded; .*10\.00 refund pending/ );
		expect(
			lines( {
				refund_state: 'full',
				refunded_amount: 30,
				pending_refund_amount: 0,
			} )
		).toMatch( /^Fully refunded \(.*30\.00\)$/ );
		// What was paid is unknown: the amount is shown without a verdict.
		expect(
			lines( {
				refund_state: null,
				refunded_amount: 15,
				pending_refund_amount: 0,
			} )
		).toMatch( /^.*15\.00 refunded$/ );
		expect( purchaseRefundLines( {} ) ).toEqual( [] );
	} );

	it( 'lists each refund after its purchase’s payments', () => {
		const signup = purchase( [ ticket( 1 ) ], {
			payment_history: {
				payments: [ paidCharge ],
				refunds: [ { ...pendingRefund, status: 'refunded' } ],
			},
		} );

		const rows = purchasePaymentRows( [ signup ] );

		expect(
			rows.map( ( row ) => ( row.payment ? 'payment' : 'refund' ) )
		).toEqual( [ 'payment', 'refund' ] );
		expect( refundForLabel( signup, rows[ 1 ].refund ) ).toBe(
			'Refund of ticket REF1'
		);
	} );
} );
