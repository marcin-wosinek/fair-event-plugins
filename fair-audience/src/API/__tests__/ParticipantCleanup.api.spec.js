/**
 * Playwright API tests for removing a person from the records of every
 * plugin (#2943): deleting and anonymizing a profile, what stays, that
 * nothing links the records again, work that waits for an inactive or
 * removed plugin, and the repair of older links.
 *
 * Records are seeded through their owners and read from the tables with
 * participant-cleanup.php, so they can be read while a plugin is inactive.
 */

import { test, expect, request } from '@playwright/test';
import { eventFixtures } from '../../../../e2e/support/event-fixtures.js';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';
import {
	ADMIN_BASIC_AUTH_HEADERS as adminHeaders,
	runScriptAsync,
	wpCliAsync,
} from '../../../../e2e/support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const CLEANUP = '/fair-audience/v1/participant-cleanup';

test.describe( 'Participant cleanup across plugins (#2943)', () => {
	test.describe.configure( { timeout: 180_000 } );

	let api;
	let send;
	let event;
	const fixtures = eventFixtures();
	const seeded = [];
	const stamp = `${ Date.now() }-${ Math.random().toString( 36 ).slice( 2 ) }`;
	let people = 0;

	const script = ( action, input = {} ) =>
		runScriptAsync( 'participant-cleanup.php', 'E2E_PARTICIPANT_CLEANUP', [
			action,
			JSON.stringify( input ),
		] );
	const plugin = ( action, ...slugs ) =>
		wpCliAsync( [ 'plugin', action, ...slugs ] );
	const person = async ( label ) => {
		const email = `cleanup-${ label }-${ ++people }-${ stamp }@example.test`;
		fixtures.participantEmail( email );
		const { id } = await send( 'POST', '/fair-audience/v1/participants', {
			name: 'Synthetic',
			surname: 'Buyer',
			email,
		} );
		return { id, email };
	};
	/** A person and someone else whose records carry the same email. */
	const seed = async ( label ) => {
		const target = await person( label );
		const other = await person( `${ label }-other` );
		const ids = await script( 'seed', {
			participant_id: target.id,
			other_id: other.id,
			email: target.email,
			event_date_id: event.eventDateId,
		} );
		seeded.push( ids );
		return { ...target, other, ids };
	};
	const remove = ( id, query = '' ) =>
		send( 'DELETE', `/fair-audience/v1/participants/${ id }${ query }` );
	const anonymize = ( id ) =>
		send( 'POST', '/fair-e2e/v1/ticket-units/transition', {
			action: 'anonymize',
			participant_id: id,
		} );
	const queueOf = ( state, id ) =>
		state.queue
			.filter( ( row ) => Number( row.participant_id ) === id )
			.map( ( row ) => [ row.plugin, row.action, row.status ] );

	/** What both actions change, and everything they leave alone. */
	function expectDetached( before, after, { identity, responses } ) {
		const cleared = {
			participant_id: null,
			participant_link_state: 'cleared',
		};
		const copied = identity
			? { name: '', surname: '', email: '', mailing_opt_in: '0' }
			: {};
		expect( after.signups ).toEqual( [
			{ ...before.signups[ 0 ], ...cleared, ...copied },
			before.signups[ 1 ],
		] );

		const [ kept, givenAway, received ] = before.tickets;
		const purchaser = {
			purchaser_participant_id: null,
			purchaser_link_state: 'cleared',
		};
		const holder = {
			holder_participant_id: null,
			holder_link_state: 'cleared',
		};
		expect( after.tickets ).toEqual( [
			{ ...kept, ...purchaser, ...holder },
			{ ...givenAway, ...purchaser },
			{ ...received, ...holder },
		] );
		expect( after.transfers ).toEqual( [
			{
				...before.transfers[ 0 ],
				from_participant_id: null,
				from_link_state: 'cleared',
			},
			{
				...before.transfers[ 1 ],
				to_participant_id: null,
				to_link_state: 'cleared',
			},
		] );

		if ( responses === 'erased' ) {
			expect( after.submissions[ 0 ] ).toBeNull();
		} else {
			expect( after.submissions[ 0 ] ).toEqual( {
				...before.submissions[ 0 ],
				...cleared,
			} );
			expect( after.submissions[ 0 ].answers ).toBe( 1 );
		}
		expect( after.submissions[ 1 ] ).toEqual( before.submissions[ 1 ] );

		const { participant_id: named, ...metadata } =
			before.transactions[ 0 ].metadata;
		expect( named ).toBeTruthy();
		if ( identity ) {
			delete metadata.email;
		}
		expect( after.transactions ).toEqual( [
			{
				...before.transactions[ 0 ],
				...cleared,
				metadata,
			},
			before.transactions[ 1 ],
		] );
		expect( after.entries ).toEqual( [
			{
				...before.entries[ 0 ],
				...cleared,
			},
			before.entries[ 1 ],
		] );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		send = requestSender( api, adminHeaders );
		event = await createTicketedEvent( send, {
			title: `Participant cleanup ${ stamp }`,
			date: { start_date: '2035-09-01' },
			tickets: {
				types: [ { name: 'Standard', capacity: 100, price: 0 } ],
			},
			track: fixtures,
		} );
	} );

	test.afterAll( async () => {
		await plugin(
			'activate',
			'fair-events',
			'fair-events-experimental',
			'fair-payments-connector',
			'fair-payments-connector-experimental',
			'fair-finance',
			'fair-audience',
			'fair-form'
		);
		const all = {};
		for ( const ids of seeded ) {
			for ( const [ kind, list ] of Object.entries( ids ) ) {
				all[ kind ] = [ ...( all[ kind ] || [] ), ...list ];
			}
		}
		await script( 'remove', all );
		await script( 'cron' );
		fixtures.remove();
		await api.dispose();
	} );

	for ( const [ label, act, outcome ] of [
		[
			'deleting a profile detaches its records and keeps its responses',
			( id ) => remove( id ),
			{ identity: false, responses: 'kept' },
		],
		[
			'deleting a profile with its responses erases only those',
			( id ) => remove( id, '?erase_responses=true' ),
			{ identity: false, responses: 'erased' },
		],
		[
			'anonymizing a profile also deletes the copied identity',
			( id ) => anonymize( id ),
			{ identity: true, responses: 'erased' },
		],
	] ) {
		test( `${ label }, and nothing links them again`, async () => {
			const { id, email, ids } = await seed( 'action' );
			const before = await script( 'state', ids );
			await act( id );

			const after = await script( 'state', ids );
			expectDetached( before, after, outcome );
			expect( queueOf( after, id ) ).toEqual( [] );

			// Someone new uses the address, and every automatic match runs.
			const { id: newId } = await send(
				'POST',
				'/fair-audience/v1/participants',
				{ name: 'Someone', surname: 'New', email }
			);
			expect( newId ).not.toBe( id );
			await script( 'relink', { ...ids, participant_id: newId } );
			const later = await script( 'state', ids );
			for ( const kind of Object.keys( ids ) ) {
				expect( later[ kind ], kind ).toEqual( after[ kind ] );
			}

			// Deleting the new profile finds nothing of the old one.
			await remove( newId, '?erase_responses=true' );
			expect( ( await script( 'state', ids ) ).submissions ).toEqual(
				after.submissions
			);
		} );
	}

	test( 'a payment confirmed after anonymization records the outcome and no person', async () => {
		const priced = await createTicketedEvent( send, {
			title: `Participant cleanup paid ${ stamp }`,
			date: { start_date: '2035-09-02' },
			tickets: {
				types: [ { name: 'Standard', capacity: 10, price: 15 } ],
			},
			track: fixtures,
		} );
		const email = `cleanup-paid-${ stamp }@example.test`;
		fixtures.participantEmail( email );
		const res = await api.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: priced.eventDateId,
				ticket_type_id: priced.typeIds[ 0 ],
				name: 'Synthetic',
				email,
				quantity: 1,
				_honeypot: '',
			},
		} );
		const { transaction_id: transactionId } = await res.json();
		const [ signup ] = await send(
			'GET',
			`/fair-events/v1/get-tickets?event_date=${ priced.eventDateId }`
		);
		const ids = {
			signups: [ Number( signup.id ) ],
			transactions: [ transactionId ],
		};
		const before = await script( 'state', ids );
		const id = Number( before.signups[ 0 ].participant_id );
		expect( id ).toBeGreaterThan( 0 );
		expect( before.transactions[ 0 ].participant_link_state ).toBe(
			'linked'
		);

		await anonymize( id );
		for ( let run = 0; run < 2; run++ ) {
			// Viewing the payment reads its outcome from Mollie, as the
			// webhook does.
			await send(
				'GET',
				`/fair-payments-connector/v1/transactions/${ transactionId }`
			);
			await send( 'POST', '/fair-e2e/v1/ticket-capacity/pay', {
				signup_id: ids.signups[ 0 ],
			} );
			const after = await script( 'state', ids );
			expect( after.signups[ 0 ] ).toMatchObject( {
				status: 'confirmed',
				participant_id: null,
				participant_link_state: 'cleared',
				name: '',
				email: '',
				amount: before.signups[ 0 ].amount,
			} );
			expect( after.transactions[ 0 ] ).toMatchObject( {
				status: 'paid',
				participant_id: null,
				participant_link_state: 'cleared',
				amount: before.transactions[ 0 ].amount,
			} );
			expect(
				JSON.stringify( after.transactions[ 0 ].metadata )
			).not.toContain( email );
		}
	} );

	test( 'work for an inactive plugin waits, can become an anonymization, and finishes on return', async () => {
		const { id, email, ids } = await seed( 'inactive' );
		const before = await script( 'state', ids );
		await plugin( 'deactivate', 'fair-form' );
		try {
			expect( await remove( id ) ).toMatchObject( {
				pending: [ 'fair-form' ],
			} );
			await script( 'cron' );
			const waiting = await script( 'state', ids );
			expect( queueOf( waiting, id ) ).toEqual( [
				[ 'fair-form', 'delete', 'waiting' ],
			] );
			expect( waiting.submissions ).toEqual( before.submissions );
			expect( JSON.stringify( waiting.queue ) ).not.toContain( email );

			const listed = await send( 'GET', CLEANUP );
			expect( listed.plugins[ 'fair-form' ].state ).toBe( 'inactive' );
			expect(
				listed.items.filter( ( item ) => item.participant_id === id )
			).toHaveLength( 1 );

			await send( 'POST', `${ CLEANUP }/${ id }/anonymize` );
			expect( queueOf( await script( 'state', ids ), id ) ).toEqual( [
				[ 'fair-form', 'anonymize', 'waiting' ],
			] );
		} finally {
			await plugin( 'activate', 'fair-form' );
		}
		await script( 'cron' );

		const after = await script( 'state', ids );
		expect( queueOf( after, id ) ).toEqual( [] );
		// The registration was detached before the request and stays so.
		expectDetached( before, after, {
			identity: false,
			responses: 'erased',
		} );
	} );

	for ( const [ slug, owner, pending ] of [
		[ 'fair-events', 'fair-events', [ 'fair-events' ] ],
		[ 'fair-finance', 'fair-finance', [ 'fair-finance' ] ],
		// Fair Events takes payments itself then, and owns transactions.
		[ 'fair-payments-connector', 'fair-events', [] ],
	] ) {
		test( `deleting while ${ slug } is inactive leaves nothing behind once it returns`, async () => {
			const { id, ids } = await seed( slug );
			const before = await script( 'state', ids );
			const companions = [
				'fair-events',
				'fair-payments-connector',
			].includes( slug )
				? [ `${ slug }-experimental` ]
				: [];
			await plugin( 'deactivate', ...companions, slug );
			try {
				expect( ( await remove( id ) ).pending ).toEqual( pending );
				const during = await script( 'state', ids );
				expect( queueOf( during, id ) ).toEqual(
					pending.map( () => [ owner, 'delete', 'waiting' ] )
				);
			} finally {
				await plugin( 'activate', slug, ...companions );
			}
			await script( 'cron' );
			const after = await script( 'state', ids );
			expect( queueOf( after, id ) ).toEqual( [] );
			expectDetached( before, after, {
				identity: false,
				responses: 'kept',
			} );
		} );
	}

	test( 'an organizer can still find and delete a detached response with its answers', async () => {
		const { id, ids } = await seed( 'detached' );
		await remove( id );
		const [ detached, other ] = ids.submissions;
		const listed = await send(
			'GET',
			`/fair-form/v1/questionnaire-responses?event_date_id=${ event.eventDateId }`
		);
		expect( JSON.stringify( listed ) ).toContain( 'Synthetic answer' );
		await send(
			'DELETE',
			`/fair-form/v1/questionnaire-responses/${ detached }`
		);
		const after = await script( 'state', {
			submissions: [ detached, other ],
		} );
		expect( after.submissions[ 0 ] ).toBeNull();
		expect( after.submissions[ 1 ].answers ).toBe( 1 );
	} );

	test( 'storage that is absent completes the work, storage that cannot be read does not', async () => {
		const table = 'fair_audience_questionnaire_submissions';
		const hidden = 'fair_e2e_hidden_submissions';
		const absent = await seed( 'absent' );
		await plugin( 'deactivate', 'fair-form' );
		try {
			await script( 'rename', { from: table, to: hidden } );
			try {
				expect( ( await remove( absent.id ) ).pending ).toEqual( [] );
			} finally {
				await script( 'rename', { from: hidden, to: table } );
			}
		} finally {
			await plugin( 'activate', 'fair-form' );
		}

		// An active owner that can't write reports a failure and keeps the
		// work; the erasure comes first, so the profile stays as well.
		const failing = await seed( 'failing' );
		await script( 'rename', { from: table, to: hidden } );
		try {
			const res = await api.delete(
				`/wp-json/fair-audience/v1/participants/${ failing.id }?erase_responses=true`,
				{ headers: adminHeaders }
			);
			expect( res.status() ).toBe( 500 );
		} finally {
			await script( 'rename', { from: hidden, to: table } );
		}
		expect(
			(
				await send(
					'GET',
					`/fair-audience/v1/participants/${ failing.id }`
				)
			).email
		).toBe( failing.email );
		expect(
			queueOf( await script( 'state', failing.ids ), failing.id )
		).toEqual( [] );
		await remove( failing.id, '?erase_responses=true' );
		expect(
			( await script( 'state', failing.ids ) ).submissions[ 0 ]
		).toBeNull();
	} );

	test( 'a request that stopped half-way is finished only when the profile is gone', async () => {
		const stayed = await seed( 'stayed' );
		const gone = await seed( 'gone' );
		await script( 'interrupt', {
			participant_id: stayed.id,
			action: 'delete',
		} );
		await script( 'interrupt', {
			participant_id: gone.id,
			action: 'delete',
			delete_profile: true,
		} );
		const before = await script( 'state', stayed.ids );
		await script( 'cron' );

		const kept = await script( 'state', stayed.ids );
		expect( kept.signups ).toEqual( before.signups );
		expect( queueOf( kept, stayed.id ) ).toEqual( [] );
		const finished = await script( 'state', gone.ids );
		expect( finished.signups[ 0 ].participant_id ).toBeNull();
		expect( queueOf( finished, gone.id ) ).toEqual( [] );
	} );

	test( 'work left from an earlier deletion never weakens an anonymization', async () => {
		const { id, ids } = await seed( 'stale' );
		const before = await script( 'state', ids );
		// As after restoring a backup of the profile only.
		await script( 'interrupt', {
			participant_id: id,
			action: 'delete',
			released: true,
		} );
		await script( 'cron' );
		expect( queueOf( await script( 'state', ids ), id ) ).toEqual( [
			[ 'fair-events', 'delete', 'failed' ],
		] );

		await anonymize( id );
		const after = await script( 'state', ids );
		expectDetached( before, after, {
			identity: true,
			responses: 'erased',
		} );
		expect( queueOf( after, id ) ).toEqual( [] );
	} );

	test( 'the repair clears only links to missing profiles, in batches, and nothing without a participant list', async () => {
		const { id, other, ids } = await seed( 'repair' );
		const missing = 2_000_000_000;
		const [ orphan, valid ] = ids.signups;
		await script( 'raw', [
			{ kind: 'signups', id: orphan, participant_id: missing },
			{ kind: 'signups', id: valid, participant_id: other.id },
		] );
		const before = await script( 'state', ids );
		expect( before.signups[ 0 ].email ).not.toBe( '' );

		for ( const participants of [ 'missing', 'empty' ] ) {
			expect(
				await script( 'repair', { restart: true, participants } )
			).toEqual( { results: [ 'unavailable' ] } );
			expect( ( await script( 'state', ids ) ).signups ).toEqual(
				before.signups
			);
		}

		// A pending erasure keeps its target.
		await script( 'repair', {
			restart: true,
			pending: [ missing ],
			limit: 1000,
			runs: 50,
		} );
		expect(
			( await script( 'state', ids ) ).signups[ 0 ].participant_id
		).toBe( String( missing ) );

		// One small batch leaves more to do; later runs resume.
		expect( await script( 'repair', { restart: true, limit: 1 } ) ).toEqual(
			{ results: [ 'more' ] }
		);
		await script( 'repair', { limit: 1000, runs: 50 } );
		const after = await script( 'state', ids );
		expect( after.signups ).toEqual( [
			{
				...before.signups[ 0 ],
				participant_id: null,
				participant_link_state: 'cleared',
			},
			{ ...before.signups[ 1 ], participant_link_state: 'linked' },
		] );
		expect(
			await script( 'repair', { restart: true, limit: 1000, runs: 50 } )
		).toEqual( { results: expect.arrayContaining( [ 'done' ] ) } );
		expect( ( await script( 'state', ids ) ).signups ).toEqual(
			after.signups
		);
		await remove( id );
	} );

	test( 'a profile that only looks anonymized is cleaned after it is confirmed', async () => {
		const { id, ids } = await seed( 'legacy' );
		await send( 'PUT', `/fair-audience/v1/participants/${ id }`, {
			name: 'Synthetic',
			surname: 'Buyer',
			email_profile: 'marketing',
		} );
		await send( 'PUT', `/fair-audience/v1/participants/${ id }`, {
			name: 'Deleted',
			surname: '',
			email: '',
		} );
		await script( 'cron' );
		const before = await script( 'state', ids );
		expect( before.signups[ 0 ].participant_id ).toBe( String( id ) );

		const { items } = await send( 'GET', `${ CLEANUP }/legacy-profiles` );
		const candidate = items.find( ( item ) => item.id === id );
		const records = Object.keys( candidate.records );
		expect( records.sort() ).toEqual( [
			'fair-events',
			'fair-finance',
			'fair-form',
			'fair-payments-connector',
		] );

		// Something else is linked than the organizer saw.
		const stale = await api.post(
			`/wp-json${ CLEANUP }/legacy-profiles/${ id }`,
			{ headers: adminHeaders, data: { records: [ 'fair-events' ] } }
		);
		expect( stale.status() ).toBe( 409 );
		expect( ( await script( 'state', ids ) ).signups ).toEqual(
			before.signups
		);

		const { consent_log: consentLog } = await script( 'consent', {
			participant_id: id,
		} );
		expect( consentLog ).toBeGreaterThan( 0 );
		await send( 'POST', `${ CLEANUP }/legacy-profiles/${ id }`, {
			records,
		} );
		// They were told that their consent history is kept (#2942).
		expect( await script( 'consent', { participant_id: id } ) ).toEqual( {
			consent_log: consentLog,
		} );
		expectDetached( before, await script( 'state', ids ), {
			identity: true,
			responses: 'erased',
		} );
	} );

	test( 'an anonymized participant cannot be signed up any more', async () => {
		const path = `/fair-audience/v1/event-dates/${ event.eventDateId }/participants`;
		const listed = await person( 'listed' );
		const unlisted = await person( 'unlisted' );
		await send( 'POST', path, {
			participant_id: listed.id,
			label: 'interested',
		} );
		await anonymize( listed.id );
		await anonymize( unlisted.id );

		const role = await api.put( `/wp-json${ path }/${ listed.id }`, {
			headers: adminHeaders,
			data: { label: 'signed_up' },
		} );
		const added = await api.post( `/wp-json${ path }`, {
			headers: adminHeaders,
			data: { participant_id: unlisted.id, label: 'signed_up' },
		} );
		for ( const res of [ role, added ] ) {
			expect( res.status() ).toBe( 409 );
			expect( ( await res.json() ).code ).toBe(
				'participant_anonymized'
			);
		}

		const rows = await send( 'GET', path );
		const labels = rows
			.filter( ( row ) =>
				[ listed.id, unlisted.id ].includes( row.participant_id )
			)
			.map( ( row ) => [ row.participant_id, row.label ] );
		expect( labels ).toEqual( [ [ listed.id, 'interested' ] ] );
	} );

	test( 'only an administrator can see or change the cleanup', async () => {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		for ( const [ method, path ] of [
			[ 'get', '' ],
			[ 'post', '/retry' ],
			[ 'post', '/1/anonymize' ],
			[ 'get', '/legacy-profiles' ],
			[ 'post', '/legacy-profiles/1' ],
		] ) {
			const res = await visitor[ method ](
				`/wp-json${ CLEANUP }${ path }`,
				{ data: { records: [] } }
			);
			expect( res.status(), path ).toBe( 401 );
		}
		await visitor.dispose();
	} );
} );
