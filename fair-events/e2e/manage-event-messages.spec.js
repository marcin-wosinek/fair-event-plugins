/**
 * E2E: the Manage Event Messages tab (#2126). An organizer writes a booking
 * confirmation message with a link in the classic editor, sees the tab
 * marked as unsaved, saves it, and finds it again after reloading the page.
 * Saving from the Code view captures quicktag edits that fire no input event,
 * and the editor keeps working after switching to another tab and back
 * (#2232). Organizers can resize the editor by dragging its handle or with
 * the keyboard without losing the draft across Visual/Code switches and
 * saves (#2500).
 *
 * The post-event thank-you message (#2548) has its own card beside it: it
 * is saved, reloaded, edited and cleared on desktop and mobile, both cards'
 * drafts survive a tab switch, and a date of a series shows the series'
 * message read-only with a link to edit it there.
 */

import { test, expect } from '@playwright/test';

const WP_ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const WP_ADMIN_PASS = process.env.WP_ADMIN_PASS || 'password';

async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			// eslint-disable-next-line no-undef
			const data = await wp.apiFetch( opts );
			return { ok: true, data };
		} catch ( error ) {
			return {
				ok: false,
				error: { message: error?.message, code: error?.code },
			};
		}
	}, options );

	if ( ! result.ok ) {
		throw new Error(
			`apiFetch ${ options.method || 'GET' } ${
				options.path
			} failed: ${ JSON.stringify( result.error ) }`
		);
	}

	return result.data;
}

async function login( page ) {
	await page.goto( '/wp-admin' );
	if ( page.url().includes( 'wp-login.php' ) ) {
		await page.fill( '#user_login', WP_ADMIN_USER );
		await page.fill( '#user_pass', WP_ADMIN_PASS );
		await page.click( '#wp-submit' );
	}
	await page.waitForSelector( '#wpadminbar' );
}

// The admin bar renders before the page's scripts, and the dashboard does
// not always load wp-api-fetch; open a page that does before the fixtures
// call it.
async function loginForApi( page ) {
	await login( page );
	await page.goto( '/wp-admin/admin.php?page=fair-events-all-events' );
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
}

const messagesUrl = ( eventDateId ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=messages`;

test.describe( 'Manage Event Messages tab', () => {
	let eventDateId;

	test.beforeEach( async ( { page } ) => {
		await loginForApi( page );
		const eventDate = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Messages tab ${ Date.now() }`,
				start_date: '2036-04-01',
				start_time: '10:00:00',
				end_date: '2036-04-01',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;
	} );

	test.afterEach( async ( { page } ) => {
		if ( eventDateId ) {
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'DELETE',
			} );
		}
	} );

	test( 'writes, saves and reloads a message with a link', async ( {
		page,
	} ) => {
		await page.goto( messagesUrl( eventDateId ) );

		const messagesTab = page.getByRole( 'tab', { name: /^Messages/ } );
		await expect( messagesTab ).toHaveAttribute( 'aria-selected', 'true' );

		// The classic editor mounts with its visual and code views.
		const visual = page
			.frameLocator(
				'#fair-events-booking-message-' + eventDateId + '_ifr'
			)
			.locator( 'body' );
		await expect( visual ).toBeVisible();

		// Write HTML in the code view, then return to the visual view.
		await page
			.locator( `#fair-events-booking-message-${ eventDateId }-html` )
			.click();
		await page
			.locator( `#fair-events-booking-message-${ eventDateId }` )
			.fill(
				'<p>Doors open at 9. <a href="https://example.com/venue">Venue details</a></p>'
			);
		await page
			.locator( `#fair-events-booking-message-${ eventDateId }-tmce` )
			.click();
		await expect(
			visual.getByRole( 'link', { name: 'Venue details' } )
		).toBeVisible();

		// Typing in the visual view marks the tab as unsaved.
		await visual.click();
		await page.keyboard.press( 'Control+End' );
		await page.keyboard.press( 'Enter' );
		await page.keyboard.type( 'See you there.' );
		await expect( messagesTab ).toHaveText( 'Messages •' );

		await page.getByRole( 'button', { name: 'Save message' } ).click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText:
					'Message saved. It will be added to confirmation emails for new bookings.',
			} )
		).toBeVisible();
		await expect( messagesTab ).toHaveText( 'Messages' );

		await page.reload();
		await expect(
			visual.getByRole( 'link', { name: 'Venue details' } )
		).toHaveAttribute( 'href', 'https://example.com/venue' );
		await expect( visual ).toContainText( 'See you there.' );

		const saved = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/booking-message`,
		} );
		expect( saved.message ).toContain(
			'<a href="https://example.com/venue">Venue details</a>'
		);
		expect( saved.message ).toContain( '<p>See you there.</p>' );
	} );

	test( 'saves Code-view edits and keeps editing after a tab switch', async ( {
		page,
	} ) => {
		const id = `fair-events-booking-message-${ eventDateId }`;
		const code = page.locator( `#${ id }` );
		const visual = page.frameLocator( `#${ id }_ifr` ).locator( 'body' );
		const saveButton = page.getByRole( 'button', { name: 'Save message' } );
		const savedNotice = page.locator( '.components-notice__content', {
			hasText:
				'Message saved. It will be added to confirmation emails for new bookings.',
		} );
		const readSaved = async () =>
			(
				await apiFetch( page, {
					path: `/fair-events/v1/event-dates/${ eventDateId }/booking-message`,
				} )
			).message;

		await page.goto( messagesUrl( eventDateId ) );
		await expect( visual ).toBeVisible();

		// Write in the Code view, then bold a word with the quicktag, which
		// changes the textarea without an input event, and save from there.
		await page.locator( `#${ id }-html` ).click();
		await code.fill( '<p>Bring water.</p>' );
		await code.evaluate( ( el ) => el.setSelectionRange( 9, 14 ) );
		await page.locator( `#qt_${ id }_strong` ).click();
		await expect( code ).toHaveValue(
			'<p>Bring <strong>water</strong>.</p>'
		);
		await saveButton.click();
		await expect( savedNotice ).toBeVisible();
		expect( await readSaved() ).toContain( '<strong>water</strong>' );

		// The saved message comes back after reloading.
		await page.reload();
		await page.locator( `#${ id }-tmce` ).click();
		await expect( visual.locator( 'strong' ) ).toHaveText( 'water' );

		// Another tab unmounts the editor; returning mounts a working one.
		await page.getByRole( 'tab', { name: /^Statistics/ } ).click();
		await expect( page.locator( `#${ id }` ) ).toHaveCount( 0 );
		await page.getByRole( 'tab', { name: /^Messages/ } ).click();
		await expect( visual.locator( 'strong' ) ).toHaveText( 'water' );
		await visual.click();
		await page.keyboard.press( 'Control+End' );
		await page.keyboard.press( 'Enter' );
		await page.keyboard.type( 'And a hat.' );
		await expect(
			page.getByRole( 'tab', { name: /^Messages/ } )
		).toHaveText( 'Messages •' );
		await saveButton.click();
		await expect( savedNotice ).toBeVisible();

		const saved = await readSaved();
		expect( saved ).toContain( '<strong>water</strong>' );
		expect( saved ).toContain( '<p>And a hat.</p>' );
	} );

	test( 'resizes the editor across mode switches and saves the latest edits', async ( {
		page,
	} ) => {
		const id = `fair-events-booking-message-${ eventDateId }`;
		const code = page.locator( `#${ id }` );
		const iframe = page.locator( `#${ id }_ifr` );
		const visual = page.frameLocator( `#${ id }_ifr` ).locator( 'body' );
		const toVisual = page.locator( `#${ id }-tmce` );
		const toCode = page.locator( `#${ id }-html` );
		const booking = page.getByRole( 'region', {
			name: 'Booking confirmation message',
		} );
		const handle = booking.getByRole( 'separator', {
			name: 'Resize the message editor',
		} );
		const messagesTab = page.getByRole( 'tab', { name: /^Messages/ } );
		const height = async ( locator ) =>
			Math.round( ( await locator.boundingBox() ).height );
		const chosen = async () =>
			Number( await handle.getAttribute( 'aria-valuenow' ) );
		const drag = async ( dy ) => {
			// Leave room on screen for the pointer in both directions.
			await handle.evaluate( ( el ) =>
				el.scrollIntoView( { block: 'center' } )
			);
			const box = await handle.boundingBox();
			const x = box.x + box.width / 2;
			const y = box.y + box.height / 2;
			await page.mouse.move( x, y );
			await page.mouse.down();
			await page.mouse.move( x, y + dy, { steps: 8 } );
			await page.mouse.up();
		};

		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/booking-message`,
			method: 'PUT',
			data: {
				message:
					'<p>Doors open at <strong>9:30</strong>.</p>' +
					'<p>Bring water and a towel.</p>' +
					'<p><a href="https://example.com/venue">Venue details</a></p>' +
					'<p>Parking is limited.</p>',
			},
		} );

		await page.goto( messagesUrl( eventDateId ) );
		// WordPress reopens the last used view; start from Visual.
		await toVisual.click();
		await expect( visual.locator( 'strong' ) ).toHaveText( '9:30' );
		const visualDefault = await height( iframe );

		// An unsaved edit at the end.
		await visual.click();
		await page.evaluate( ( editorId ) => {
			// eslint-disable-next-line no-undef
			const editor = tinymce.get( editorId );
			editor.selection.select( editor.getBody(), true );
			editor.selection.collapse( false );
		}, id );
		await page.keyboard.press( 'Enter' );
		await page.keyboard.type( 'Unsaved note.' );
		await expect( messagesTab ).toHaveText( 'Messages •' );

		// Drag down to grow, then back up across the Visual iframe to an
		// intermediate height below the viewport bound.
		await drag( 220 );
		await expect
			.poll( () => height( iframe ) )
			.toBeGreaterThan( visualDefault + 200 );
		await drag( -80 );
		const dragged = await chosen();
		expect( dragged ).toBeGreaterThan( visualDefault + 120 );
		expect( dragged ).toBeLessThan( visualDefault + 160 );
		await expect.poll( () => height( iframe ) ).toBe( dragged );

		// Visual → Code keeps the chosen height and the whole draft.
		await toCode.click();
		await expect.poll( () => height( code ) ).toBe( dragged );
		const draft = await code.inputValue();
		expect( draft ).toContain( '<strong>9:30</strong>' );
		expect( draft ).toContain(
			'<a href="https://example.com/venue">Venue details</a>'
		);
		expect( draft ).toContain( 'Unsaved note.' );

		// Code → Visual keeps it too.
		await toVisual.click();
		await expect.poll( () => height( iframe ) ).toBe( dragged );
		await expect( visual.locator( 'strong' ) ).toHaveText( '9:30' );
		await expect(
			visual.getByRole( 'link', { name: 'Venue details' } )
		).toHaveAttribute( 'href', 'https://example.com/venue' );
		await expect( visual ).toContainText( 'Unsaved note.' );
		await expect( messagesTab ).toHaveText( 'Messages •' );

		// The keyboard shrinks it from the visible height.
		await handle.focus();
		await page.keyboard.press( 'ArrowUp' );
		await page.keyboard.press( 'ArrowUp' );
		await expect.poll( chosen ).toBe( dragged - 80 );
		await page.keyboard.press( 'ArrowDown' );
		const keyed = dragged - 40;
		await expect.poll( chosen ).toBe( keyed );
		await expect.poll( () => height( iframe ) ).toBe( keyed );

		// A final quicktag edit in Code, which fires no input event, then
		// save from there.
		await toCode.click();
		await expect.poll( () => height( code ) ).toBe( keyed );
		await code.evaluate( ( el ) => {
			const start = el.value.indexOf( 'towel' );
			el.setSelectionRange( start, start + 'towel'.length );
		} );
		await page.locator( `#qt_${ id }_em` ).click();
		await expect( code ).toHaveValue( /<em>towel<\/em>/ );
		await page.getByRole( 'button', { name: 'Save message' } ).click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText:
					'Message saved. It will be added to confirmation emails for new bookings.',
			} )
		).toBeVisible();
		expect( await height( code ) ).toBe( keyed );

		const saved = (
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ eventDateId }/booking-message`,
			} )
		).message;
		expect( saved ).toContain( '<em>towel</em>' );
		expect( saved ).toContain( '<strong>9:30</strong>' );
		expect( saved ).toContain(
			'<a href="https://example.com/venue">Venue details</a>'
		);
		expect( saved ).toContain( 'Unsaved note.' );

		// After reloading, the saved message opens at the default size.
		await page.reload();
		await toVisual.click();
		await expect( visual.locator( 'em' ) ).toHaveText( 'towel' );
		await expect( visual ).toContainText( 'Unsaved note.' );
		await expect( handle ).not.toHaveAttribute( 'aria-valuenow' );
		expect(
			Math.abs( ( await height( iframe ) ) - visualDefault )
		).toBeLessThan( 2 );
	} );
} );

test.describe( 'Manage Event post-event thank-you message', () => {
	const eventDateIds = [];

	const createEvent = async ( page, extra = {} ) => {
		const eventDate = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Thank-you card ${ Date.now() }`,
				start_date: '2036-04-01',
				start_time: '10:00:00',
				end_date: '2036-04-01',
				end_time: '12:00:00',
				...extra,
			},
		} );
		eventDateIds.push(
			eventDate.id,
			...( eventDate.generated_occurrences || [] ).map( ( o ) => o.id )
		);
		return eventDate;
	};

	const thankYouCard = ( page ) =>
		page.getByRole( 'region', { name: 'Post-event thank-you message' } );

	// Write HTML in an editor's Code view.
	const writeCode = async ( page, id, html ) => {
		await page.locator( `#${ id }-html` ).click();
		await page.locator( `#${ id }` ).fill( html );
		// The Code view fires no React event for programmatic fills.
		await page.locator( `#${ id }` ).dispatchEvent( 'input' );
	};

	test.beforeEach( async ( { page } ) => {
		await loginForApi( page );
	} );

	test.afterEach( async ( { page } ) => {
		while ( eventDateIds.length ) {
			const id = eventDateIds.pop();
			await page
				.evaluate(
					( path ) =>
						// eslint-disable-next-line no-undef
						wp.apiFetch( { path, method: 'DELETE' } ),
					`/fair-events/v1/event-dates/${ id }`
				)
				.catch( () => {} );
		}
	} );

	for ( const viewport of [
		{ name: 'desktop', width: 1280, height: 900 },
		{ name: 'mobile', width: 375, height: 812 },
	] ) {
		test( `saves, reloads, edits and clears the message on ${ viewport.name }`, async ( {
			page,
		} ) => {
			await page.setViewportSize( viewport );
			const { id: eventDateId } = await createEvent( page );
			const id = `fair-events-thank-you-message-${ eventDateId }`;
			const card = thankYouCard( page );
			const save = card.getByRole( 'button', {
				name: 'Save thank-you message',
			} );
			const readSaved = async () =>
				(
					await apiFetch( page, {
						path: `/fair-events/v1/event-dates/${ eventDateId }/thank-you-message`,
					} )
				).message;

			await page.goto( messagesUrl( eventDateId ) );
			await expect(
				page.getByRole( 'region', {
					name: 'Booking confirmation message',
				} )
			).toBeVisible();
			await expect( card ).toBeVisible();
			await expect( page.locator( `#${ id }_ifr` ) ).toBeVisible();
			expect( await readSaved() ).toBe( '' );

			await writeCode( page, id, '<p>Thanks for coming!</p>' );
			await expect(
				page.getByRole( 'tab', { name: /^Messages/ } )
			).toHaveText( 'Messages •' );
			await save.click();
			await expect(
				card.locator( '.components-notice__content', {
					hasText:
						'Thank-you message saved. It will be emailed to confirmed attendees after the event ends.',
				} )
			).toBeVisible();
			await expect(
				card.getByText(
					/Emailed to confirmed attendees after the event ends \(/
				)
			).toBeVisible();
			expect( await readSaved() ).toBe( '<p>Thanks for coming!</p>' );

			// Fits the viewport: nothing scrolls sideways.
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						window.innerWidth
				)
			).toBe( true );

			await page.reload();
			await page.locator( `#${ id }-html` ).click();
			await expect( page.locator( `#${ id }` ) ).toHaveValue(
				'<p>Thanks for coming!</p>'
			);

			await writeCode( page, id, '<p>Thanks again!</p>' );
			await save.click();
			await expect.poll( readSaved ).toBe( '<p>Thanks again!</p>' );

			await writeCode( page, id, '' );
			await save.click();
			await expect(
				card.locator( '.components-notice__content', {
					hasText:
						'Thank-you message removed. Nothing is sent after the event.',
				} )
			).toBeVisible();
			expect( await readSaved() ).toBe( '' );
		} );
	}

	test( 'keeps both drafts across a tab switch', async ( { page } ) => {
		const { id: eventDateId } = await createEvent( page );
		const bookingId = `fair-events-booking-message-${ eventDateId }`;
		const thankYouId = `fair-events-thank-you-message-${ eventDateId }`;

		await page.goto( messagesUrl( eventDateId ) );
		await expect( page.locator( `#${ thankYouId }_ifr` ) ).toBeVisible();
		await writeCode( page, bookingId, '<p>Booking draft</p>' );
		await writeCode( page, thankYouId, '<p>Thank-you draft</p>' );

		await page.getByRole( 'tab', { name: /^Statistics/ } ).click();
		await expect( page.locator( `#${ thankYouId }` ) ).toHaveCount( 0 );
		await page.getByRole( 'tab', { name: /^Messages/ } ).click();

		await expect(
			page.getByRole( 'tab', { name: /^Messages/ } )
		).toHaveText( 'Messages •' );
		await page.locator( `#${ bookingId }-html` ).click();
		await expect( page.locator( `#${ bookingId }` ) ).toHaveValue(
			'<p>Booking draft</p>'
		);
		await page.locator( `#${ thankYouId }-html` ).click();
		await expect( page.locator( `#${ thankYouId }` ) ).toHaveValue(
			'<p>Thank-you draft</p>'
		);
	} );

	test( 'a series date shows the series message read-only', async ( {
		page,
	} ) => {
		const series = await createEvent( page, {
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const occurrenceId = series.generated_occurrences[ 0 ].id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ series.id }/thank-you-message`,
			method: 'PUT',
			data: { message: '<p>Thanks, series!</p>' },
		} );

		await page.goto( messagesUrl( occurrenceId ) );
		const card = thankYouCard( page );
		await expect( card.getByText( 'Thanks, series!' ) ).toBeVisible();
		await expect(
			card.getByRole( 'button', { name: 'Save thank-you message' } )
		).toHaveCount( 0 );
		await expect(
			card.getByRole( 'link', {
				name: 'Edit the thank-you message on the series',
			} )
		).toHaveAttribute(
			'href',
			new RegExp( `event_date_id=${ series.id }&tab=messages$` )
		);
	} );
} );
