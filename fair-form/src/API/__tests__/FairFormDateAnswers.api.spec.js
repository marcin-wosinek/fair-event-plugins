/**
 * Playwright API tests for Date-question validation in
 * FairFormController::create_item() / QuestionnaireService::sanitize_answers()
 * (#1350): a well-formed `YYYY-MM-DD` value is accepted and stored unchanged,
 * an out-of-range or malformed value is rejected with the same error shape
 * used by other typed fields (e.g. `invalid_email`/`invalid_url`), and an
 * empty, non-required answer is accepted.
 *
 * Fair Audience's signup sends its answers through the same service, so both
 * routes accept and reject the same dates (#2938). The storage tests cover a
 * response that can't be stored completely: nothing of it stays, the caller
 * gets an error, and a retry stores it once. Their fault comes from
 * e2e/mu-plugins/fair-e2e-questionnaire-storage.php.
 *
 * Every accept-case payload carries its own unique email answer so the
 * FairFormController rate limiter (3/hour, keyed on email when present) keys
 * per-submission instead of falling back to the shared IP key.
 */

import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

function uniqueEmail( prefix ) {
	return `${ prefix }-${ Date.now() }-${ Math.floor(
		Math.random() * 1e6
	) }@example.test`;
}

const emailQuestion = ( value ) => ( {
	question_key: 'email',
	question_text: 'Email?',
	question_type: 'email',
	answer_value: value,
	display_order: 0,
} );

const dateQuestion = ( value ) => ( {
	question_key: 'visit_date',
	question_text: 'Preferred visit date?',
	question_type: 'date',
	answer_value: value,
	display_order: 1,
} );

const ACCEPT_CASES = [ '2026-09-01', '2000-02-29' ];

const REJECT_CASES = [ '2026-02-30', 'not-a-date', '2026/09/01' ];

test.describe( 'FairFormController — Date question validation (#1350)', () => {
	let api;
	let fairAudienceActive = false;
	const postId = Date.now();

	async function findSubmissionByEmail( email ) {
		const res = await api.get(
			'/wp-json/fair-form/v1/questionnaire-responses',
			{
				headers: adminHeaders,
				params: { post_id: postId, title: 'Fair Form' },
			}
		);
		expect( res.ok() ).toBeTruthy();
		const submissions = await res.json();
		return submissions.find( ( s ) =>
			s.answers.some( ( a ) => a.answer_value === email )
		);
	}

	async function ensureParticipant( email ) {
		if ( ! fairAudienceActive ) {
			return;
		}
		await api.post( '/wp-json/fair-audience/v1/participants', {
			headers: adminHeaders,
			data: { name: 'Date Test', email },
		} );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const pluginsRes = await api.get( '/wp-json/wp/v2/plugins', {
			headers: adminHeaders,
		} );
		if ( pluginsRes.ok() ) {
			const plugins = await pluginsRes.json();
			fairAudienceActive = plugins.some(
				( p ) =>
					p.plugin?.includes( 'fair-audience' ) &&
					p.status === 'active'
			);
		}
	} );

	test.afterAll( async () => {
		await api.dispose();
	} );

	for ( const value of ACCEPT_CASES ) {
		test( `accepts and stores ${ JSON.stringify( value ) }`, async () => {
			const email = uniqueEmail( 'date-accept' );
			await ensureParticipant( email );
			const res = await api.post(
				'/wp-json/fair-form/v1/fair-form-submit',
				{
					data: {
						post_id: postId,
						questionnaire_answers: [
							emailQuestion( email ),
							dateQuestion( value ),
						],
					},
				}
			);
			expect( res.ok() ).toBeTruthy();

			const submission = await findSubmissionByEmail( email );
			expect( submission ).toBeTruthy();
			const dateAnswer = submission.answers.find(
				( a ) => a.question_key === 'visit_date'
			);
			expect( dateAnswer.answer_value ).toBe( value );
		} );
	}

	test( 'accepts an empty, non-required date answer', async () => {
		const email = uniqueEmail( 'date-empty' );
		await ensureParticipant( email );
		const res = await api.post( '/wp-json/fair-form/v1/fair-form-submit', {
			data: {
				post_id: postId,
				questionnaire_answers: [
					emailQuestion( email ),
					dateQuestion( '' ),
				],
			},
		} );
		expect( res.ok() ).toBeTruthy();

		const submission = await findSubmissionByEmail( email );
		expect( submission ).toBeTruthy();
		const dateAnswer = submission.answers.find(
			( a ) => a.question_key === 'visit_date'
		);
		expect( dateAnswer.answer_value ).toBe( '' );
	} );

	for ( const value of REJECT_CASES ) {
		test( `rejects ${ JSON.stringify( value ) }`, async () => {
			const email = uniqueEmail( 'date-reject' );
			const res = await api.post(
				'/wp-json/fair-form/v1/fair-form-submit',
				{
					data: {
						post_id: postId,
						questionnaire_answers: [
							emailQuestion( email ),
							dateQuestion( value ),
						],
					},
				}
			);
			expect( res.status() ).toBe( 400 );
			expect( ( await res.json() ).code ).toBe( 'invalid_date' );
		} );
	}
} );

const STORAGE = '/wp-json/fair-e2e/v1/questionnaire-storage';

test.describe( 'Form responses through both entry points (#2938)', () => {
	const marker = `form${ Date.now() }`;
	const postId = Date.now() % 1e9;
	const emails = [];
	let api;

	const newEmail = ( label ) => {
		const email = `${ label }-${ marker }@example.test`;
		emails.push( email );
		return email;
	};

	const textQuestion = ( value, order = 2 ) => ( {
		question_key: `text_${ order }`,
		question_text: 'Anything else?',
		question_type: 'short_text',
		answer_value: value,
		display_order: order,
	} );

	const routes = {
		'fair-form-submit': ( email, answers, data = {} ) =>
			api.post( '/wp-json/fair-form/v1/fair-form-submit', {
				data: {
					...data,
					post_id: postId,
					questionnaire_answers: [
						emailQuestion( email ),
						...answers,
					],
				},
			} ),
		'audience-signup': ( email, answers ) =>
			api.post( '/wp-json/fair-audience/v1/audience-signup', {
				data: {
					name: 'Date Test',
					email,
					post_id: postId,
					questionnaire_answers: [
						emailQuestion( email ),
						...answers,
					],
				},
			} ),
	};

	const stored = async ( email, label ) => {
		const res = await api.get( STORAGE, {
			headers: adminHeaders,
			params: { email, marker: `${ marker }${ label }` },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	};

	const failAnswer = async ( value ) => {
		const res = await api.post( `${ STORAGE }/fail`, {
			headers: adminHeaders,
			data: { answer_value: value },
		} );
		expect( res.ok() ).toBeTruthy();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		await failAnswer( '' );
	} );

	test.afterAll( async () => {
		await api.delete( STORAGE, {
			headers: adminHeaders,
			data: { emails, post_id: postId },
		} );
		await api.dispose();
	} );

	test( 'both routes store the same valid answers', async () => {
		const byRoute = [];
		for ( const [ route, submit ] of Object.entries( routes ) ) {
			const email = newEmail( `valid-${ route }` );
			const res = await submit( email, [
				dateQuestion( '2028-02-29' ),
				textQuestion( `${ marker }valid` ),
			] );
			expect( res.status(), route ).toBe( 200 );
			const { submissions, participant } = await stored( email, 'valid' );
			expect( submissions, route ).toHaveLength( 1 );
			expect( submissions[ 0 ].participant_id ).toBe( participant.id );
			expect( submissions[ 0 ].post_id ).toBe( postId );
			const [ emailAnswer, ...others ] = submissions[ 0 ].answers;
			expect( emailAnswer.answer_value ).toBe( email );
			byRoute.push( others );
		}
		expect( byRoute[ 0 ] ).toHaveLength( 2 );
		expect( byRoute[ 1 ] ).toEqual( byRoute[ 0 ] );
	} );

	test( 'both routes reject the same impossible date and store nothing', async () => {
		const errors = [];
		for ( const [ route, submit ] of Object.entries( routes ) ) {
			const email = newEmail( `invalid-${ route }` );
			const res = await submit( email, [
				textQuestion( `${ marker }invalid`, 0 ),
				dateQuestion( '2027-02-29' ),
			] );
			expect( res.status(), route ).toBe( 400 );
			errors.push( await res.json() );
			expect( await stored( email, 'invalid' ), route ).toEqual( {
				submissions: [],
				marked_answers: 0,
				participant: null,
			} );
		}
		expect( errors[ 0 ].code ).toBe( 'invalid_date' );
		expect( errors[ 1 ] ).toEqual( errors[ 0 ] );
	} );

	test( 'a failed Fair Form save is reported, and the retry stores one response', async () => {
		const email = newEmail( 'retry' );
		const submit = () =>
			routes[ 'fair-form-submit' ](
				email,
				[
					textQuestion( `${ marker }retrya` ),
					textQuestion( `${ marker }retryb`, 3 ),
				],
				{ mailing_signup: true }
			);

		await failAnswer( `${ marker }retryb` );
		const failed = await submit();
		expect( failed.status() ).toBe( 500 );
		expect( ( await failed.json() ).code ).toBe(
			'questionnaire_save_failed'
		);
		const afterFailure = await stored( email, 'retry' );
		expect( afterFailure.submissions ).toEqual( [] );
		expect( afterFailure.marked_answers ).toBe( 0 );
		// The mailing request waits for the save too.
		expect( afterFailure.participant.mailing_request ).toBe( false );

		await failAnswer( '' );
		expect( ( await submit() ).status() ).toBe( 200 );
		const { submissions, participant } = await stored( email, 'retry' );
		expect( participant.mailing_request ).toBe( true );
		expect( submissions ).toHaveLength( 1 );
		expect( submissions[ 0 ].answers ).toHaveLength( 3 );
	} );

	test( 'simultaneous submissions are all stored', async () => {
		const simultaneous = Array.from( { length: 8 }, ( _, index ) =>
			newEmail( `simultaneous${ index }` )
		);
		const responses = await Promise.all(
			simultaneous.map( ( email ) =>
				routes[ 'fair-form-submit' ]( email, [
					textQuestion( `${ marker }parallela` ),
					textQuestion( `${ marker }parallelb`, 3 ),
				] )
			)
		);
		expect( responses.map( ( res ) => res.status() ) ).toEqual(
			simultaneous.map( () => 200 )
		);
		const { marked_answers: markedAnswers } = await stored(
			simultaneous[ 0 ],
			'parallel'
		);
		expect( markedAnswers ).toBe( 16 );
	} );

	test( 'a failed replacement keeps the previous answers', async () => {
		const email = newEmail( 'replace' );
		await routes[ 'fair-form-submit' ]( email, [
			textQuestion( `${ marker }before` ),
		] );
		const before = ( await stored( email, 'before' ) ).submissions;
		const replace = async () => {
			const res = await api.post( `${ STORAGE }/replace`, {
				headers: adminHeaders,
				data: {
					submission_id: before[ 0 ].id,
					answers: [
						textQuestion( `${ marker }aftera`, 0 ),
						textQuestion( `${ marker }afterb`, 1 ),
					],
				},
			} );
			expect( res.ok() ).toBeTruthy();
			return ( await res.json() ).saved;
		};

		await failAnswer( `${ marker }afterb` );
		expect( await replace() ).toBe( false );
		expect( ( await stored( email, 'before' ) ).submissions ).toEqual(
			before
		);

		await failAnswer( '' );
		expect( await replace() ).toBe( true );
		const { submissions } = await stored( email, 'after' );
		expect(
			submissions[ 0 ].answers.map( ( a ) => a.answer_value )
		).toEqual( [ `${ marker }aftera`, `${ marker }afterb` ] );
	} );
} );
