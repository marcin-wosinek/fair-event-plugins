/**
 * Playwright API tests for whose submission a Fair Form response is (#2951):
 * Fair Audience finds or creates the profile and takes the mailing request,
 * and Fair Form stores the answers whatever Fair Audience does.
 *
 * Stored rows and the failing participant insert come from
 * e2e/mu-plugins/fair-e2e-questionnaire-storage.php.
 */

import { test, expect, request } from '@playwright/test';
import {
	BASE_URL,
	authHeaders,
	wpCli,
} from '../../../../fair-audience/src/API/__tests__/support/signup-fixtures.js';
import { mailingRequests } from '../../../../e2e/support/mailing-requests.js';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';

const SUBMIT = '/wp-json/fair-form/v1/fair-form-submit';
const STORAGE = '/wp-json/fair-e2e/v1/questionnaire-storage';
const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';
const CONFIRM = '/wp-json/fair-audience/v1/mailing-signup/confirm';
const CONFIRMATION = /^Confirm your subscription/;
const PREFERENCES = /email preferences$/;
const SUBMISSION = /^Your submission/;
const NOTIFICATION = /New form submission/;
const DEFERRED_EMAIL_HOOKS = [
	'fair_audience_send_deferred_email',
	'fair_form_send_deferred_notification',
];

test.describe( 'Form participant profiles', () => {
	test.describe.configure( { mode: 'serial' } );

	// Lowercase letters and digits only: it also marks the answers.
	const marker = `form${ Date.now() }`;
	const organizer = `organizer-${ marker }@example.test`;
	const emails = [];
	let admin;
	let visitor;
	let page;
	let event;

	const newEmail = ( label ) => {
		const email = `${ label }-${ marker }@example.test`;
		emails.push( email );
		return email;
	};

	// Respondents are anonymous: no credentials.
	const submit = async ( email, data = {} ) => {
		const res = await visitor.post( SUBMIT, {
			data: {
				post_id: page.id,
				questionnaire_answers: [
					{
						question_key: 'email',
						question_text: 'Your email',
						question_type: 'email',
						answer_value: email,
						display_order: 0,
					},
				],
				...data,
			},
		} );
		expect( res.status(), await res.text() ).toBe( 200 );
	};

	// The responses that answer with this email, and its participant.
	const stored = async ( email ) => {
		const res = await admin.get( STORAGE, {
			params: { email, post_id: page.id },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const { submissions, participant } = await res.json();
		return {
			participant,
			submissions: submissions.filter( ( { answers } ) =>
				answers.some( ( { answer_value: value } ) => value === email )
			),
		};
	};

	const profile = async ( id ) => {
		const res = await admin.get( `${ PARTICIPANTS }/${ id }` );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	const createParticipant = async ( label, data = {} ) => {
		const email = newEmail( label );
		const res = await admin.post( PARTICIPANTS, {
			data: { name: 'Known', surname: 'Person', email, ...data },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return { email, id: ( await res.json() ).id };
	};

	const register = async ( data ) => {
		const context = await request.newContext( { baseURL: BASE_URL } );
		try {
			const res = await context.post( GET_TICKETS, {
				data: {
					event_date_id: event.eventDateId,
					name: 'Ana',
					surname: 'Demo',
					...data,
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return res.json();
		} finally {
			await context.dispose();
		}
	};

	const participantToken = async ( id ) => {
		const res = await admin.post(
			'/wp-json/fair-e2e/v1/event-signup/participant-token',
			{
				data: {
					participant_id: id,
					event_date_id: event.eventDateId,
				},
			}
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).token;
	};

	const confirm = ( token ) => visitor.post( CONFIRM, { data: { token } } );

	const setFairAudience = async ( status ) => {
		const res = await admin.put(
			'/wp-json/wp/v2/plugins/fair-audience/fair-audience',
			{ data: { status } }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const failParticipant = async ( email ) => {
		const res = await admin.post( `${ STORAGE }/fail-participant`, {
			data: { email },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	// Run the queued emails by hook name: `--due-now` skips them all while a
	// web-spawned wp-cron.php holds the cron lock (TESTING.md).
	const runDeferredEmails = async () => {
		for ( const hook of DEFERRED_EMAIL_HOOKS ) {
			try {
				await wpCli( 'cron', 'event', 'run', hook );
			} catch ( error ) {
				// Nothing is queued, or web cron took it first.
				if (
					! `${ error.stderr }`.includes(
						`Invalid cron event '${ hook }'`
					)
				) {
					throw error;
				}
			}
		}
	};

	const captured = async ( to ) => {
		const res = await admin.get( '/wp-json/fair-e2e/v1/captured-mail', {
			params: { to },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	// Polled, because web cron may still be sending an email it took.
	const expectDelivered = async ( email, subjects ) => {
		await expect
			.poll(
				async () =>
					( await captured( email ) )
						.map( ( { subject } ) => subject )
						.sort(),
				{ timeout: 10_000 }
			)
			.toEqual(
				subjects.map( ( subject ) => expect.stringMatching( subject ) )
			);
	};

	const expectOrganizerNotified = ( email ) =>
		expect
			.poll(
				async () =>
					( await captured( organizer ) ).filter(
						( { subject, body } ) =>
							NOTIFICATION.test( subject ) &&
							body.includes( email )
					).length,
				{ timeout: 10_000 }
			)
			.toBe( 1 );

	test.beforeAll( async () => {
		admin = await request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: authHeaders,
		} );
		visitor = await request.newContext( { baseURL: BASE_URL } );
		const send = requestSender( admin );
		page = await send( 'POST', '/wp/v2/pages', {
			title: `Form profiles ${ marker }`,
			status: 'publish',
			content: `<!-- wp:fair-form/fair-form ${ JSON.stringify( {
				notificationEmail: organizer,
			} ) } /-->`,
		} );
		event = await createTicketedEvent( send, {
			title: `Form profiles ${ marker }`,
			date: { start_date: '2035-07-01' },
		} );
	} );

	test.afterAll( async () => {
		await setFairAudience( 'active' );
		await failParticipant( '' );
		await admin.delete( STORAGE, {
			data: { emails, post_id: page?.id },
		} );
		if ( event ) {
			await admin.delete( `/wp-json/wp/v2/fair_event/${ event.postId }`, {
				params: { force: 'true' },
			} );
		}
		if ( page ) {
			await admin.delete( `/wp-json/wp/v2/pages/${ page.id }`, {
				params: { force: 'true' },
			} );
		}
		await visitor.dispose();
		await admin.dispose();
	} );

	test( 'an unknown email gets one nameless profile, linked to its submission', async () => {
		const email = newEmail( 'unknown' );
		await submit( email );

		const { participant, submissions } = await stored( email );
		expect( submissions ).toHaveLength( 1 );
		expect( submissions[ 0 ].participant_id ).toBe( participant.id );
		expect( await profile( participant.id ) ).toMatchObject( {
			name: '',
			surname: '',
			email,
			email_profile: 'minimal',
			status: 'confirmed',
		} );

		await runDeferredEmails();
		await expectDelivered( email, [ SUBMISSION ] );
		const [ { body } ] = await captured( email );
		expect( body ).toContain( 'Hi <strong>there</strong>,' );
		await expectOrganizerNotified( email );
	} );

	test( 'simultaneous submissions of an unknown email share one profile', async () => {
		const email = newEmail( 'simultaneous' );
		await Promise.all( [ submit( email ), submit( email ) ] );

		const { participant, submissions } = await stored( email );
		expect( submissions.map( ( { participant_id: id } ) => id ) ).toEqual( [
			participant.id,
			participant.id,
		] );
	} );

	test( 'a known participant keeps every field', async () => {
		const { email, id } = await createParticipant( 'known', {
			phone: '+34600000000',
			instagram: 'known',
			email_profile: 'declined',
		} );
		const before = await profile( id );
		await submit( email );

		expect( await profile( id ) ).toEqual( before );
		const { submissions } = await stored( email );
		expect( submissions ).toHaveLength( 1 );
		expect( submissions[ 0 ].participant_id ).toBe( id );
	} );

	test( 'a form and a registration share one profile and its name, in either order', async () => {
		// Form first: the registration of the recognised person names them.
		const formFirst = newEmail( 'formfirst' );
		await submit( formFirst );
		const { participant } = await stored( formFirst );

		// Someone who only typed the address changes nothing.
		expect( ( await register( { email: formFirst } ) ).status ).toBe(
			'email_recognized'
		);
		// Nor does the recognised person with another address than their own.
		const token = await participantToken( participant.id );
		await register( {
			email: newEmail( 'other' ),
			participant_token: token,
		} );
		expect( ( await profile( participant.id ) ).name ).toBe( '' );

		await register( { email: formFirst, participant_token: token } );
		const named = { name: 'Ana', surname: 'Demo' };
		expect( await profile( participant.id ) ).toMatchObject( named );

		// A name that exists is not changed.
		await register( {
			email: formFirst,
			participant_token: token,
			name: 'Someone',
			surname: 'Else',
		} );
		expect( await profile( participant.id ) ).toMatchObject( named );

		const registeredFirst = newEmail( 'registeredfirst' );
		await register( { email: registeredFirst } );
		const registered = ( await stored( registeredFirst ) ).participant;
		await submit( registeredFirst );
		const after = await stored( registeredFirst );
		expect( after.participant.id ).toBe( registered.id );
		expect( after.submissions[ 0 ].participant_id ).toBe( registered.id );
		expect( await profile( registered.id ) ).toMatchObject( named );
	} );

	for ( const permission of [ 'new', 'minimal', 'declined' ] ) {
		test( `a ${ permission } participant’s mailing request waits for its link`, async () => {
			const { email } =
				permission === 'new'
					? { email: newEmail( 'ticknew' ) }
					: await createParticipant( `tick${ permission }`, {
							email_profile: permission,
						} );
			await submit( email, {
				mailing_signup: '1',
				mailing_category_ids: '[987654]',
			} );

			const waiting = await mailingRequests( 'state', email );
			const unchanged = permission === 'new' ? 'minimal' : permission;
			expect( waiting.participant ).toMatchObject( {
				email_profile: unchanged,
				status: 'confirmed',
			} );
			expect( waiting.request.source ).toBe( 'fair_form' );
			// Asking logs nothing; the organizer's decline was logged earlier.
			expect( waiting.log ).toEqual(
				permission === 'declined'
					? [
							{
								old_profile: null,
								new_profile: 'declined',
								source: 'admin_create',
							},
						]
					: []
			);
			const id = Number( waiting.participant.id );
			expect( ( await confirm( waiting.token.token ) ).ok() ).toBe(
				true
			);

			const stdout = await wpCli(
				'eval-file',
				'wp-content/mu-plugins/scripts/weekly-feeds-fixture.php',
				'state',
				email
			);
			expect(
				JSON.parse( stdout.match( /E2E_WEEKLY_FEEDS:(\{.*\})/ )[ 1 ] )
					.participant
			).toMatchObject( {
				email_profile: 'marketing',
				category_ids: [ 987654 ],
			} );
			expect( ( await stored( email ) ).submissions ).toEqual( [
				expect.objectContaining( { participant_id: id } ),
			] );
		} );
	}

	test( 'a subscriber gets the subscription link, and nothing changes', async () => {
		const { email, id } = await createParticipant( 'subscriber', {
			email_profile: 'marketing',
		} );
		const before = await profile( id );
		await submit( email, {
			mailing_signup: true,
			mailing_category_ids: [ 987654 ],
		} );

		expect( await profile( id ) ).toEqual( before );
		const state = await mailingRequests( 'state', email );
		expect( state.request ).toBeNull();
		expect( state.token ).toBeNull();
		await runDeferredEmails();
		await expectDelivered( email, [ PREFERENCES, SUBMISSION ] );
	} );

	test( 'asking again renews the request; expiry and withdrawal end it', async () => {
		const { email, id } = await createParticipant( 'again' );
		const ask = async () => {
			await submit( email, { mailing_signup: true } );
			return mailingRequests( 'state', email );
		};
		const first = await ask();
		const renewed = await ask();
		expect( renewed.request.revision ).not.toBe( first.request.revision );
		expect( ( await confirm( first.token.token ) ).ok() ).toBe( false );

		await mailingRequests( 'expire', email, 'request' );
		expect( ( await stored( email ) ).participant ).toMatchObject( {
			email_profile: 'minimal',
			mailing_request: false,
		} );

		const last = await ask();
		const { url } = await (
			await admin.get( `${ PARTICIPANTS }/${ id }/subscription-url` )
		).json();
		const withdrawn = await visitor.post( url, {
			form: { email_profile: 'minimal' },
		} );
		expect( withdrawn.status() ).toBe( 200 );
		expect( ( await confirm( last.token.token ) ).ok() ).toBe( false );
		expect( ( await stored( email ) ).participant ).toMatchObject( {
			email_profile: 'minimal',
			mailing_request: false,
		} );
		await runDeferredEmails();
		expect(
			( await captured( email ) ).filter( ( { subject } ) =>
				CONFIRMATION.test( subject )
			).length
		).toBeGreaterThan( 0 );
	} );

	test( 'answers are stored without a participant while Fair Audience is inactive', async () => {
		const email = newEmail( 'inactive' );
		await setFairAudience( 'inactive' );
		try {
			await submit( email, { mailing_signup: true } );
			await runDeferredEmails();
			await expectOrganizerNotified( email );
		} finally {
			await setFairAudience( 'active' );
		}

		const { participant, submissions } = await stored( email );
		expect( participant ).toBeNull();
		expect( submissions ).toEqual( [
			expect.objectContaining( { participant_id: 0 } ),
		] );
		await expectDelivered( email, [] );
	} );

	test( 'answers are stored without a participant when the profile cannot be created', async () => {
		const email = newEmail( 'failing' );
		await failParticipant( email );
		try {
			await submit( email, { mailing_signup: true } );
		} finally {
			await failParticipant( '' );
		}

		const { participant, submissions } = await stored( email );
		expect( participant ).toBeNull();
		expect( submissions ).toEqual( [
			expect.objectContaining( { participant_id: 0 } ),
		] );
		await runDeferredEmails();
		await expectDelivered( email, [] );
		await expectOrganizerNotified( email );
	} );
} );
