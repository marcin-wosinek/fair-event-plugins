/**
 * Playwright API tests for the site-wide Event Signup blocks (#2577):
 * `/fair-events/v1/shared-signup-blocks` (administrators only, validated and
 * normalized on save, empty clears) and the get-tickets refusal of a shared
 * question answered twice.
 *
 * The configuration is one per-site option, so the specs run serially and put
 * the original value back afterwards.
 */

import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const USER_PASSWORD = 'shared-blocks-Pass-123!';
const ROUTE = '/wp-json/fair-events/v1/shared-signup-blocks';

const basicAuth = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );
const adminHeaders = basicAuth( ADMIN_USER, ADMIN_PASSWORD );

const PHONE = ( key, extra = '' ) =>
	`<!-- wp:fair-form/fair-form-phone {"questionText":"Phone","questionKey":"${ key }"${ extra }} /-->`;
const PARAGRAPH = ( html ) =>
	`<!-- wp:paragraph -->\n<p>${ html }</p>\n<!-- /wp:paragraph -->`;

test.describe.serial( 'shared signup blocks', () => {
	let api;
	let original = '';
	let fairFormActive = false;
	const userIds = [];

	const save = ( content, headers = adminHeaders ) =>
		api.put( ROUTE, { headers, data: { content } } );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const current = await api.get( ROUTE, { headers: adminHeaders } );
		expect( current.ok(), await current.text() ).toBeTruthy();
		const body = await current.json();
		original = body.content;
		fairFormActive = body.questions_available;
	} );

	test.afterAll( async () => {
		await save( original );
		for ( const id of userIds ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ id }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'only administrators read and change the configuration', async () => {
		const anonymous = await api.get( ROUTE );
		expect( anonymous.status() ).toBe( 401 );

		const login = `shared-blocks-editor-${ Date.now() }`;
		const userRes = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: login,
				email: `${ login }@example.com`,
				password: USER_PASSWORD,
				roles: [ 'editor' ],
			},
		} );
		expect( userRes.ok(), await userRes.text() ).toBeTruthy();
		userIds.push( ( await userRes.json() ).id );
		const editor = basicAuth( login, USER_PASSWORD );

		expect( ( await api.get( ROUTE, { headers: editor } ) ).status() ).toBe(
			403
		);
		const write = await save( PARAGRAPH( 'Editor text' ), editor );
		expect( write.status() ).toBe( 403 );

		const after = await api.get( ROUTE, { headers: adminHeaders } );
		expect( ( await after.json() ).content ).not.toContain( 'Editor text' );
	} );

	test( 'saves text and questions, normalizing keys and rich text', async () => {
		test.skip( ! fairFormActive, 'fair-form not active' );

		const res = await save(
			PARAGRAPH( 'Hello <strong>all</strong><script>alert(1)</script>' ) +
				PHONE( 'Mobile-Phone', ',"required":true' )
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
		const { content } = await res.json();
		expect( content ).toContain( '<strong>all</strong>' );
		expect( content ).not.toContain( '<script' );
		expect( content ).toContain( '"questionKey":"mobile-phone"' );
		expect( content ).toContain( '"required":true' );

		const read = await api.get( ROUTE, { headers: adminHeaders } );
		expect( ( await read.json() ).content ).toBe( content );
	} );

	test( 'refuses unsupported content and keeps the saved configuration', async () => {
		test.skip( ! fairFormActive, 'fair-form not active' );

		const saved = ( await ( await save( PHONE( 'phone' ) ) ).json() )
			.content;

		const refused = [
			// Not a text block or a question.
			'<!-- wp:image {"id":1} -->\n<figure class="wp-block-image"><img src="x.png"/></figure>\n<!-- /wp:image -->',
			// Pasted classic HTML.
			'<div>pasted</div>',
			// Excluded from Event Signup.
			'<!-- wp:fair-form/fair-form-file-upload {"questionText":"File","questionKey":"file"} /-->',
			// The same key after normalization.
			PHONE( 'Phone' ) + PHONE( 'phone' ),
			// A question without a key.
			PHONE( '' ),
			// Conditions on anything but another shared question.
			`${ PHONE(
				'phone'
			) }<!-- wp:fair-form/fair-form-conditional {"conditionSource":"eventOption","conditionOptionShortName":"dinner"} -->\n${ PARAGRAPH(
				'Dinner'
			) }\n<!-- /wp:fair-form/fair-form-conditional -->`,
			`<!-- wp:fair-form/fair-form-conditional {"conditionQuestionKey":"not_shared"} -->\n${ PARAGRAPH(
				'Hidden'
			) }\n<!-- /wp:fair-form/fair-form-conditional -->`,
		];

		for ( const content of refused ) {
			const res = await save( content );
			expect( res.status(), content ).toBe( 400 );
			expect( ( await res.json() ).code ).toBe(
				'invalid_shared_signup_blocks'
			);
		}

		const read = await api.get( ROUTE, { headers: adminHeaders } );
		expect( ( await read.json() ).content ).toBe( saved );
	} );

	test( 'accepts a condition on another shared question', async () => {
		test.skip( ! fairFormActive, 'fair-form not active' );

		const res = await save(
			`${ PHONE(
				'phone'
			) }<!-- wp:fair-form/fair-form-conditional {"conditionQuestionKey":"phone","conditionOperator":"not_empty"} -->\n${ PARAGRAPH(
				'Thanks'
			) }\n<!-- /wp:fair-form/fair-form-conditional -->`
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	} );

	test( 'an empty save removes every shared block', async () => {
		const res = await save( '' );
		expect( res.ok(), await res.text() ).toBeTruthy();
		expect( ( await res.json() ).content ).toBe( '' );

		const read = await api.get( ROUTE, { headers: adminHeaders } );
		expect( ( await read.json() ).content ).toBe( '' );
	} );

	test.describe( 'get-tickets answers', () => {
		let eventDateId;
		let eventPostId;

		const signup = ( answers ) =>
			api.post( '/wp-json/fair-events/v1/get-tickets', {
				data: {
					event_date_id: eventDateId,
					name: 'Shared Key Tester',
					email: `shared-key-${ Date.now() }-${ Math.floor(
						Math.random() * 1e6
					) }@example.test`,
					quantity: 1,
					questionnaire_answers: answers,
				},
			} );

		const phoneAnswer = ( key, value ) => ( {
			question_key: key,
			question_text: 'Phone',
			question_type: 'phone',
			answer_value: value,
			display_order: 0,
		} );

		const countSignups = async () => {
			const res = await api.get( '/wp-json/fair-events/v1/get-tickets', {
				headers: adminHeaders,
				params: { event_date: eventDateId },
			} );
			expect( res.ok() ).toBeTruthy();
			return ( await res.json() ).length;
		};

		test.beforeAll( async () => {
			const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
				headers: adminHeaders,
				data: {
					title: `Shared key test ${ Date.now() }`,
					status: 'publish',
				},
			} );
			expect( postRes.ok() ).toBeTruthy();
			eventPostId = ( await postRes.json() ).id;

			const edRes = await api.post(
				'/wp-json/fair-events/v1/event-dates',
				{
					headers: adminHeaders,
					data: {
						title: `Shared key test ${ Date.now() }`,
						start_date: '2035-07-01',
						start_time: '10:00:00',
						end_date: '2035-07-01',
						end_time: '12:00:00',
					},
				}
			);
			expect( edRes.ok() ).toBeTruthy();
			eventDateId = ( await edRes.json() ).id;
		} );

		test.afterAll( async () => {
			if ( eventPostId ) {
				await api.delete(
					`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
					{ headers: adminHeaders }
				);
			}
		} );

		test( 'a shared question answered twice is refused before any signup', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			const before = await countSignups();
			const res = await signup( [
				phoneAnswer( 'shared_phone', '+34 612 34 56 78' ),
				phoneAnswer( 'Shared_Phone', '+49 170 123 45 67' ),
			] );
			expect( res.status() ).toBe( 400 );
			expect( ( await res.json() ).code ).toBe(
				'duplicate_question_key'
			);
			expect( await countSignups() ).toBe( before );
		} );

		test( 'shared and event answers with the same configured key both save', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			const res = await signup( [
				phoneAnswer( 'shared_phone', '+34 612 34 56 78' ),
				phoneAnswer( 'phone', '+49 170 123 45 67' ),
			] );
			expect( res.ok(), await res.text() ).toBeTruthy();

			const responses = await api.get(
				'/wp-json/fair-form/v1/questionnaire-responses',
				{
					headers: adminHeaders,
					params: {
						event_date_id: eventDateId,
						title: 'Event Signup',
					},
				}
			);
			expect( responses.ok() ).toBeTruthy();
			const [ submission ] = await responses.json();
			const answers = Object.fromEntries(
				submission.answers.map( ( a ) => [
					a.question_key,
					a.answer_value,
				] )
			);
			expect( answers.shared_phone ).toBe( '+34612345678' );
			expect( answers.phone ).toBe( '+491701234567' );
		} );
	} );
} );
