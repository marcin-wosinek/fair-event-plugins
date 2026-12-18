/**
 * Fair Events next to Fair Payments Connector (#2740).
 *
 * While both plugins are active the Connector owns every Mollie payment:
 * its webhook is the only handler of the shared URL, it processes group fee
 * and ticket payments alike, and Fair Events confirms the ticket purchase
 * once through its existing hook. A ticket bought while Fair Events ran
 * alone is, after the Connector returns, seen by the integrations that read
 * Connector payment data: participant linking, Fair Finance reconciliation
 * and the transaction export connected sites import.
 *
 * Payments run against the Mollie double from e2e/mu-plugins. Group fee
 * payments start from the public fee payment page, ticket payments from the
 * public get-tickets route, and Mollie's notifications go to the shared
 * webhook URL.
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event';
import {
	notify,
	setConnector,
	storedTransactions,
	takeMollieRequests,
} from '../../../../e2e/support/standalone-payments.js';
import {
	ADMIN_BASIC_AUTH_HEADERS as adminHeaders,
	runScriptAsync,
	wpCliAsync,
} from '../../../../e2e/support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const WEBHOOK_ROUTE = '/fair-payments-connector/v1/webhook';

/**
 * The classes whose methods handle the shared webhook route, one per
 * registered handler.
 *
 * @return {Promise<string[]>} Class names.
 */
async function webhookHandlers() {
	const stdout = await wpCliAsync( [
		'eval',
		`$routes = rest_get_server()->get_routes();
		$handlers = isset( $routes['${ WEBHOOK_ROUTE }'] ) ? $routes['${ WEBHOOK_ROUTE }'] : array();
		echo 'HANDLERS:' . wp_json_encode( array_map( static function ( $handler ) {
			return is_array( $handler['callback'] ) && is_object( $handler['callback'][0] ) ? get_class( $handler['callback'][0] ) : 'other';
		}, $handlers ) );`,
	] );
	return JSON.parse( stdout.match( /HANDLERS:(.*)/ )[ 1 ] );
}

test.describe.serial( 'Fair Events with the Connector active', () => {
	// Every check drives the site through WP-CLI calls that take seconds.
	test.describe.configure( { timeout: 240 * 1000 } );

	const run = Date.now();
	let api;
	let event;
	let groupId;
	let feeId;
	let budgetId;
	let entryId;
	const signupIds = [];
	const transactionIds = [];
	const participantIds = [];

	async function read( path ) {
		const res = await api.get( `/wp-json/${ path }`, {
			headers: adminHeaders,
		} );
		expect( res.status(), `${ path }: ${ await res.text() }` ).toBe( 200 );
		return res.json();
	}

	async function write( path, data, method = 'post' ) {
		const res = await api[ method ]( `/wp-json/${ path }`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), `${ path }: ${ await res.text() }` ).toBeTruthy();
		return res.json();
	}

	const signups = () =>
		read( `fair-events/v1/get-tickets?event_date=${ event.eventDateId }` );

	const mailTo = ( email ) =>
		read( `fair-e2e/v1/captured-mail?to=${ encodeURIComponent( email ) }` );

	// A paid ticket checkout by a new buyer, still waiting for Mollie.
	async function buyTicket( name ) {
		const email = `coexistence-${ name }-${ run }@example.test`;
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
				quantity: 1,
				name: 'Coexistence Buyer',
				email,
				idempotency_key: randomUUID(),
				_honeypot: '',
			},
		} );
		const body = await res.json();
		await visitor.dispose();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		expect( body.status ).toBe( 'payment_required' );
		transactionIds.push( body.transaction_id );
		const [ stored ] = await storedTransactions( [ body.transaction_id ] );
		expect( stored.status ).toBe( 'pending_payment' );
		return {
			email,
			transactionId: body.transaction_id,
			paymentId: stored.mollie_payment_id,
		};
	}

	// The buyer's single confirmed purchase, with one ticket and one mail.
	async function expectConfirmedOnce( sale ) {
		const bought = ( await signups() ).filter(
			( row ) => row.email === sale.email
		);
		expect( bought ).toHaveLength( 1 );
		expect( bought[ 0 ].status ).toBe( 'confirmed' );
		expect( bought[ 0 ].tickets ).toHaveLength( 1 );
		expect( Number( bought[ 0 ].transaction_id ) ).toBe(
			sale.transactionId
		);
		expect( await mailTo( sale.email ) ).toHaveLength( 1 );
		if ( ! signupIds.includes( Number( bought[ 0 ].id ) ) ) {
			signupIds.push( Number( bought[ 0 ].id ) );
		}
		if ( bought[ 0 ].participant_id ) {
			participantIds.push( Number( bought[ 0 ].participant_id ) );
		}
		return bought[ 0 ];
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		event = await createTicketedEvent( requestSender( api, adminHeaders ), {
			title: `Connector coexistence ${ run }`,
			date: { start_date: '2035-11-21' },
			tickets: { types: [ { name: 'Standard', price: 20 } ] },
		} );
		await takeMollieRequests( api );
	} );

	test.afterAll( async () => {
		await setConnector( true );
		await runScriptAsync(
			'payment-lifecycle.php',
			'E2E_PAYMENT_LIFECYCLE',
			[ 'cleanup', JSON.stringify( { signupIds, transactionIds } ) ]
		).catch( () => {} );
		const remove = ( path ) =>
			api.delete( `/wp-json/${ path }`, { headers: adminHeaders } );
		if ( entryId ) {
			await remove( `fair-finance/v1/financial-entries/${ entryId }` );
		}
		if ( budgetId ) {
			await remove( `fair-finance/v1/budgets/${ budgetId }` );
		}
		if ( feeId ) {
			await remove( `fair-audience/v1/fees/${ feeId }` );
		}
		for ( const id of signupIds ) {
			await remove( `fair-events/v1/get-tickets/${ id }` );
		}
		for ( const id of new Set( participantIds ) ) {
			await remove( `fair-audience/v1/participants/${ id }` );
		}
		if ( groupId ) {
			await remove( `fair-audience/v1/groups/${ groupId }` );
		}
		await remove( `wp/v2/fair_event/${ event.postId }?force=true` );
		await api.dispose();
	} );

	test( 'the Connector is the only handler of the shared webhook, and Fair Events takes over only while it is inactive', async () => {
		expect( await webhookHandlers() ).toEqual( [
			'FairPaymentsConnector\\API\\WebhookEndpoint',
		] );

		await setConnector( false );
		try {
			expect( await webhookHandlers() ).toEqual( [
				'FairEvents\\API\\PaymentWebhookController',
			] );
		} finally {
			await setConnector( true );
		}
		expect( await webhookHandlers() ).toEqual( [
			'FairPaymentsConnector\\API\\WebhookEndpoint',
		] );
	} );

	test( 'the Connector processes a group fee and a ticket on one site, and the ticket is confirmed once', async () => {
		// A group with one member owing a fee.
		groupId = (
			await write( 'fair-audience/v1/groups', {
				name: `Coexistence members ${ run }`,
			} )
		).id;
		const memberEmail = `coexistence-member-${ run }@example.test`;
		const member = await write( 'fair-audience/v1/participants', {
			name: 'Coexistence',
			surname: 'Member',
			email: memberEmail,
			email_profile: 'minimal',
		} );
		participantIds.push( member.id );
		await write( `fair-audience/v1/groups/${ groupId }/participants`, {
			participant_id: member.id,
		} );
		feeId = (
			await write( 'fair-audience/v1/fees', {
				name: `Coexistence fee ${ run }`,
				group_id: groupId,
				amount: 25,
			} )
		).id;
		const feePayment = () =>
			read( `fair-audience/v1/fees/${ feeId }/payments` ).then(
				( rows ) =>
					rows.find(
						( row ) => Number( row.participant_id ) === member.id
					)
			);
		const owed = await feePayment();
		expect( owed.status ).toBe( 'pending' );

		// The member pays from the public fee payment page.
		const { url } = await read(
			`fair-audience/v1/fees/${ feeId }/payments/${ owed.id }/payment-url`
		);
		const page = new URL( url );
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const paid = await visitor.post( page.pathname + page.search, {
			form: { pay_fee: '1' },
			maxRedirects: 0,
		} );
		const paidStatus = paid.status();
		const paidBody = await paid.text();
		await visitor.dispose();
		expect( paidStatus, paidBody ).toBe( 302 );
		const feeTransactionId = Number(
			( await feePayment() ).transaction_id
		);
		expect( feeTransactionId ).toBeGreaterThan( 0 );
		transactionIds.push( feeTransactionId );
		const [ feeStored ] = await storedTransactions( [ feeTransactionId ] );
		expect( feeStored.status ).toBe( 'pending_payment' );

		// A buyer pays for a ticket meanwhile.
		const sale = await buyTicket( 'ticket' );

		// Mollie reports both payments, and repeats itself.
		for ( let delivery = 0; delivery < 2; delivery++ ) {
			for ( const paymentId of [
				feeStored.mollie_payment_id,
				sale.paymentId,
			] ) {
				const res = await notify( api, paymentId );
				expect( res.status(), await res.text() ).toBe( 200 );
			}
		}

		// The Connector asked Mollie; Fair Events never did.
		expect( await takeMollieRequests( api ) ).toEqual( [] );
		expect(
			( await storedTransactions( [ feeTransactionId ] ) )[ 0 ].status
		).toBe( 'paid' );

		const settled = await feePayment();
		expect( settled.status ).toBe( 'paid' );
		expect( Number( settled.transaction_id ) ).toBe( feeTransactionId );
		const feeTransaction = await read(
			`fair-payments-connector/v1/transactions/${ feeTransactionId }`
		);
		expect( feeTransaction ).toMatchObject( {
			status: 'paid',
			amount: 25,
			participant_id: member.id,
		} );

		const bought = await expectConfirmedOnce( sale );
		expect( bought.payment_history.paid_amount ).toBe( 20 );
		expect(
			await read(
				`fair-payments-connector/v1/transactions/${ sale.transactionId }`
			)
		).toMatchObject( {
			status: 'paid',
			event_date_id: event.eventDateId,
		} );
	} );

	test( 'a ticket bought while Fair Events ran alone reaches participant linking, reconciliation and the transaction export', async () => {
		budgetId = (
			await write( 'fair-finance/v1/budgets', {
				name: `Coexistence budget ${ run }`,
			} )
		).id;
		await write(
			`fair-events/v1/event-dates/${ event.eventDateId }/budget`,
			{ budget_id: budgetId },
			'put'
		);

		await setConnector( false );
		let sale;
		try {
			sale = await buyTicket( 'standalone' );
			const res = await notify( api, sale.paymentId );
			expect( res.status(), await res.text() ).toBe( 200 );
			// Fair Events asked Mollie itself.
			expect(
				( await takeMollieRequests( api ) ).length
			).toBeGreaterThan( 0 );
		} finally {
			await setConnector( true );
		}
		const bought = await expectConfirmedOnce( sale );
		const participantId = Number( bought.participant_id );
		expect( participantId ).toBeGreaterThan( 0 );

		// Participant linking: the Connector names the buyer, and the
		// buyer's activity lists the payment.
		const transaction = await read(
			`fair-payments-connector/v1/transactions/${ sale.transactionId }`
		);
		expect( transaction ).toMatchObject( {
			id: sale.transactionId,
			mollie_payment_id: sale.paymentId,
			status: 'paid',
			amount: 20,
			testmode: true,
			event_date_id: event.eventDateId,
			participant_id: participantId,
		} );
		expect( transaction.participant?.id ).toBe( participantId );
		expect( transaction.line_items ).toHaveLength( 1 );
		const activity = await read(
			`fair-audience/v1/participants/${ participantId }/activity`
		);
		expect(
			activity.purchases.flatMap( ( purchase ) =>
				purchase.payments.map( ( payment ) => payment.transaction_id )
			)
		).toContain( sale.transactionId );

		// Reconciliation: a payout matched to the payment is attributed to
		// the event's budget.
		entryId = (
			await write( 'fair-finance/v1/financial-entries', {
				amount: 20,
				entry_type: 'income',
				entry_date: '2026-01-01',
				description: `Coexistence payout ${ run }`,
			} )
		).id;
		const matched = await write(
			`fair-finance/v1/financial-entries/${ entryId }/match`,
			{ transaction_id: sale.transactionId }
		);
		expect( matched.budget_id ).toBe( budgetId );

		// The transaction export connected sites import lists it.
		const token = await write(
			'fair-payments-connector/v1/admin/api-tokens',
			{
				label: `Coexistence export ${ run }`,
				scopes: [ 'transactions:read' ],
			}
		);
		try {
			const since = new Date( Date.now() - 2 * 24 * 3600 * 1000 )
				.toISOString()
				.slice( 0, 10 );
			const res = await api.get(
				`/wp-json/fair-payments-connector/v1/external/transactions?from=${ since }&per_page=200`,
				{ headers: { Authorization: `Bearer ${ token.token }` } }
			);
			expect( res.status(), await res.text() ).toBe( 200 );
			const { transactions } = await res.json();
			expect(
				transactions.find(
					( row ) => row.mollie_payment_id === sale.paymentId
				)
			).toMatchObject( {
				id: sale.transactionId,
				amount: 20,
				status: 'paid',
				testmode: true,
				event_date_id: event.eventDateId,
			} );
		} finally {
			await api.delete(
				`/wp-json/fair-payments-connector/v1/admin/api-tokens/${ token.id }`,
				{ headers: adminHeaders }
			);
		}
	} );
} );
