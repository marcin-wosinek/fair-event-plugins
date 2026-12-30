/**
 * Playwright API tests for answers sent with POST
 * /fair-audience/v1/audience-signup: they are stored for new and known
 * participants alike, whatever happens with the mailing request (#2950).
 */

import { test, expect, request } from '@playwright/test';
import { authHeaders, BASE_URL } from './support/signup-fixtures.js';
import { mailingRequests, testAddresses } from './support/mailing-requests.js';

const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';
const RESPONSES = '/wp-json/fair-form/v1/questionnaire-responses';
const SIGNUP = '/wp-json/fair-audience/v1/audience-signup';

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
