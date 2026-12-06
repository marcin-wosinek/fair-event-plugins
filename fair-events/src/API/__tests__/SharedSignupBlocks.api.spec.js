/**
 * Playwright API tests for the site-wide Event Signup blocks (#2577):
 * `/fair-events/v1/shared-signup-blocks` (administrators only, validated and
 * normalized on save, empty clears) and the get-tickets refusal of a shared
 * question answered twice.
 *
 * Polylang language variants (#2635) use the test-only Polylang stubs in
 * `e2e/mu-plugins/fair-e2e-support.php`: `/fair-e2e/v1/polylang-languages`
 * configures the languages (an empty list stands for Polylang inactive) and
 * each page's language. Get-tickets checks answers against the variant of the
 * page named by the form's server-issued context.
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

	test.describe( 'Polylang language variants (#2635)', () => {
		const LANGUAGES = [
			{ slug: 'en', name: 'English', locale: 'en_US' },
			{ slug: 'es', name: 'Español', locale: 'es_ES' },
		];
		const languageRoute = ( slug ) => `${ ROUTE }/languages/${ slug }`;
		const SHORT = ( key, text, extra = '' ) =>
			`<!-- wp:fair-form/fair-form-short-text {"questionText":"${ text }","questionKey":"${ key }"${ extra }} /-->`;
		const SITE_WIDE = PHONE( 'site_phone', ',"required":true' );
		const EN = SHORT(
			'en_name',
			'Your name in English',
			',"required":true'
		);
		const ES =
			SHORT( 'es_q', '¿Vienes?', ',"required":true' ) +
			'<!-- wp:fair-form/fair-form-conditional {"conditionQuestionKey":"es_q","conditionOperator":"equals","conditionValue":"si"} -->\n<div class="wp-block-fair-form-fair-form-conditional">' +
			SHORT( 'es_detail', 'Detalles', ',"required":true' ) +
			'</div>\n<!-- /wp:fair-form/fair-form-conditional -->';

		let eventDateId;
		let otherEventDateId;
		const pageIds = {};
		const postIds = [];

		const configure = ( languages, postLanguages ) =>
			api.put( '/wp-json/fair-e2e/v1/polylang-languages', {
				headers: adminHeaders,
				data: {
					languages,
					...( postLanguages
						? { post_languages: postLanguages }
						: {} ),
				},
			} );

		const saveLanguage = ( slug, content, headers = adminHeaders ) =>
			api.put( languageRoute( slug ), { headers, data: { content } } );

		const formOf = async ( pageId ) => {
			const res = await api.get( `/?page_id=${ pageId }` );
			expect( res.ok() ).toBeTruthy();
			const html = await res.text();
			const context = html.match( /data-form-context="([^"]+)"/ );
			expect( context, 'form context in the page' ).toBeTruthy();
			const keys = Array.from(
				html.matchAll(
					/data-fair-form-question[^>]*data-question-key="([^"]+)"|data-question-key="([^"]+)"[^>]*data-fair-form-question/g
				),
				( match ) => match[ 1 ] || match[ 2 ]
			);
			return { context: context[ 1 ], html, keys };
		};

		const answer = ( key, value, text = 'Sent by the browser' ) => ( {
			question_key: key,
			question_text: text,
			question_type: 'short_text',
			answer_value: value,
			display_order: 0,
		} );

		const signup = ( answers, formContext, dateId = eventDateId ) => {
			const email = `lang-variant-${ Date.now() }-${ Math.floor(
				Math.random() * 1e6
			) }@example.test`;
			return api
				.post( '/wp-json/fair-events/v1/get-tickets', {
					data: {
						event_date_id: dateId,
						name: 'Language Variant Tester',
						email,
						quantity: 1,
						questionnaire_answers: answers,
						...( formContext ? { form_context: formContext } : {} ),
					},
				} )
				.then( ( res ) => ( { res, email } ) );
		};

		const storedAnswers = async ( marker ) => {
			const res = await api.get(
				'/wp-json/fair-form/v1/questionnaire-responses',
				{
					headers: adminHeaders,
					params: {
						event_date_id: eventDateId,
						title: 'Event Signup',
					},
				}
			);
			expect( res.ok() ).toBeTruthy();
			const submission = ( await res.json() ).find( ( item ) =>
				item.answers.some( ( a ) => a.answer_value === marker )
			);
			expect( submission, `submission with ${ marker }` ).toBeTruthy();
			return Object.fromEntries(
				submission.answers.map( ( a ) => [ a.question_key, a ] )
			);
		};

		const createEventDate = async ( title ) => {
			const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
				headers: adminHeaders,
				data: {
					title,
					start_date: '2035-08-01',
					start_time: '10:00:00',
					end_date: '2035-08-01',
					end_time: '12:00:00',
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return ( await res.json() ).id;
		};

		const createPage = async ( title, dateId ) => {
			const res = await api.post( '/wp-json/wp/v2/pages', {
				headers: adminHeaders,
				data: {
					title,
					status: 'publish',
					content: `<!-- wp:fair-events/event-signup {"eventDateId":${ dateId }} /-->`,
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			const id = ( await res.json() ).id;
			postIds.push( id );
			return id;
		};

		test.beforeAll( async () => {
			const stamp = Date.now();
			eventDateId = await createEventDate(
				`Language variants ${ stamp }`
			);
			otherEventDateId = await createEventDate(
				`Language variants other ${ stamp }`
			);
			// Translated pages selling the same event date, and one without
			// a language.
			pageIds.en = await createPage(
				`Signup EN ${ stamp }`,
				eventDateId
			);
			pageIds.es = await createPage(
				`Signup ES ${ stamp }`,
				eventDateId
			);
			pageIds.none = await createPage(
				`Signup no language ${ stamp }`,
				eventDateId
			);

			const configured = await configure( LANGUAGES, {
				[ pageIds.en ]: 'en',
				[ pageIds.es ]: 'es',
			} );
			expect( configured.ok(), await configured.text() ).toBeTruthy();
			for ( const { slug } of LANGUAGES ) {
				await api.delete( languageRoute( slug ), {
					headers: adminHeaders,
				} );
			}
		} );

		test.afterAll( async () => {
			await configure( LANGUAGES );
			for ( const { slug } of LANGUAGES ) {
				await api.delete( languageRoute( slug ), {
					headers: adminHeaders,
				} );
			}
			await configure( [], {} );
			for ( const id of postIds ) {
				await api.delete( `/wp-json/wp/v2/pages/${ id }?force=true`, {
					headers: adminHeaders,
				} );
			}
		} );

		test( 'lists configured languages without variants, for administrators only', async () => {
			const res = await api.get( ROUTE, { headers: adminHeaders } );
			expect( res.ok() ).toBeTruthy();
			expect( ( await res.json() ).languages ).toEqual( [
				{ slug: 'en', name: 'English', content: null },
				{ slug: 'es', name: 'Español', content: null },
			] );

			expect( ( await api.get( languageRoute( 'en' ) ) ).status() ).toBe(
				401
			);
			expect(
				( await saveLanguage( 'en', PARAGRAPH( 'x' ), {} ) ).status()
			).toBe( 401 );
			expect(
				( await api.delete( languageRoute( 'en' ) ) ).status()
			).toBe( 401 );

			const unknown = await saveLanguage( 'fr', PARAGRAPH( 'Bonjour' ) );
			expect( unknown.status() ).toBe( 404 );
			expect( ( await unknown.json() ).code ).toBe(
				'rest_shared_signup_language_not_found'
			);
		} );

		test( 'saves each language independently and validates like the site-wide blocks', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			expect( ( await save( SITE_WIDE ) ).ok() ).toBeTruthy();
			const en = await saveLanguage( 'en', EN );
			expect( en.ok(), await en.text() ).toBeTruthy();
			const es = await saveLanguage( 'es', ES );
			expect( es.ok(), await es.text() ).toBeTruthy();
			const esContent = ( await es.json() ).content;

			const refused = await saveLanguage(
				'en',
				'<!-- wp:fair-form/fair-form-file-upload {"questionText":"File","questionKey":"file"} /-->'
			);
			expect( refused.status() ).toBe( 400 );

			// Editing English leaves Spanish and the site-wide blocks alone.
			expect(
				( await saveLanguage( 'en', EN + PARAGRAPH( 'Hello' ) ) ).ok()
			).toBeTruthy();
			const read = await (
				await api.get( ROUTE, { headers: adminHeaders } )
			).json();
			expect( read.content ).toContain( 'site_phone' );
			const byLanguage = Object.fromEntries(
				read.languages.map( ( l ) => [ l.slug, l.content ] )
			);
			expect( byLanguage.en ).toContain( 'Hello' );
			expect( byLanguage.es ).toBe( esContent );
		} );

		test( 'each translated page renders its own variant and form context', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			const en = await formOf( pageIds.en );
			expect( en.keys ).toContain( 'shared_en_name' );
			expect( en.keys ).not.toContain( 'shared_es_q' );
			expect( en.keys ).not.toContain( 'shared_site_phone' );

			const es = await formOf( pageIds.es );
			expect( es.keys ).toEqual(
				expect.arrayContaining( [ 'shared_es_q', 'shared_es_detail' ] )
			);
			expect( es.keys ).not.toContain( 'shared_en_name' );
			expect( es.context ).not.toBe( en.context );

			const none = await formOf( pageIds.none );
			expect( none.keys ).toContain( 'shared_site_phone' );
		} );

		test( 'validates and stores the answers of the page’s own variant', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );
			const { context } = await formOf( pageIds.en );

			// Another variant's answer does not satisfy English.
			const missing = await signup(
				[ answer( 'shared_es_q', 'si' ) ],
				context
			);
			expect( missing.res.status() ).toBe( 400 );
			expect( ( await missing.res.json() ).code ).toBe(
				'required_question_missing'
			);

			const marker = `en-${ Date.now() }`;
			const ok = await signup(
				[
					answer( 'shared_en_name', marker ),
					answer( 'shared_es_q', 'si' ),
					answer( 'shared_site_phone', '+34 612 34 56 78' ),
				],
				context
			);
			expect( ok.res.ok(), await ok.res.text() ).toBeTruthy();

			const stored = await storedAnswers( marker );
			// Labelled from the configuration, not the browser.
			expect( stored.shared_en_name.question_text ).toBe(
				'Your name in English'
			);
			expect( stored ).not.toHaveProperty( 'shared_es_q' );
			expect( stored ).not.toHaveProperty( 'shared_site_phone' );
		} );

		test( 'requires a conditional question only when its section shows', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );
			const { context } = await formOf( pageIds.es );

			const hidden = await signup(
				[ answer( 'shared_es_q', 'no' ) ],
				context
			);
			expect( hidden.res.ok(), await hidden.res.text() ).toBeTruthy();

			const shown = await signup(
				[ answer( 'shared_es_q', 'si' ) ],
				context
			);
			expect( shown.res.status() ).toBe( 400 );
			expect( ( await shown.res.json() ).message ).toContain(
				'Detalles'
			);

			const marker = `es-${ Date.now() }`;
			const answered = await signup(
				[
					answer( 'shared_es_q', 'si' ),
					answer( 'shared_es_detail', marker ),
				],
				context
			);
			expect( answered.res.ok(), await answered.res.text() ).toBeTruthy();
		} );

		test( 'refuses a tampered or mismatched form context', async () => {
			const { context } = await formOf( pageIds.en );
			const tampered = context.replace( /.$/, ( c ) =>
				c === '0' ? '1' : '0'
			);
			for ( const [ value, dateId ] of [
				[ tampered, eventDateId ],
				[ 'not-a-context', eventDateId ],
				// Issued for another event's form.
				[ context, otherEventDateId ],
			] ) {
				const { res } = await signup(
					[ answer( 'shared_en_name', 'x' ) ],
					value,
					dateId
				);
				expect( res.status() ).toBe( 400 );
				expect( ( await res.json() ).code ).toBe(
					'invalid_form_context'
				);
			}
		} );

		test( 'a request without a form context keeps the previous behavior', async () => {
			const { res } = await signup( [] );
			expect( res.ok(), await res.text() ).toBeTruthy();
		} );

		test( 'an empty variant submits with only the event’s own answers', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );
			const empty = await saveLanguage( 'es', '' );
			expect( empty.ok() ).toBeTruthy();
			expect( ( await empty.json() ).content ).toBe( '' );

			const listed = await (
				await api.get( ROUTE, { headers: adminHeaders } )
			).json();
			expect(
				listed.languages.find( ( l ) => l.slug === 'es' ).content
			).toBe( '' );

			const form = await formOf( pageIds.es );
			expect(
				form.keys.filter( ( key ) => key.startsWith( 'shared_' ) )
			).toEqual( [] );
			const { res } = await signup( [], form.context );
			expect( res.ok(), await res.text() ).toBeTruthy();
		} );

		test( 'a page without a language, or a removed variant, uses the site-wide blocks', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			const none = await formOf( pageIds.none );
			const required = await signup( [], none.context );
			expect( required.res.status() ).toBe( 400 );
			expect( ( await required.res.json() ).code ).toBe(
				'required_question_missing'
			);

			const cleared = await api.delete( languageRoute( 'es' ), {
				headers: adminHeaders,
			} );
			expect( cleared.ok() ).toBeTruthy();
			expect( ( await cleared.json() ).content ).toBeNull();

			// Follows later site-wide edits.
			expect(
				(
					await save(
						SITE_WIDE + SHORT( 'site_extra', 'Anything else?' )
					)
				).ok()
			).toBeTruthy();
			const es = await formOf( pageIds.es );
			expect( es.keys ).toEqual(
				expect.arrayContaining( [
					'shared_site_phone',
					'shared_site_extra',
				] )
			);
			const fallback = await signup( [], es.context );
			expect( fallback.res.status() ).toBe( 400 );

			// English keeps its own blocks.
			expect( ( await formOf( pageIds.en ) ).keys ).toContain(
				'shared_en_name'
			);
		} );

		test( 'without Polylang every page uses the site-wide blocks, and variants return with it', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );

			expect( ( await configure( [] ) ).ok() ).toBeTruthy();
			const read = await (
				await api.get( ROUTE, { headers: adminHeaders } )
			).json();
			expect( read.languages ).toEqual( [] );
			expect(
				(
					await api.get( languageRoute( 'en' ), {
						headers: adminHeaders,
					} )
				).status()
			).toBe( 404 );

			const en = await formOf( pageIds.en );
			expect( en.keys ).toContain( 'shared_site_phone' );
			expect( en.keys ).not.toContain( 'shared_en_name' );

			expect( ( await configure( LANGUAGES ) ).ok() ).toBeTruthy();
			expect( ( await formOf( pageIds.en ) ).keys ).toContain(
				'shared_en_name'
			);
		} );

		test( 'earlier answers stay readable after the variant changes', async () => {
			test.skip( ! fairFormActive, 'fair-form not active' );
			const { context } = await formOf( pageIds.en );
			const marker = `kept-${ Date.now() }`;
			const ok = await signup(
				[ answer( 'shared_en_name', marker ) ],
				context
			);
			expect( ok.res.ok(), await ok.res.text() ).toBeTruthy();

			expect( ( await saveLanguage( 'en', '' ) ).ok() ).toBeTruthy();
			const stored = await storedAnswers( marker );
			expect( stored.shared_en_name.question_text ).toBe(
				'Your name in English'
			);
		} );
	} );
} );
