/**
 * E2E: an organizer emails the participants of one event occurrence from
 * Fair Audience → Custom Mail (#1784).
 *
 * The flow runs twice. First with fair-audience-experimental deactivated:
 * the page asks for an event, previews that occurrence's participant, sends,
 * reports the result and lists the message in Mail History. Then with both
 * plugins active: Custom Mail appears once in the menu and on the page, the
 * experimental "All audience" choice is offered, and a send still delivers
 * one email per recipient.
 *
 * The event, its two occurrences and the participants are created through
 * the admin REST API and removed afterwards. Mail is captured by
 * fair-e2e-support.php and read back through fair-e2e-fee-reminders.php.
 */

import { test, expect } from '@playwright/test';
import {
	ADMIN_PASSWORD,
	ADMIN_USER,
	loginAsAdmin,
	wpCli,
} from '../support/wp-cli.js';
import { selectAfterSwitchToCode } from '../support/classic-editor.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const PAGE_URL = '/wp-admin/admin.php?page=fair-audience-custom-mail';

test.describe( 'Email the participants of an event occurrence', () => {
	const created = {
		eventPostId: 0,
		occurrenceId: 0,
		otherOccurrenceId: 0,
		participantIds: [],
		groupId: 0,
		subjects: [],
	};
	let stamp;
	let eventTitle;
	let attendee;
	let otherDateAttendee;

	const remove = ( request, path ) =>
		request.delete( `/wp-json${ path }`, { headers: adminHeaders } );

	const post = async ( request, path, data ) => {
		const res = await request.post( `/wp-json${ path }`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), `${ path }: ${ await res.text() }` ).toBeTruthy();
		return res.json();
	};

	/** Recipients of captured mail carrying this subject. */
	const deliveredTo = async ( request, subject ) => {
		const res = await request.get(
			'/wp-json/fair-e2e/v1/fee-reminders/mail',
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() )
			.filter( ( entry ) => entry.subject === subject )
			.flatMap( ( entry ) => entry.to );
	};

	test.beforeEach( async ( { request } ) => {
		stamp = Date.now();
		eventTitle = `Mail Flow Workshop ${ stamp }`;
		attendee = {
			name: 'Marta',
			surname: `Attendee${ stamp }`,
			email: `mail-flow-attendee-${ stamp }@example.test`,
		};
		otherDateAttendee = {
			name: 'Otto',
			surname: `Otherdate${ stamp }`,
			email: `mail-flow-other-${ stamp }@example.test`,
		};

		created.eventPostId = (
			await post( request, '/wp/v2/fair_event', {
				title: eventTitle,
				status: 'publish',
			} )
		).id;
		const series = await post( request, '/fair-events/v1/event-dates', {
			title: eventTitle,
			start_date: '2037-05-02',
			start_time: '10:00:00',
			end_date: '2037-05-02',
			end_time: '12:00:00',
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		created.occurrenceId = series.id;
		created.otherOccurrenceId = series.generated_occurrences[ 0 ].id;
		const link = await request.put(
			`/wp-json/fair-events/v1/event-dates/${ created.occurrenceId }`,
			{ headers: adminHeaders, data: { event_id: created.eventPostId } }
		);
		expect( link.ok() ).toBeTruthy();

		for ( const [ person, occurrence ] of [
			[ attendee, created.occurrenceId ],
			[ otherDateAttendee, created.otherOccurrenceId ],
		] ) {
			const participant = await post(
				request,
				'/fair-audience/v1/participants',
				{ ...person, email_profile: 'marketing' }
			);
			created.participantIds.push( participant.id );
			await post(
				request,
				`/fair-audience/v1/event-dates/${ occurrence }/participants/batch`,
				{ participant_ids: [ participant.id ], label: 'signed_up' }
			);
		}
		await remove( request, '/fair-e2e/v1/fee-reminders/mail' );
	} );

	test.afterEach( async ( { request } ) => {
		// Always bring the companion back, whatever the test did.
		wpCli( 'plugin activate fair-audience-experimental', {
			allowFailure: true,
		} );

		const history = await request.get(
			'/wp-json/fair-audience/v1/custom-mail',
			{ headers: adminHeaders }
		);
		if ( history.ok() ) {
			for ( const mail of await history.json() ) {
				if ( created.subjects.includes( mail.subject ) ) {
					await remove(
						request,
						`/fair-audience/v1/custom-mail/${ mail.id }`
					);
				}
			}
		}
		if ( created.groupId ) {
			await remove(
				request,
				`/fair-audience/v1/groups/${ created.groupId }`
			);
			created.groupId = 0;
		}
		for ( const id of created.participantIds ) {
			await remove( request, `/fair-audience/v1/participants/${ id }` );
		}
		if ( created.occurrenceId ) {
			await remove(
				request,
				`/fair-events/v1/event-dates/${ created.occurrenceId }`
			);
		}
		if ( created.eventPostId ) {
			await remove(
				request,
				`/wp/v2/fair_event/${ created.eventPostId }?force=true`
			);
		}
		await remove( request, '/fair-e2e/v1/fee-reminders/mail' );
		created.participantIds = [];
		created.subjects = [];
	} );

	/**
	 * Add one more person, to the first occurrence.
	 *
	 * @param {import('@playwright/test').APIRequestContext} request Request.
	 * @param {string}                                       name    First name.
	 * @param {string}                                       profile Email profile.
	 * @return {Promise<Object>} The person, with their participant ID.
	 */
	async function addAttendee( request, name, profile = 'marketing' ) {
		const person = {
			name,
			surname: `Attendee${ stamp }`,
			email: `mail-flow-${ name.toLowerCase() }-${ stamp }@example.test`,
		};
		const { id } = await post( request, '/fair-audience/v1/participants', {
			...person,
			email_profile: profile,
		} );
		created.participantIds.push( id );
		await post(
			request,
			`/fair-audience/v1/event-dates/${ created.occurrenceId }/participants/batch`,
			{ participant_ids: [ id ], label: 'signed_up' }
		);
		return { ...person, id };
	}

	const recipientBox = ( page, person ) =>
		page.getByRole( 'checkbox', {
			name: `${ person.name } ${ person.surname } ${ person.email }`,
		} );

	const recipientSearch = ( page ) =>
		page.getByRole( 'searchbox', { name: 'Search participants' } );

	/**
	 * Write the subject and content, then send.
	 *
	 * @param {import('@playwright/test').Page} page    Playwright page.
	 * @param {string}                          subject Email subject.
	 */
	async function writeAndSend( page, subject ) {
		created.subjects.push( subject );
		await page.getByRole( 'textbox', { name: 'Subject' } ).fill( subject );
		await page
			.frameLocator( '#custom-mail-content_ifr' )
			.locator( 'body' )
			.click();
		await page.keyboard.type( 'Doors open at half past nine.' );
		await page.getByRole( 'button', { name: 'Send email' } ).click();
	}

	/**
	 * Pick the first occurrence, write the email and send it.
	 *
	 * @param {import('@playwright/test').Page} page    Playwright page.
	 * @param {string}                          subject Email subject.
	 */
	async function composeAndSend( page, subject ) {
		created.subjects.push( subject );

		await page
			.getByRole( 'combobox', { name: 'Event' } )
			.selectOption( String( created.occurrenceId ) );

		// Only this occurrence's participant is previewed.
		const preview = page.locator( '.fair-audience-custom-mail__preview' );
		await expect( preview ).toContainText(
			'1 person will receive this email.'
		);
		await expect( preview ).toContainText( attendee.email );
		await expect( preview ).not.toContainText( otherDateAttendee.email );

		await page.getByRole( 'textbox', { name: 'Subject' } ).fill( subject );

		// Sending stays unavailable, with the reason, until there is content.
		const sendButton = page.getByRole( 'button', { name: 'Send email' } );
		await expect( sendButton ).toBeDisabled();
		await expect(
			page.getByText( 'Write the email content.' )
		).toBeVisible();

		const editorBody = page
			.frameLocator( '#custom-mail-content_ifr' )
			.locator( 'body' );
		await editorBody.click();
		await page.keyboard.type( 'Doors open at half past nine.' );

		await expect( sendButton ).toBeEnabled();
		await sendButton.click();
	}

	test( 'with the experimental plugin deactivated: compose, preview, send, history', async ( {
		page,
		request,
	} ) => {
		wpCli( 'plugin deactivate fair-audience-experimental' );
		const subject = `Mail flow standalone ${ stamp }`;

		await loginAsAdmin( page );
		await page.goto( PAGE_URL );

		const eventSelect = page.getByRole( 'combobox', { name: 'Event' } );
		await expect( eventSelect ).toBeVisible();

		// Standalone: an event is required and nothing experimental shows.
		await expect(
			eventSelect.locator( 'option', { hasText: 'All audience' } )
		).toHaveCount( 0 );
		await expect(
			page.getByRole( 'button', { name: 'Insert photo upload link' } )
		).toHaveCount( 0 );
		await expect(
			page.getByText(
				'Select the event whose participants should receive this email.'
			)
		).toHaveCount( 0 );

		await composeAndSend( page, subject );

		const result = page.locator( '.fair-audience-custom-mail__result' );
		await expect( result ).toContainText( '1 email was sent.' );

		// The form is ready for the next email and history has this one.
		await expect(
			page.getByRole( 'textbox', { name: 'Subject' } )
		).toHaveValue( '' );
		const historyRow = page.locator( 'tr', { hasText: subject } );
		await expect( historyRow ).toContainText( eventTitle );

		expect( await deliveredTo( request, subject ) ).toEqual( [
			attendee.email,
		] );

		// Deleting the record asks first, naming the message. A failed
		// request stays in the dialog with the record kept for a retry.
		let failedOnce = false;
		await page.route( /custom-mail(\/|%2F)\d+/, ( route ) => {
			const req = route.request();
			const method =
				req.headers()[ 'x-http-method-override' ] || req.method();
			if ( failedOnce || method !== 'DELETE' ) {
				return route.fallback();
			}
			failedOnce = true;
			return route.fulfill( {
				status: 500,
				json: {
					code: 'simulated_failure',
					message: 'Simulated history failure.',
				},
			} );
		} );
		await historyRow.getByRole( 'button', { name: 'Delete' } ).click();
		const dialog = page.getByRole( 'dialog', {
			name: new RegExp( `^Delete record — “${ subject }”, ` ),
		} );
		await expect( dialog ).toContainText( subject );
		const confirm = dialog.getByRole( 'button', { name: 'Delete record' } );
		await confirm.click();
		await expect(
			dialog.locator( '.components-notice__content' )
		).toHaveText( 'Simulated history failure.' );
		await confirm.click();
		await expect( dialog ).toBeHidden();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: `The record of “${ subject }” was deleted.`,
			} )
		).toBeVisible();
		await expect( page.locator( 'tr', { hasText: subject } ) ).toHaveCount(
			0
		);
		await expect(
			page.getByRole( 'heading', { name: 'Mail History' } )
		).toBeFocused();
	} );

	test( 'with the experimental plugin deactivated: excludes, includes again and mails who is checked', async ( {
		page,
		request,
	} ) => {
		wpCli( 'plugin deactivate fair-audience-experimental' );
		const nora = await addAttendee( request, 'Nora' );
		const omar = await addAttendee( request, 'Omar' );
		const dina = await addAttendee( request, 'Dina', 'declined' );
		const subject = `Mail flow exclusions ${ stamp }`;

		await loginAsAdmin( page );
		await page.goto( PAGE_URL );
		await page
			.getByRole( 'combobox', { name: 'Event' } )
			.selectOption( String( created.occurrenceId ) );

		const preview = page.locator( '.fair-audience-custom-mail__preview' );
		await expect( preview ).toContainText(
			'3 people will receive this email.'
		);
		await expect( recipientBox( page, dina ) ).toBeDisabled();
		await expect( preview ).toContainText( 'No marketing consent' );

		await recipientBox( page, nora ).uncheck();
		await recipientBox( page, omar ).uncheck();
		await expect( preview ).toContainText(
			'1 person will receive this email.'
		);
		await recipientBox( page, omar ).check();

		// A search only hides people, and Enter in it sends nothing.
		await recipientSearch( page ).fill( omar.email );
		await recipientSearch( page ).press( 'Enter' );
		await expect( recipientBox( page, nora ) ).toHaveCount( 0 );
		await expect( preview ).toContainText(
			'2 people will receive this email.'
		);

		// Without the consent filter Dina can be reached; Nora stays out.
		const marketing = page.getByRole( 'checkbox', {
			name: 'Marketing email',
		} );
		await marketing.uncheck();
		await expect( preview ).toContainText(
			'3 people will receive this email.'
		);
		await recipientSearch( page ).fill( '' );
		await expect( recipientBox( page, nora ) ).not.toBeChecked();
		await expect( recipientBox( page, dina ) ).toBeChecked();
		await marketing.check();
		await expect( preview ).toContainText(
			'2 people will receive this email.'
		);
		await expect( recipientBox( page, nora ) ).not.toBeChecked();

		await writeAndSend( page, subject );
		await expect(
			page.locator( '.fair-audience-custom-mail__result' )
		).toContainText( '2 emails were sent.' );
		expect( ( await deliveredTo( request, subject ) ).sort() ).toEqual(
			[ attendee.email, omar.email ].sort()
		);
	} );

	test( 'with both plugins active: counts the whole audience and mails a group without the excluded', async ( {
		page,
		request,
	} ) => {
		const nora = await addAttendee( request, 'Nora' );
		const omar = await addAttendee( request, 'Omar' );
		const groupName = `Mail flow group ${ stamp }`;
		created.groupId = (
			await post( request, '/fair-audience/v1/groups', {
				name: groupName,
			} )
		).id;
		for ( const { id } of [ nora, omar ] ) {
			await post(
				request,
				`/fair-audience/v1/groups/${ created.groupId }/participants`,
				{ participant_id: id }
			);
		}
		const subject = `Mail flow group ${ stamp }`;

		// The whole audience is previewed first, whoever it holds.
		const everyone = await post(
			request,
			'/fair-audience/v1/custom-mail/preview',
			{ is_marketing: true }
		);
		const reachable = everyone.filter(
			( r ) => r.has_valid_email && ! r.would_skip_marketing
		).length;

		await loginAsAdmin( page );
		await page.goto( PAGE_URL );
		const preview = page.locator( '.fair-audience-custom-mail__preview' );
		await expect( preview ).toContainText(
			`${ reachable } people will receive this email.`
		);
		await recipientSearch( page ).fill( nora.email );
		await recipientBox( page, nora ).uncheck();
		await expect( preview ).toContainText(
			`${ reachable - 1 } people will receive this email.`
		);
		await recipientSearch( page ).fill( '' );

		// Narrowing to her group keeps her excluded.
		await page
			.getByRole( 'checkbox', { name: `${ groupName } (2)` } )
			.check();
		await expect( preview ).toContainText(
			'1 person will receive this email.'
		);
		await expect( recipientBox( page, nora ) ).not.toBeChecked();

		await writeAndSend( page, subject );
		await expect(
			page.locator( '.fair-audience-custom-mail__result' )
		).toContainText( '1 email was sent.' );
		expect( await deliveredTo( request, subject ) ).toEqual( [
			omar.email,
		] );
	} );

	test( 'with both plugins active: one page, one email per recipient', async ( {
		page,
		request,
	} ) => {
		const subject = `Mail flow both ${ stamp }`;

		await loginAsAdmin( page );
		await page.goto( PAGE_URL );

		// One menu entry and one mounted page.
		await expect(
			page.locator(
				'#adminmenu a[href="admin.php?page=fair-audience-custom-mail"]'
			)
		).toHaveCount( 1 );
		await expect(
			page.locator( '#fair-audience-custom-mail-root' )
		).toHaveCount( 1 );
		await expect(
			page.locator( '.fair-audience-custom-mail' )
		).toHaveCount( 1 );
		await expect(
			page.getByRole( 'heading', { name: 'Custom Mail', level: 1 } )
		).toHaveCount( 1 );

		// The experimental all-audience choice is offered here.
		await expect(
			page
				.getByRole( 'combobox', { name: 'Event' } )
				.locator( 'option', { hasText: 'All audience' } )
		).toHaveCount( 1 );

		await composeAndSend( page, subject );

		await expect(
			page.locator( '.fair-audience-custom-mail__result' )
		).toContainText( '1 email was sent.' );
		await expect( page.locator( 'tr', { hasText: subject } ) ).toHaveCount(
			1
		);

		expect( await deliveredTo( request, subject ) ).toEqual( [
			attendee.email,
		] );
	} );

	test( 'sends Code-view edits and inserted event links', async ( {
		page,
	} ) => {
		const subject = `Mail flow code view ${ stamp }`;
		created.subjects.push( subject );
		const code = page.locator( '#custom-mail-content' );

		await loginAsAdmin( page );
		await page.goto( PAGE_URL );
		await page
			.getByRole( 'combobox', { name: 'Event' } )
			.selectOption( String( created.occurrenceId ) );
		await expect(
			page.locator( '.fair-audience-custom-mail__preview' )
		).toContainText( '1 person will receive this email.' );
		await page.getByRole( 'textbox', { name: 'Subject' } ).fill( subject );

		// The event page link wraps the selected visual text.
		const visual = page
			.frameLocator( '#custom-mail-content_ifr' )
			.locator( 'body' );
		await visual.click();
		await page.keyboard.type( 'Details here' );
		await page.keyboard.press( 'Shift+Home' );
		await page
			.getByRole( 'button', { name: 'Insert event page link' } )
			.click();
		await expect(
			visual.getByRole( 'link', { name: 'Details here' } )
		).toHaveAttribute( 'href', '{event_page_url}' );

		// A quicktag edit in the Code view fires no input event.
		await page.locator( '#custom-mail-content-html' ).click();
		await code.evaluate( ( el ) => {
			el.value += '<p>Bring water.</p>';
		} );
		await selectAfterSwitchToCode( code, 'water' );
		await page.locator( '#qt_custom-mail-content_strong' ).click();

		const sendRequest = page.waitForRequest(
			( req ) =>
				req.method() === 'POST' &&
				/custom-mail(\?|$|&)/.test( decodeURIComponent( req.url() ) ) &&
				! decodeURIComponent( req.url() ).includes( 'preview' )
		);
		await page.getByRole( 'button', { name: 'Send email' } ).click();
		const content = ( await sendRequest ).postDataJSON().content;

		expect( content ).toContain( 'href="{event_page_url}"' );
		expect( content ).toContain( 'Details here</a>' );
		expect( content ).toContain( '<strong>water</strong>' );
		await expect(
			page.locator( '.fair-audience-custom-mail__result' )
		).toContainText( '1 email was sent.' );
	} );
} );
