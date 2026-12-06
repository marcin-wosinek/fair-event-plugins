/**
 * E2E: an organizer restricts a ticket type to a Fair Audience group; the
 * restriction survives a reload, anonymous visitors and someone typing a
 * member's email don't see the ticket, and the member's own link does.
 *
 * Needs Fair Audience Experimental's groups bundle, with Fair Events
 * Experimental off; the test sets both and restores them afterwards.
 */

import { test, expect } from '../support/plugin-state.js';
import { apiFetch, openAdminApi } from '../support/wp-admin.js';
import {
	closeContexts,
	createEventDate,
	createEventPost,
	createSignupPage,
	eventFixtures,
	runTeardown,
	saveFreeTickets,
} from '../support/event-fixtures.js';

test( 'organizer restrictions survive reload and control public availability', async ( {
	browser,
	pluginState,
} ) => {
	test.setTimeout( 90_000 );
	const stamp = Date.now();
	const fixtures = eventFixtures();
	fixtures.participantEmail( `%-${ stamp }@example.test` );
	// The groups bundle needs Audience Experimental (and so Audience) active;
	// pluginState restores all three after the test.
	pluginState.activate( 'fair-audience' );
	pluginState.activate( 'fair-audience-experimental' );
	pluginState.deactivate( 'fair-events-experimental' );

	const adminContext = await browser.newContext();
	const adminPage = await adminContext.newPage();
	await openAdminApi( adminPage );

	let groupId;
	const contexts = [];
	try {
		const eventDate = await createEventDate( adminPage, fixtures, {
			title: `Group restriction e2e ${ stamp }`,
			start_date: '2037-02-01',
			start_time: '10:00:00',
			end_date: '2037-02-01',
			end_time: '12:00:00',
		} );
		const eventPost = await createEventPost( adminPage, fixtures, {
			title: `Group restriction event ${ stamp }`,
			status: 'publish',
		} );
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDate.id }`,
			method: 'PUT',
			data: { event_id: eventPost.id },
		} );
		const eventDateId = eventDate.id;
		const groupName = `Members ${ stamp }`;
		const group = await apiFetch( adminPage, {
			path: '/fair-audience/v1/groups',
			method: 'POST',
			data: { name: groupName },
		} );
		groupId = group.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [ { name: 'Members Only' }, { name: 'Open' } ],
			salePeriodName: 'Always open',
		} );
		expect(
			tickets.ticket_types.some( ( type ) => type.name === 'Open' )
		).toBe( true );
		const identityEventDate = await createEventDate( adminPage, fixtures, {
			title: 'Group restriction identity event',
			start_date: '2037-01-01',
			start_time: '10:00:00',
			end_date: '2037-01-01',
			end_time: '12:00:00',
		} );
		const identityEventDateId = identityEventDate.id;
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ identityEventDateId }`,
			method: 'PUT',
			data: { event_id: eventPost.id },
		} );
		const identityTickets = await saveFreeTickets(
			adminPage,
			identityEventDateId,
			{
				types: [ { name: 'Identity ticket' } ],
				salePeriodName: 'Always open',
			}
		);
		const identityTypeId = identityTickets.ticket_types[ 0 ].id;

		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Group restriction signup ${ stamp }`,
			eventDateId
		);
		const signupPageId = signupPage.id;

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
		);
		// The group picker lives in the ticket's settings panel (#2653).
		await adminPage
			.getByRole( 'button', { name: 'Ticket settings: Members Only' } )
			.click();
		const groupInput = adminPage.getByLabel( 'Limit to groups' );
		await groupInput.fill( groupName );
		await groupInput.press( 'Enter' );
		await adminPage.getByRole( 'button', { name: 'Save changes' } ).click();
		await expect(
			adminPage
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();

		await adminPage.reload();
		await expect(
			adminPage
				.getByRole( 'row' )
				.filter( {
					has: adminPage.locator( 'input[value="Members Only"]' ),
				} )
				.getByText( `Group: ${ groupName }`, { exact: true } )
		).toBeVisible();

		const anonymousContext = await browser.newContext();
		contexts.push( anonymousContext );
		const anonymousPage = await anonymousContext.newPage();
		await anonymousPage.goto( `/?page_id=${ signupPageId }` );
		await expect(
			anonymousPage.getByRole( 'radio', { name: /^Open/ } )
		).toBeVisible();
		await expect(
			anonymousPage.getByRole( 'radio', { name: /^Members Only/ } )
		).toHaveCount( 0 );

		const memberContext = await browser.newContext();
		contexts.push( memberContext );
		const memberEmail = `eligible-${ stamp }@example.test`;
		const memberName = `Eligible Member ${ stamp }`;
		const participant = await apiFetch( adminPage, {
			path: '/fair-audience/v1/participants',
			method: 'POST',
			data: {
				name: memberName,
				email: memberEmail,
				status: 'confirmed',
			},
		} );
		const participantId = participant.id;
		await apiFetch( adminPage, {
			path: `/fair-audience/v1/groups/${ groupId }/participants`,
			method: 'POST',
			data: { participant_id: participantId },
		} );
		const memberPage = await memberContext.newPage();
		await memberPage.goto( `/?page_id=${ signupPageId }` );
		const signupResult = await memberPage.evaluate(
			async ( data ) => {
				const response = await fetch(
					'/wp-json/fair-events/v1/get-tickets',
					{
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify( data ),
					}
				);
				return { ok: response.ok, body: await response.json() };
			},
			{
				event_date_id: identityEventDateId,
				ticket_type_id: identityTypeId,
				name: memberName,
				email: memberEmail,
			}
		);
		expect(
			signupResult.ok,
			JSON.stringify( signupResult.body )
		).toBeTruthy();
		// Typing a member's email is not being that member: nothing is
		// saved, no session opens, and the members' ticket stays hidden.
		expect( signupResult.body.status ).toBe( 'email_recognized' );
		expect(
			( await memberContext.cookies() ).some(
				( cookie ) => cookie.name === 'fair_audience_session'
			)
		).toBe( false );
		await memberPage.reload();
		await expect(
			memberPage.getByRole( 'radio', { name: /^Open/ } )
		).toBeVisible();
		await expect(
			memberPage.getByRole( 'radio', { name: /^Members Only/ } )
		).toHaveCount( 0 );

		// The member's own link recognises them.
		const { token } = await apiFetch( adminPage, {
			path: '/fair-e2e/v1/event-signup/participant-token',
			method: 'POST',
			data: {
				participant_id: participantId,
				event_date_id: identityEventDateId,
			},
		} );
		await memberPage.goto(
			`/?page_id=${ signupPageId }&participant_token=${ token }`
		);
		await expect(
			memberPage.getByRole( 'radio', { name: /^Members Only/ } )
		).toBeVisible( { timeout: 15_000 } );
	} finally {
		await runTeardown( [
			[ 'close visitor contexts', () => closeContexts( contexts ) ],
			[
				'delete group',
				() =>
					groupId &&
					apiFetch( adminPage, {
						path: `/fair-audience/v1/groups/${ groupId }`,
						method: 'DELETE',
					} ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext.close() ],
		] );
	}
} );
