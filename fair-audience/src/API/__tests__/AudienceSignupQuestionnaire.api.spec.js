/**
 * Playwright API tests for questionnaire answers sent to
 * POST /fair-audience/v1/audience-signup (#2938). Fair Form checks and stores
 * them, so a signup leaves either one complete response or none, a failed
 * save is reported, and a retry completes what the first attempt could not.
 *
 * The storage fault and the stored rows come from
 * e2e/mu-plugins/fair-e2e-questionnaire-storage.php.
 */

import { test, expect, request } from '@playwright/test';
import { BASE_URL, authHeaders, wpCli } from './support/signup-fixtures.js';
import {
	mailingRequests,
	testAddresses,
} from '../../../../e2e/support/mailing-requests.js';
import {
	createEventDate,
	eventDateFields,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';

const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';
const RESPONSES = '/wp-json/fair-form/v1/questionnaire-responses';
const SIGNUP = '/wp-json/fair-audience/v1/audience-signup';
const STORAGE = '/wp-json/fair-e2e/v1/questionnaire-storage';
const CONFIRMATION = /^Confirm your subscription/;
const ANSWERS = /^Your signup answers/;
const DEFERRED_EMAIL_HOOK = 'fair_audience_send_deferred_email';

test.describe( 'Audience signup questionnaire', () => {
	test.describe.configure( { mode: 'serial' } );

	// Lowercase letters and digits only: it also marks the answers.
	const marker = `aud${ Date.now() }`;
	const emails = [];
	let admin;
	let visitor;
	let page;
	let eventDate;

	const newEmail = ( label ) => {
		const email = `${ label }-${ marker }@example.test`;
		emails.push( email );
		return email;
	};

	const answers = ( label ) => [
		{
			question_key: 'first',
			question_text: 'First question',
			question_type: 'short_text',
			answer_value: `${ marker }${ label }1`,
			display_order: 0,
		},
		{
			question_key: 'second',
			question_text: 'Second question',
			question_type: 'long_text',
			answer_value: `${ marker }${ label }2`,
			display_order: 1,
		},
	];
	const storedAnswers = ( label ) =>
		answers( label ).map(
			( { question_key, question_type, answer_value } ) => ( {
				question_key,
				question_type,
				answer_value,
			} )
		);

	// Visitors are anonymous: no credentials.
	const signup = ( data ) =>
		visitor.post( SIGNUP, { data: { name: 'Visitor', ...data } } );

	const stored = async ( email, label ) => {
		const res = await admin.get( STORAGE, {
			params: { email, marker: `${ marker }${ label }` },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	};

	const failAnswer = async ( value ) => {
		const res = await admin.post( `${ STORAGE }/fail`, {
			data: { answer_value: value },
		} );
		expect( res.ok() ).toBeTruthy();
	};

	// Run the queued emails by hook name: `--due-now` skips them all while a
	// web-spawned wp-cron.php holds the cron lock (TESTING.md).
	const runDeferredEmails = async () => {
		try {
			await wpCli( 'cron', 'event', 'run', DEFERRED_EMAIL_HOOK );
		} catch ( error ) {
			// Nothing is queued, or web cron took it first.
			if (
				! `${ error.stderr }`.includes(
					`Invalid cron event '${ DEFERRED_EMAIL_HOOK }'`
				)
			) {
				throw error;
			}
		}
	};

	const capturedSubjects = async ( email ) => {
		const res = await admin.get( '/wp-json/fair-e2e/v1/captured-mail', {
			params: { to: email },
		} );
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).map( ( { subject } ) => subject ).sort();
	};

	// Polled, because web cron may still be sending an email it took.
	const expectDelivered = async ( email, subjects ) => {
		await runDeferredEmails();
		await expect
			.poll( () => capturedSubjects( email ), { timeout: 10_000 } )
			.toEqual(
				subjects.map( ( subject ) => expect.stringMatching( subject ) )
			);
	};

	const setFairForm = async ( status ) => {
		const res = await admin.put(
			'/wp-json/wp/v2/plugins/fair-form/fair-form',
			{ data: { status } }
		);
		expect( res.ok() ).toBeTruthy();
	};

	const createParticipant = async ( label ) => {
		const email = newEmail( label );
		const res = await admin.post(
			'/wp-json/fair-audience/v1/participants',
			{
				data: { name: 'Known', email },
			}
		);
		expect( res.ok() ).toBeTruthy();
		return email;
	};

	test.beforeAll( async () => {
		admin = await request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: authHeaders,
		} );
		visitor = await request.newContext( { baseURL: BASE_URL } );
		const send = requestSender( admin );
		page = await send( 'POST', '/wp/v2/pages', {
			title: `Audience questionnaire ${ marker }`,
			status: 'publish',
		} );
		eventDate = await createEventDate(
			send,
			eventDateFields( {
				title: `Audience questionnaire ${ marker }`,
				link_type: 'none',
			} )
		);
	} );

	test.afterEach( async () => {
		await failAnswer( '' );
	} );

	test.afterAll( async () => {
		await setFairForm( 'active' );
		await admin.delete( STORAGE, {
			data: { emails, post_id: page?.id },
		} );
		if ( eventDate ) {
			await admin.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDate.id }`
			);
		}
		if ( page ) {
			await admin.delete( `/wp-json/wp/v2/pages/${ page.id }`, {
				params: { force: 'true' },
			} );
		}
		await visitor.dispose();
		await admin.dispose();
	} );

	test( 'stores one response with the participant, occurrence and source page', async () => {
		const email = newEmail( 'linked' );
		const res = await signup( {
			email,
			event_date_id: eventDate.id,
			post_id: page.id,
			questionnaire_answers: answers( 'linked' ),
		} );
		expect( res.status() ).toBe( 200 );
		expect( ( await res.json() ).status ).toBe( 'registered' );

		const { submissions, participant } = await stored( email, 'linked' );
		expect( submissions ).toEqual( [
			{
				id: expect.any( Number ),
				participant_id: participant.id,
				event_date_id: eventDate.id,
				post_id: page.id,
				title: 'Audience Signup',
				answers: storedAnswers( 'linked' ),
			},
		] );
		await expectDelivered( email, [ ANSWERS ] );
	} );

	test( 'stores a known participant’s response without links that were not sent', async () => {
		const email = await createParticipant( 'known' );
		const res = await signup( {
			email,
			keep_informed: true,
			questionnaire_answers: answers( 'known' ),
		} );
		expect( res.status() ).toBe( 200 );
		expect( ( await res.json() ).status ).toBe( 'pending' );

		const { submissions, participant } = await stored( email, 'known' );
		expect( submissions ).toEqual( [
			expect.objectContaining( {
				participant_id: participant.id,
				event_date_id: 0,
				post_id: 0,
				answers: storedAnswers( 'known' ),
			} ),
		] );
		// Asking for the mailing sends them a confirmation too (#2950).
		await expectDelivered( email, [ CONFIRMATION, ANSWERS ] );
	} );

	test( 'keeps repeated signups as separate responses', async () => {
		const email = newEmail( 'repeat' );
		for ( const label of [ 'repeata', 'repeatb' ] ) {
			const res = await signup( {
				email,
				questionnaire_answers: answers( label ),
			} );
			expect( res.status() ).toBe( 200 );
		}
		const { submissions } = await stored( email, 'repeat' );
		expect( submissions.map( ( s ) => s.answers ) ).toEqual( [
			storedAnswers( 'repeata' ),
			storedAnswers( 'repeatb' ),
		] );
	} );

	test( 'creates no response without storable answers', async () => {
		const upload = {
			...answers( 'upload' )[ 0 ],
			question_type: 'file_upload',
			answer_value: '1',
		};
		for ( const [ label, questionnaire ] of [
			[ 'omitted', undefined ],
			[ 'empty', [] ],
			[ 'malformed', [ 'not an answer' ] ],
			[ 'upload', [ upload ] ],
		] ) {
			const email = newEmail( label );
			const res = await signup( {
				email,
				questionnaire_answers: questionnaire,
			} );
			expect( res.status(), label ).toBe( 200 );
			const { submissions, participant } = await stored( email, label );
			expect( participant, label ).not.toBeNull();
			expect( submissions, label ).toEqual( [] );
		}
	} );

	test( 'the block leaves out questions whose answers could not be stored', async () => {
		const res = await admin.post(
			'/wp-json/fair-e2e/v1/event-signup/render',
			{
				data: {
					post_id: page.id,
					content: `<!-- wp:fair-audience/audience-signup ${ JSON.stringify(
						{
							questions: [
								{ key: 'untitled', text: '', required: true },
								{ key: 'titled', text: 'Titled question' },
							],
						}
					) } /-->`,
				},
			}
		);
		expect( res.ok() ).toBeTruthy();
		const { html } = await res.json();
		expect( html ).toContain( 'questionnaire[titled]' );
		expect( html ).not.toContain( 'untitled' );
	} );

	test( 'rejects an invalid answer before creating anyone', async () => {
		const email = newEmail( 'invalid' );
		const [ first ] = answers( 'invalid' );
		const res = await signup( {
			email,
			questionnaire_answers: [
				first,
				{
					question_key: 'visit',
					question_text: 'Visit date',
					question_type: 'date',
					answer_value: '2026-02-30',
					display_order: 1,
				},
			],
		} );
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe( 'invalid_date' );
		expect( await stored( email, 'invalid' ) ).toEqual( {
			submissions: [],
			marked_answers: 0,
			participant: null,
		} );
	} );

	test( 'a new participant’s retry after a failed save completes the answers and the confirmation once', async () => {
		const email = newEmail( 'retry' );
		const data = {
			email,
			keep_informed: true,
			event_date_id: eventDate.id,
			post_id: page.id,
			questionnaire_answers: answers( 'retry' ),
		};

		await failAnswer( `${ marker }retry2` );
		const failed = await signup( data );
		expect( failed.status() ).toBe( 500 );
		expect( ( await failed.json() ).code ).toBe(
			'questionnaire_save_failed'
		);
		expect( await stored( email, 'retry' ) ).toEqual( {
			submissions: [],
			marked_answers: 0,
			participant: {
				id: expect.any( Number ),
				status: 'confirmed',
				email_profile: 'minimal',
				mailing_request: false,
			},
		} );
		await expectDelivered( email, [] );

		await failAnswer( '' );
		const retried = await signup( data );
		expect( retried.status() ).toBe( 200 );
		expect( ( await retried.json() ).status ).toBe( 'pending' );
		const { submissions, marked_answers: markedAnswers } = await stored(
			email,
			'retry'
		);
		expect( submissions ).toEqual( [
			expect.objectContaining( {
				event_date_id: eventDate.id,
				post_id: page.id,
				answers: storedAnswers( 'retry' ),
			} ),
		] );
		expect( markedAnswers ).toBe( 2 );

		// Only the retry asked for confirmation.
		await expectDelivered( email, [ CONFIRMATION, ANSWERS ] );
	} );

	test( 'a known participant gets the same error, and the retry stores one response', async () => {
		const email = await createParticipant( 'knownretry' );
		const data = {
			email,
			questionnaire_answers: answers( 'knownretry' ),
		};

		await failAnswer( `${ marker }knownretry2` );
		const failed = await signup( data );
		expect( failed.status() ).toBe( 500 );
		expect( await failed.json() ).toEqual( {
			code: 'questionnaire_save_failed',
			message: 'Your answers could not be saved. Please try again.',
			data: { status: 500 },
		} );
		const afterFailure = await stored( email, 'knownretry' );
		expect( afterFailure.submissions ).toEqual( [] );
		expect( afterFailure.marked_answers ).toBe( 0 );
		await expectDelivered( email, [] );

		await failAnswer( '' );
		expect( ( await signup( data ) ).status() ).toBe( 200 );
		const { submissions } = await stored( email, 'knownretry' );
		expect( submissions.map( ( s ) => s.answers ) ).toEqual( [
			storedAnswers( 'knownretry' ),
		] );
		await expectDelivered( email, [ ANSWERS ] );
	} );

	test( 'signs up without storing answers while Fair Form is inactive', async () => {
		const email = newEmail( 'inactive' );
		await setFairForm( 'inactive' );
		try {
			const res = await signup( {
				email,
				keep_informed: true,
				questionnaire_answers: answers( 'inactive' ),
			} );
			expect( res.status() ).toBe( 200 );
			expect( ( await res.json() ).status ).toBe( 'pending' );
		} finally {
			await setFairForm( 'active' );
		}
		const { submissions, marked_answers: markedAnswers } = await stored(
			email,
			'inactive'
		);
		expect( submissions ).toEqual( [] );
		expect( markedAnswers ).toBe( 0 );
		await expectDelivered( email, [ CONFIRMATION ] );
	} );
} );

// Answers are stored whatever happens with the mailing request (#2950).
test.describe( 'Audience signup answers', () => {
	const { email, cleanup } = testAddresses( 'answers' );
	const submissionIds = [];
	let api;
	let pageId;

	const submit = async ( address, answer, data = {} ) => {
		const res = await api.post( SIGNUP, {
			data: {
				name: 'Ans',
				surname: 'Tester',
				email: address,
				post_id: pageId,
				questionnaire_answers: [
					{
						question_key: 'diet',
						question_text: 'Diet',
						question_type: 'short_text',
						answer_value: answer,
						display_order: 0,
					},
				],
				...data,
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};
	const responses = async () => {
		const res = await api.get( RESPONSES, {
			headers: authHeaders,
			params: { post_id: pageId },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const page = await api.post( '/wp-json/wp/v2/pages', {
			headers: authHeaders,
			data: { title: 'Audience answers', status: 'publish' },
		} );
		expect( page.ok() ).toBeTruthy();
		pageId = ( await page.json() ).id;
	} );

	test.afterAll( async () => {
		for ( const id of submissionIds ) {
			await api.delete( `${ RESPONSES }/${ id }`, {
				headers: authHeaders,
			} );
		}
		if ( pageId ) {
			await api.delete( `/wp-json/wp/v2/pages/${ pageId }?force=true`, {
				headers: authHeaders,
			} );
		}
		await cleanup();
		await api.dispose();
	} );

	test( 'stores the answers of new and known participants, with the same reply', async () => {
		const known = email( 'known' );
		const created = await api.post( PARTICIPANTS, {
			headers: authHeaders,
			data: { name: 'Known', email: known, email_profile: 'marketing' },
		} );
		expect( created.ok() ).toBeTruthy();
		const unknown = email( 'unknown' );

		for ( const keepInformed of [ false, true ] ) {
			const data = { keep_informed: keepInformed };
			expect(
				await submit( known, `known ${ keepInformed }`, data )
			).toEqual(
				await submit( unknown, `unknown ${ keepInformed }`, data )
			);
		}

		const rows = await responses();
		submissionIds.push( ...rows.map( ( row ) => row.id ) );
		const answersOf = ( address ) =>
			rows
				.filter( ( row ) => row.participant_email === address )
				.map( ( row ) => row.answers[ 0 ].answer_value )
				.sort();
		expect( answersOf( known ) ).toEqual( [ 'known false', 'known true' ] );
		expect( answersOf( unknown ) ).toEqual( [
			'unknown false',
			'unknown true',
		] );
		expect(
			( await mailingRequests( 'state', unknown ) ).request.source
		).toBe( 'audience_signup' );
	} );

	test( 'an unknown participant ID falls back to the typed address', async () => {
		const known = email( 'fallback' );
		await api.post( PARTICIPANTS, {
			headers: authHeaders,
			data: { name: 'Known', email: known, email_profile: 'minimal' },
		} );
		const body = await submit( known, 'fallback', {
			participant_id: 999999999,
		} );
		expect( body.status ).toBe( 'registered' );
		const row = ( await responses() ).find(
			( item ) => item.participant_email === known
		);
		expect( row ).toBeTruthy();
		submissionIds.push( row.id );
	} );
} );
