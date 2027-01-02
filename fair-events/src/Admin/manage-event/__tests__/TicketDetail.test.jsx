/**
 * @jest-environment jsdom
 *
 * Ticket detail with per-session refunds in Manage Event (#2637): who signed
 * up and who holds the ticket, every booked session with its refund state,
 * the session refund confirmation and the whole-ticket amounts that follow.
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import TicketDetail, {
	occurrenceWhenLabel,
	sessionWhenLabel,
} from '../TicketDetail.js';
import SessionRefundModal from '../SessionRefundModal.js';
import TicketRefundModal from '../TicketRefundModal.js';
import { refundForLabel } from '../PurchasePayments.js';

jest.mock( '@wordpress/api-fetch' );

const transaction = {
	id: 77,
	amount: 100,
	currency: 'EUR',
	created_at: '2026-11-30T10:00:00+00:00',
	mode: 'test',
};

const sessionPreview = {
	eligible: true,
	reason: null,
	message: null,
	amount: '30.00',
	currency: 'EUR',
	refunded_amount: '0.00',
	transaction,
	refund: null,
};

const wholePreview = {
	eligible: true,
	reason: null,
	message: null,
	amount: '100.00',
	currency: 'EUR',
	refunded_amount: '0.00',
	transaction,
	refund: null,
};

const ada = {
	participant_id: 4,
	name: 'Ada Lovelace',
	email: 'ada@example.com',
	available: true,
};

function detail( overrides = {} ) {
	return {
		id: 1,
		reference: 'AE2671B5',
		position: 1,
		status: 'confirmed',
		attended_at: null,
		event_date_id: 12,
		ticket_type_name: 'Weekend',
		signup_id: 5,
		purchaser: ada,
		holder: ada,
		holder_is_purchaser: true,
		sessions: [
			{
				id: 31,
				option_id: 8,
				name: 'Pottery workshop',
				status: 'confirmed',
				start: '2026-12-12 10:00:00',
				end: '2026-12-12 12:00:00',
				refund: null,
				refundable: sessionPreview,
			},
			{
				id: 32,
				option_id: 9,
				name: 'Dinner',
				status: 'confirmed',
				start: null,
				end: null,
				refund: null,
				refundable: {
					...sessionPreview,
					eligible: false,
					reason: 'session_amount_unknown',
					message:
						'What was paid for this session can’t be established from the purchase records, so it can’t be refunded on its own.',
					amount: null,
				},
			},
		],
		refund: wholePreview,
		...overrides,
	};
}

const pendingSessionRefund = {
	id: 9,
	ticket_id: 1,
	scope: 'activity',
	activity_id: 31,
	activity_name: 'Pottery workshop',
	status: 'pending',
	holds_admission: false,
	holds_session: true,
	error_message: null,
};

afterEach( () => {
	jest.resetAllMocks();
} );

describe( 'sessionWhenLabel', () => {
	it( 'gives no time for a session without a linked schedule item', () => {
		expect( sessionWhenLabel( { start: null, end: null } ) ).toBe( '' );
	} );

	it( 'gives the start alone for a session without a known end', () => {
		const label = sessionWhenLabel( {
			start: '2026-12-12 22:00:00',
			end: null,
		} );
		expect( label ).toMatch( /2026/ );
		expect( label ).not.toMatch( /–/ );
	} );

	it( 'gives only the end time when the session ends the same day', () => {
		const [ start, end ] = sessionWhenLabel( {
			start: '2026-12-12 10:00:00',
			end: '2026-12-12 12:00:00',
		} ).split( ' – ' );
		expect( start ).toMatch( /2026/ );
		expect( end ).toMatch( /12:00/ );
		expect( end ).not.toMatch( /2026/ );
	} );

	it( 'gives the full end date and time when the session ends on another day', () => {
		const [ start, end ] = sessionWhenLabel( {
			start: '2026-12-31 22:00:00',
			end: '2027-01-01 01:30:00',
		} ).split( ' – ' );
		expect( start ).toMatch( /2026/ );
		expect( end ).toMatch( /2027/ );
		expect( end ).toMatch( /1:30/ );
	} );
} );

describe( 'occurrenceWhenLabel', () => {
	it( 'gives no label for an occurrence without a date', () => {
		expect( occurrenceWhenLabel( { date: null } ) ).toBe( '' );
	} );

	it( 'gives the date alone when the occurrence has no time', () => {
		const label = occurrenceWhenLabel( {
			date: '2026-12-12',
			start_time: null,
			end_time: null,
		} );
		expect( label ).toMatch( /2026/ );
		expect( label ).not.toMatch( /:/ );
	} );

	it( 'gives the time range of a same-day occurrence', () => {
		const label = occurrenceWhenLabel( {
			date: '2026-12-12',
			start_time: '10:00:00',
			end_date: '2026-12-12',
			end_time: '12:00:00',
		} );
		expect( label ).toMatch( /–/ );
	} );
} );

describe( 'TicketDetail', () => {
	function renderDetail() {
		const onBack = jest.fn();
		render(
			<TicketDetail eventDateId={ 12 } ticketId={ 1 } onBack={ onBack } />
		);
		return { onBack };
	}

	it( 'lists who signed up, the holder when different, and every session', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( {
				holder: {
					participant_id: 7,
					name: 'Grace Hopper',
					email: 'grace@example.com',
					available: true,
				},
				holder_is_purchaser: false,
			} )
		);
		renderDetail();

		expect(
			await screen.findByRole( 'heading', { name: 'Ticket AE2671B5' } )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/get-tickets/12/tickets/1',
		} );
		expect( screen.getByText( /Ada Lovelace/ ) ).toBeInTheDocument();
		expect( screen.getByText( /Grace Hopper/ ) ).toBeInTheDocument();
		expect( screen.getByText( 'Pottery workshop' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Dinner' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Date and time not set' )
		).toBeInTheDocument();
	} );

	it( 'shows when an overnight session ends', async () => {
		const overnight = {
			...detail().sessions[ 0 ],
			start: '2026-12-31 22:00:00',
			end: '2027-01-01 01:30:00',
		};
		apiFetch.mockResolvedValueOnce( detail( { sessions: [ overnight ] } ) );
		renderDetail();

		expect(
			await screen.findByText( sessionWhenLabel( overnight ) )
		).toHaveTextContent( /2026.* – .*2027/ );
	} );

	it( 'explains a ticket kept after its registration was deleted and still offers its refund', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( { status: 'cancelled', attendance_removed: true } )
		);
		renderDetail();

		expect(
			await screen.findByText( 'Registration deleted' )
		).toBeInTheDocument();
		expect(
			screen.getByText( /Deleting it refunded nothing\./, {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: /^Refund ticket/ } )
		).toBeInTheDocument();
	} );

	it( 'lists the workshop dates selected in the purchase in Sessions', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( {
				sessions: [],
				occurrences: [
					{
						event_date_id: 40,
						name: 'Pottery series',
						status: 'confirmed',
						date: '2026-12-12',
						start_time: '10:00:00',
						end_date: '2026-12-12',
						end_time: '12:00:00',
						all_day: false,
					},
					{
						event_date_id: 42,
						name: 'Pottery series',
						status: 'confirmed',
						date: null,
						start_time: null,
						end_date: null,
						end_time: null,
						all_day: false,
					},
				],
			} )
		);
		const { container } = render(
			<TicketDetail
				eventDateId={ 12 }
				ticketId={ 1 }
				onBack={ jest.fn() }
			/>
		);
		await screen.findAllByText( 'Pottery series' );

		expect(
			container.querySelectorAll( 'li[data-event-date-id]' )
		).toHaveLength( 2 );
		expect(
			screen.getByText( 'Date and time not set' )
		).toBeInTheDocument();
		expect(
			screen.queryByText( 'No sessions are booked on this ticket.' )
		).not.toBeInTheDocument();
	} );

	it( 'offers a session refund where the amount is proven and a reason where it is not', async () => {
		apiFetch.mockResolvedValueOnce( detail() );
		renderDetail();
		await screen.findByText( 'Pottery workshop' );

		expect(
			screen.getAllByRole( 'button', { name: /Refund session/ } )
		).toHaveLength( 1 );
		expect(
			screen.getByText( /can’t be established from the purchase records/ )
		).toBeInTheDocument();
	} );

	it( 'blocks the ticket refund while a session refund is in progress and says why', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( {
				sessions: [
					{
						...detail().sessions[ 0 ],
						refund: pendingSessionRefund,
					},
				],
				refund: {
					...wholePreview,
					eligible: false,
					reason: 'session_refund_in_progress',
					message:
						'A refund of one of this ticket’s sessions is in progress. Wait for its outcome before refunding the ticket.',
					amount: null,
				},
			} )
		);
		renderDetail();

		expect(
			await screen.findByText(
				/A refund of one of this ticket’s sessions is in progress/
			)
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^Refund ticket/ } )
		).not.toBeInTheDocument();
		expect( screen.getByText( 'Refund pending' ) ).toBeInTheDocument();
	} );

	it( 'shows what is left to refund after a session refund completed', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( {
				sessions: [
					{
						...detail().sessions[ 0 ],
						refund: { ...pendingSessionRefund, status: 'refunded' },
						refundable: {
							...sessionPreview,
							eligible: false,
							message: 'This session was already refunded.',
						},
					},
				],
				refund: {
					...wholePreview,
					amount: '70.00',
					refunded_amount: '30.00',
				},
			} )
		);
		renderDetail();

		expect(
			await screen.findByRole( 'button', {
				name: /Refund ticket \(.*70\.00\)/,
			} )
		).toBeInTheDocument();
		expect(
			screen.getByText( /30\.00.*already refunded/ )
		).toBeInTheDocument();
	} );

	it( 'reloads the ticket after a session refund was requested', async () => {
		apiFetch
			.mockResolvedValueOnce( detail() )
			.mockResolvedValueOnce( sessionPreview )
			.mockResolvedValueOnce( pendingSessionRefund )
			.mockResolvedValueOnce( detail() );
		renderDetail();
		await screen.findByText( 'Pottery workshop' );

		fireEvent.click(
			screen.getByRole( 'button', { name: /Refund session/ } )
		);
		const dialog = await screen.findByRole( 'dialog' );
		await within( dialog ).findByText( /30\.00 to refund/ );
		await act( async () => {
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Refund session',
				} )
			);
		} );

		const posts = apiFetch.mock.calls.filter(
			( [ args ] ) => args.method === 'POST'
		);
		expect( posts ).toHaveLength( 1 );
		expect( posts[ 0 ][ 0 ] ).toMatchObject( {
			path: '/fair-events/v1/ticket-sessions/31/refund',
			data: { expected_amount: '30.00' },
		} );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/get-tickets/12/tickets/1',
		} );
	} );

	it( 'cancels a ticket after naming it and the money, and reloads it', async () => {
		apiFetch
			.mockResolvedValueOnce( detail() )
			.mockResolvedValueOnce( {
				ticket_id: 1,
				status: 'cancelled',
				changed: true,
			} )
			.mockResolvedValueOnce( detail( { status: 'cancelled' } ) );
		renderDetail();

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Cancel ticket' } )
		);
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Cancel ticket AE2671B5',
		} );
		expect( dialog ).toHaveTextContent( 'Held by Ada Lovelace.' );
		expect( dialog ).toHaveTextContent( 'If money is due' );
		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Cancel ticket',
		} );
		await act( async () => {
			fireEvent.click( confirm );
			fireEvent.click( confirm );
		} );

		expect(
			apiFetch.mock.calls.filter( ( [ args ] ) => args.method === 'POST' )
		).toEqual( [
			[ { path: '/fair-events/v1/tickets/1/revoke', method: 'POST' } ],
		] );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect(
			document.querySelector( '.components-notice__content' )
		).toHaveTextContent( 'Ticket AE2671B5 was cancelled.' );
		expect(
			screen.queryByRole( 'button', { name: 'Cancel ticket' } )
		).not.toBeInTheDocument();
	} );

	it( 'cancels one refunded session, keeping the dialog open on an error', async () => {
		apiFetch
			.mockResolvedValueOnce(
				detail( {
					sessions: [
						{
							...detail().sessions[ 0 ],
							refund: {
								...pendingSessionRefund,
								status: 'refunded',
							},
							refundable: { ...sessionPreview, eligible: false },
						},
					],
				} )
			)
			.mockRejectedValueOnce( { message: 'Try again later.' } )
			.mockResolvedValueOnce( { status: 'cancelled', changed: true } )
			.mockResolvedValueOnce( detail() );
		renderDetail();

		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Cancel session Pottery workshop on ticket AE2671B5',
			} )
		);
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Cancel session Pottery workshop — ticket AE2671B5',
		} );
		expect( dialog ).toHaveTextContent( 'It was refunded already.' );
		const confirm = () =>
			act( async () => {
				fireEvent.click(
					within( dialog ).getByRole( 'button', {
						name: 'Cancel session',
					} )
				);
			} );
		await confirm();
		expect(
			dialog.querySelector( '.components-notice__content' )
		).toHaveTextContent( 'Try again later.' );

		await confirm();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/ticket-sessions/31/revoke',
			method: 'POST',
		} );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'offers no cancellation while a refund is in progress', async () => {
		apiFetch.mockResolvedValueOnce(
			detail( {
				sessions: [
					{
						...detail().sessions[ 0 ],
						refund: pendingSessionRefund,
					},
				],
			} )
		);
		renderDetail();

		expect(
			await screen.findByText( /can be cancelled once its outcome/ )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^Cancel/ } )
		).not.toBeInTheDocument();
	} );

	it( 'reports a ticket that can’t be loaded and returns to the List', async () => {
		apiFetch.mockRejectedValueOnce( { message: 'Ticket not found.' } );
		const { onBack } = renderDetail();

		fireEvent.click(
			await screen.findByRole( 'button', { name: '← Back to List' } )
		);
		expect(
			document.querySelector( '.components-notice__content' )
		).toHaveTextContent( 'Ticket not found.' );
		expect( onBack ).toHaveBeenCalled();
	} );
} );

describe( 'holder history', () => {
	const grace = {
		participant_id: 7,
		name: 'Grace Hopper',
		email: 'g@x.test',
	};
	const transfers = [
		{
			id: 1,
			transferred_at: '2027-01-01T10:00:00+00:00',
			from: {
				participant_id: 4,
				name: 'Ada Lovelace',
				email: 'a@x.test',
			},
			to: grace,
			by: 'Olga Organizer',
		},
		{
			id: 2,
			transferred_at: '2027-01-02T11:30:00+00:00',
			from: grace,
			to: null,
			by: null,
		},
	];
	const historyPath = '/fair-audience/v1/event-dates/15/tickets/1';

	// The ticket is a series pass on date 15, opened from the List of 12.
	function mockTicket( history ) {
		apiFetch.mockImplementation( ( { path } ) =>
			path === historyPath
				? history()
				: Promise.resolve( detail( { event_date_id: 15 } ) )
		);
	}

	const renderTicket = () =>
		render(
			<TicketDetail
				eventDateId={ 12 }
				ticketId={ 1 }
				onBack={ jest.fn() }
			/>
		);

	beforeEach( () => {
		window.fairEventsManageEventData = { audienceUrl: '/audience' };
	} );

	afterEach( () => {
		delete window.fairEventsManageEventData;
	} );

	it( 'lists every change, oldest first, naming who can’t be named', async () => {
		mockTicket( () => Promise.resolve( { ticket: { transfers } } ) );
		const { container } = renderTicket();
		await screen.findByText( 'Changed by: Olga Organizer' );

		const rows = container.querySelectorAll(
			'.fair-events-ticket-detail__holder-history li'
		);
		expect( rows ).toHaveLength( 2 );
		expect( rows[ 0 ] ).toHaveTextContent(
			/January 1, 2027.*Previous holder: Ada Lovelace \(a@x\.test\)New holder: Grace Hopper \(g@x\.test\)Changed by: Olga Organizer/
		);
		expect( rows[ 1 ] ).toHaveTextContent(
			/January 2, 2027.*Previous holder: Grace Hopper \(g@x\.test\)New holder: UnavailableChanged by: Unavailable/
		);
	} );

	it( 'says when no change was recorded', async () => {
		mockTicket( () => Promise.resolve( { ticket: { transfers: [] } } ) );
		renderTicket();
		expect(
			await screen.findByText( 'No holder changes recorded.' )
		).toBeInTheDocument();
	} );

	it.each( [
		[ 'fails to load', () => Promise.reject( new Error( 'Offline' ) ) ],
		[ 'is not in the answer', () => Promise.resolve( { ticket: {} } ) ],
	] )(
		'keeps the ticket usable when its history %s',
		async ( _, history ) => {
			mockTicket( history );
			renderTicket();
			expect(
				await screen.findByText(
					/The holder history could not be loaded/,
					{
						selector: '.components-notice__content',
					}
				)
			).toBeInTheDocument();
			expect(
				screen.queryByText( 'No holder changes recorded.' )
			).not.toBeInTheDocument();
			expect(
				screen.getByRole( 'button', { name: /^Refund ticket/ } )
			).toBeInTheDocument();
		}
	);

	it( 'explains the missing history without Fair Audience', async () => {
		delete window.fairEventsManageEventData;
		mockTicket( () => Promise.resolve( { ticket: { transfers } } ) );
		renderTicket();
		expect(
			await screen.findByText( /Fair Audience is not active/ )
		).toBeInTheDocument();
		expect( apiFetch ).not.toHaveBeenCalledWith( { path: historyPath } );
	} );
} );

describe( 'SessionRefundModal', () => {
	const session = detail().sessions[ 0 ];

	function renderModal() {
		const onRefunded = jest.fn();
		const onClose = jest.fn();
		render(
			<SessionRefundModal
				session={ session }
				ticketLabel="AE2671B5"
				holderName="Ada Lovelace"
				whenLabel="Dec 12, 2026 10:00 am"
				onClose={ onClose }
				onRefunded={ onRefunded }
			/>
		);
		return { onRefunded, onClose };
	}

	it( 'shows the session, amount, currency and effect before confirming', async () => {
		apiFetch.mockResolvedValueOnce( sessionPreview );
		renderModal();

		const dialog = await screen.findByRole( 'dialog', {
			name: 'Refund session Pottery workshop — ticket AE2671B5',
		} );
		await within( dialog ).findByText( /30\.00 to refund/ );
		expect( dialog ).toHaveTextContent( 'Pottery workshop — Dec 12, 2026' );
		expect( dialog ).toHaveTextContent( 'EUR' );
		expect( dialog ).toHaveTextContent(
			'the session stays booked and keeps its place'
		);
		expect( dialog ).toHaveTextContent(
			'The ticket stays valid for its other sessions'
		);
	} );

	it( 'shows the new amount instead of refunding a stale one', async () => {
		apiFetch
			.mockResolvedValueOnce( sessionPreview )
			.mockRejectedValueOnce( {
				code: 'refund_changed',
				message: 'The amount to refund changed since this was shown.',
				data: {
					status: 409,
					preview: { ...sessionPreview, amount: '20.00' },
				},
			} );
		const { onRefunded } = renderModal();
		await screen.findByText( /30\.00 to refund/ );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund session' } )
			);
		} );

		expect(
			await screen.findByText( /20\.00 to refund/ )
		).toBeInTheDocument();
		expect(
			document.querySelector( '.components-notice__content' )
		).toHaveTextContent( /The amount to refund changed/ );
		expect( onRefunded ).not.toHaveBeenCalled();
	} );

	it( 'explains an unavailable session without a confirmation', async () => {
		apiFetch.mockResolvedValueOnce( {
			...sessionPreview,
			eligible: false,
			message: 'This session was already refunded.',
			amount: null,
		} );
		renderModal();

		expect(
			await screen.findByRole( 'button', { name: 'Refund session' } )
		).toBeDisabled();
		expect(
			document.querySelector( '.components-notice__content' )
		).toHaveTextContent( /This session was already refunded/ );
	} );
} );

describe( 'TicketRefundModal after a session refund', () => {
	it( 'shows what remains and what was already refunded, and sends that amount', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				...wholePreview,
				amount: '70.00',
				refunded_amount: '30.00',
			} )
			.mockResolvedValueOnce( {
				id: 12,
				status: 'pending',
				scope: 'ticket',
			} );
		render(
			<TicketRefundModal
				ticket={ { id: 1 } }
				ticketLabel="Ticket AE2671B5"
				holderName="Ada Lovelace"
				onClose={ jest.fn() }
				onRefunded={ jest.fn() }
			/>
		);

		const dialog = await screen.findByRole( 'dialog' );
		await within( dialog ).findByText( /70\.00 to refund/ );
		expect( dialog ).toHaveTextContent( /30\.00 already refunded/ );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refund ticket' } )
			);
		} );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/tickets/1/refund',
			method: 'POST',
			data: { expected_amount: '70.00' },
		} );
	} );
} );

describe( 'purchase payment history', () => {
	it( 'names a session refund by its session and ticket', () => {
		expect(
			refundForLabel(
				{ tickets: [ { id: 1, reference: 'AE2671B5' } ] },
				pendingSessionRefund
			)
		).toBe( 'Refund of session Pottery workshop on ticket AE2671B5' );
	} );
} );
