/**
 * E2E: the Manage Event List tab loads existing signups regardless of
 * whether Fair Audience is active (#1672), numbers confirmed tickets, keeps
 * email addresses out of the table, and shows each configured extra as a
 * column (#1683). Each ticket is its own row with its own reference, type
 * and extras, with and without Fair Audience, and the export has one entry
 * per ticket with the purchase total given once (#1708). Deleting a
 * registration happens only on the List tab; the Audience tab offers no
 * Delete action (#1710). "Summary" opens a popup whose "Ticket and add-on
 * counts" copies the counts of every confirmed ticket, whatever the mailing
 * filter shows, and explains a refused clipboard (#1839); with Fair Audience
 * active, the popup also copies the Audience tab's lists (#2526). Registrations are listed alphabetically by their
 * stored name, through filtering and reloads (#2217).
 */

import { readFile } from 'node:fs/promises';
import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';

const WP_ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const WP_ADMIN_PASS = process.env.WP_ADMIN_PASS || 'password';
const FAIR_AUDIENCE_PLUGIN = 'fair-audience/fair-audience';

async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			// eslint-disable-next-line no-undef
			const data = await wp.apiFetch( opts );
			return { ok: true, data };
		} catch ( error ) {
			return {
				ok: false,
				error: {
					message: error?.message,
					code: error?.code,
					data: error?.data,
				},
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

// A separate visitor, so fair-audience's session cookie does not tie the
// purchase to an earlier buyer.
async function buyAsVisitor( data ) {
	const visitor = await request.newContext( { baseURL: BASE_URL } );
	const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
		data: { _honeypot: '', ...data },
	} );
	const body = await res.json();
	await visitor.dispose();
	expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
}

async function setPluginStatus( page, status ) {
	return apiFetch( page, {
		path: `/wp/v2/plugins/${ FAIR_AUDIENCE_PLUGIN }`,
		method: 'PUT',
		data: { status },
	} );
}

test.describe( 'Manage Event — List tab', () => {
	test.setTimeout( 60_000 );

	let adminContext;
	let adminPage;
	let eventPostId;
	let eventDateId;
	let originalAudienceStatus;
	const signup = {
		// Sorts before the group, so it stays the first numbered row (#2217).
		name: `List Tab Attendee ${ Date.now() }`,
		email: `manage-event-list-${ Date.now() }@example.test`,
		ticketType: 'List Tab Admission',
		selectedExtra: 'List Tab Dinner',
		otherExtra: 'List Tab Party',
	};
	const group = {
		name: `List Tab Group ${ Date.now() }`,
		email: `manage-event-list-group-${ Date.now() }@example.test`,
	};
	let groupReferences = [];

	test.beforeAll( async ( { browser } ) => {
		adminContext = await browser.newContext();
		adminPage = await adminContext.newPage();
		await login( adminPage );
		await adminPage.goto(
			'/wp-admin/admin.php?page=fair-events-all-events'
		);
		await adminPage.waitForFunction(
			() => window.wp && window.wp.apiFetch
		);

		const plugins = await apiFetch( adminPage, {
			path: '/wp/v2/plugins',
		} );
		const fairAudience = plugins.find(
			( plugin ) => plugin.plugin === FAIR_AUDIENCE_PLUGIN
		);
		expect( fairAudience ).toBeDefined();
		originalAudienceStatus = fairAudience.status;

		const eventPost = await apiFetch( adminPage, {
			path: '/wp/v2/fair_event',
			method: 'POST',
			data: {
				title: `Manage Event List e2e ${ Date.now() }`,
				status: 'publish',
			},
		} );
		eventPostId = eventPost.id;

		const eventDate = await apiFetch( adminPage, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Manage Event List e2e',
				link_type: 'post',
				start_date: '2036-02-01',
				start_time: '10:00:00',
				end_date: '2036-02-01',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }`,
			method: 'PUT',
			data: { event_id: eventPostId },
		} );

		const tickets = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: signup.ticketType,
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Always available',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				prices: [
					{
						ticket_type_index: 0,
						sale_period_index: 0,
						price: 0,
					},
				],
				settings: {},
				options: [
					{ name: signup.selectedExtra, price: 0 },
					{ name: signup.otherExtra, price: 0 },
				],
			},
		} );
		const ticketTypeId = tickets.ticket_types?.[ 0 ]?.id;
		expect( ticketTypeId ).toBeTruthy();
		const selectedExtraId = tickets.options?.find(
			( option ) => option.name === signup.selectedExtra
		)?.id;
		expect( selectedExtraId ).toBeTruthy();

		// Extras are recorded by Fair Audience, so sign up while it is active.
		await setPluginStatus( adminPage, 'active' );

		await apiFetch( adminPage, {
			path: '/fair-events/v1/get-tickets',
			method: 'POST',
			data: {
				event_date_id: eventDateId,
				name: signup.name,
				email: signup.email,
				ticket_type_id: ticketTypeId,
				quantity: 1,
				ticket_option_ids: [ selectedExtraId ],
			},
		} );

		const otherExtraId = tickets.options?.find(
			( option ) => option.name === signup.otherExtra
		)?.id;
		await buyAsVisitor( {
			event_date_id: eventDateId,
			name: group.name,
			email: group.email,
			ticket_type_id: ticketTypeId,
			quantity: 3,
			ticket_activities: [
				[ selectedExtraId ],
				[ otherExtraId, selectedExtraId ],
				[],
			],
		} );
		const listed = await apiFetch( adminPage, {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
		} );
		groupReferences = listed
			.find( ( row ) => row.email === group.email )
			.tickets.map( ( t ) => t.reference );
		expect( groupReferences ).toHaveLength( 3 );
	} );

	test.afterAll( async () => {
		if ( originalAudienceStatus ) {
			await setPluginStatus( adminPage, originalAudienceStatus ).catch(
				() => {}
			);
		}
		if ( eventDateId ) {
			const signups = await apiFetch( adminPage, {
				path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
			} ).catch( () => [] );
			for ( const row of signups ) {
				await apiFetch( adminPage, {
					path: `/fair-events/v1/get-tickets/${ row.id }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		}
		if ( eventPostId ) {
			await apiFetch( adminPage, {
				path: `/wp/v2/fair_event/${ eventPostId }`,
				method: 'DELETE',
				data: { force: true },
			} ).catch( () => {} );
		}
		if ( eventDateId ) {
			await apiFetch( adminPage, {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'DELETE',
			} ).catch( () => {} );
		}
		await adminContext?.close();
	} );

	for ( const audienceStatus of [ 'active', 'inactive' ] ) {
		test( `loads existing signups with fair-audience ${ audienceStatus }`, async () => {
			await setPluginStatus( adminPage, audienceStatus );
			await adminPage.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`
			);

			await expect(
				adminPage.getByRole( 'tab', { name: 'List' } )
			).toHaveAttribute( 'aria-selected', 'true' );

			const row = adminPage.getByRole( 'row', {
				name: new RegExp( signup.name ),
			} );
			await expect( row ).toContainText( signup.ticketType );
			await expect( row.getByRole( 'cell' ).first() ).toHaveText( '1' );
			await expect( adminPage.getByRole( 'table' ) ).not.toContainText(
				signup.email
			);
			await expect(
				adminPage.getByRole( 'columnheader', { name: 'Email' } )
			).toHaveCount( 0 );
			await expect(
				adminPage.getByRole( 'columnheader', { name: 'Amount' } )
			).toHaveCount( 0 );
			await expect(
				adminPage.getByRole( 'columnheader', {
					name: signup.selectedExtra,
				} )
			).toBeVisible();
			await expect(
				adminPage.getByRole( 'columnheader', {
					name: signup.otherExtra,
				} )
			).toBeVisible();

			// Extras come from each ticket, with or without Fair Audience.
			const indicators = row.getByRole( 'img' );
			await expect( indicators ).toHaveCount( 2 );
			await expect( indicators.nth( 0 ) ).toHaveAccessibleName(
				'Selected'
			);
			await expect( indicators.nth( 1 ) ).toHaveAccessibleName(
				'Not selected'
			);
			await expect( indicators.nth( 0 ) ).toHaveText( '✓' );
			await expect( indicators.nth( 1 ) ).toHaveText( '' );

			// A three-ticket purchase is three numbered rows, each with its
			// own reference and extras.
			const groupRows = adminPage.getByRole( 'row', {
				name: new RegExp( group.name ),
			} );
			await expect( groupRows ).toHaveCount( 3 );
			const expectedExtras = [
				[ 'Selected', 'Not selected' ],
				[ 'Selected', 'Selected' ],
				[ 'Not selected', 'Not selected' ],
			];
			// Numbering counts tickets: the group's rows are consecutive.
			const firstNumber = Number(
				await groupRows
					.nth( 0 )
					.getByRole( 'cell' )
					.first()
					.textContent()
			);
			for ( const [ index, reference ] of groupReferences.entries() ) {
				const groupRow = groupRows.nth( index );
				await expect( groupRow.getByRole( 'cell' ).first() ).toHaveText(
					String( firstNumber + index )
				);
				await expect(
					groupRow.getByRole( 'cell' ).nth( 2 )
				).toHaveText( reference );
				const groupIndicators = groupRow.getByRole( 'img' );
				for ( const [ i, name ] of expectedExtras[ index ].entries() ) {
					await expect(
						groupIndicators.nth( i )
					).toHaveAccessibleName( name );
				}
			}
			await expect(
				adminPage.getByRole( 'columnheader', { name: 'Qty' } )
			).toHaveCount( 0 );
			// Registration actions sit on the first ticket only.
			await expect(
				groupRows.nth( 0 ).getByRole( 'button', { name: 'Delete' } )
			).toBeVisible();
			await expect(
				groupRows.nth( 1 ).getByRole( 'button', { name: 'Delete' } )
			).toHaveCount( 0 );

			const audienceTab = adminPage.getByRole( 'tab', {
				name: 'Audience',
			} );
			if ( audienceStatus === 'active' ) {
				await expect( audienceTab ).toBeVisible();
			} else {
				await expect( audienceTab ).toHaveCount( 0 );
			}
		} );
	}

	test( 'exports one CSV row per ticket with the purchase total once', async () => {
		await setPluginStatus( adminPage, 'inactive' );
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`
		);
		await adminPage.getByRole( 'button', { name: 'Export' } ).click();
		const dialog = adminPage.getByRole( 'dialog', { name: 'Export' } );
		await dialog.getByRole( 'radio', { name: 'CSV' } ).check();
		const downloading = adminPage.waitForEvent( 'download' );
		await dialog.getByRole( 'button', { name: 'Download CSV' } ).click();
		const csv = (
			await readFile( await ( await downloading ).path(), 'utf8' )
		)
			.replace( /^\uFEFF/, '' )
			.split( '\r\n' );

		expect( csv[ 0 ] ).toBe(
			'Ticket holder email,Ticket holder,Purchased by,Purchaser email,Ticket,Ticket Type,Extras,Purchase total (once per registration),Purchase reference,Status,Transaction,Mailing opt-in at registration,Date'
		);
		const groupLines = csv.filter( ( line ) =>
			line.startsWith( `${ group.email },` )
		);
		expect( groupLines ).toHaveLength( 3 );
		groupReferences.forEach( ( reference, index ) =>
			expect( groupLines[ index ] ).toContain(
				`Ticket ${ index + 1 } (${ reference })`
			)
		);
		expect( groupLines[ 0 ] ).toContain( `,${ signup.selectedExtra },` );
		expect( groupLines[ 1 ] ).toContain(
			`"${ signup.selectedExtra }, ${ signup.otherExtra }"`
		);
		// Free purchase: 0 on the first ticket, blank on its siblings.
		const totals = groupLines.map(
			( line ) => line.split( ',' ).slice( -6 )[ 0 ]
		);
		expect( totals[ 0 ] ).not.toBe( '' );
		expect( totals.slice( 1 ) ).toEqual( [ '', '' ] );
		expect( csv.filter( Boolean ) ).toHaveLength( 1 + 1 + 3 );

		// The mailing filter narrows the export the same way as the table.
		// The footer button, not the header's close icon.
		await dialog.getByText( 'Close', { exact: true } ).click();
		await adminPage
			.getByRole( 'checkbox', {
				name: 'Registration mailing opt-ins only',
			} )
			.check();
		await expect(
			adminPage.getByText(
				'Nothing to export — no registrations match the current filter.'
			)
		).toBeVisible();
		await expect(
			adminPage.getByRole( 'button', { name: 'Export' } )
		).toBeDisabled();
	} );

	test( 'copies the ticket and add-on counts from the Summary popup without Fair Audience', async ( {
		browser,
	} ) => {
		await setPluginStatus( adminPage, 'inactive' );
		const context = await browser.newContext( {
			permissions: [ 'clipboard-read', 'clipboard-write' ],
		} );
		const page = await context.newPage();
		try {
			await login( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`
			);
			const list = page.locator( '.fair-events-signups' );
			const summary = list.getByRole( 'button', {
				name: 'Summary',
				exact: true,
			} );
			const dialog = page.getByRole( 'dialog', { name: 'Summary' } );
			const counts = dialog.getByRole( 'button', {
				name: 'Ticket and add-on counts',
			} );
			const readClipboard = () =>
				page.evaluate( () => window.navigator.clipboard.readText() );

			// The summary counts every confirmed ticket, even those the
			// mailing filter hides.
			await list
				.getByRole( 'checkbox', {
					name: 'Registration mailing opt-ins only',
				} )
				.check();
			await expect(
				list.getByText(
					'Nothing to export — no registrations match the current filter.'
				)
			).toBeVisible();

			// Opening the popup copies nothing.
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
			await summary.click();
			await expect( dialog ).toBeVisible();
			await expect( counts ).toBeEnabled();
			// Without Fair Audience, the counts are the only option.
			await expect(
				dialog.getByRole( 'group', { name: 'Participant lists' } )
			).toHaveCount( 0 );
			expect( await readClipboard() ).toBe( 'untouched' );

			await counts.click();
			await expect(
				dialog.getByText( 'Summary copied to clipboard.' )
			).toBeVisible();
			const copied = await readClipboard();
			expect( copied ).toBe(
				[
					'Total tickets: 4',
					'',
					'Ticket types:',
					`- ${ signup.ticketType }: 4`,
					'',
					'Add-ons:',
					`- ${ signup.selectedExtra }: 3`,
					`- ${ signup.otherExtra }: 1`,
				].join( '\n' )
			);
			expect( copied ).not.toContain( signup.name );
			expect( copied ).not.toContain( group.email );

			// A refused clipboard is explained, not reported as copied, and
			// the popup stays open to try again.
			await page.evaluate( () => {
				const clipboard = window.navigator.clipboard;
				clipboard.originalWriteText = clipboard.writeText;
				Object.defineProperty( clipboard, 'writeText', {
					configurable: true,
					value: () =>
						Promise.reject( new Error( 'NotAllowedError' ) ),
				} );
			} );
			await counts.click();
			await expect(
				dialog.getByText(
					'Could not copy the summary. Allow this site to use the clipboard and try again.'
				)
			).toBeVisible();
			await expect(
				dialog.getByText( 'Summary copied to clipboard.' )
			).toHaveCount( 0 );

			await page.evaluate( () => {
				const clipboard = window.navigator.clipboard;
				Object.defineProperty( clipboard, 'writeText', {
					configurable: true,
					value: clipboard.originalWriteText.bind( clipboard ),
				} );
			} );
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
			await counts.click();
			await expect(
				dialog.getByText( 'Summary copied to clipboard.' )
			).toBeVisible();
			expect( await readClipboard() ).toBe( copied );

			// Escape closes it and returns to Summary, copying nothing.
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
			await page.keyboard.press( 'Escape' );
			await expect( dialog ).toHaveCount( 0 );
			await expect( summary ).toBeFocused();
			expect( await readClipboard() ).toBe( 'untouched' );
		} finally {
			await context.close();
		}
	} );

	test( 'deletes a registration from the List tab, not the Audience tab', async () => {
		await setPluginStatus( adminPage, 'active' );
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);

		const audienceRow = adminPage
			.getByRole( 'row', { name: new RegExp( signup.name ) } )
			.first();
		await expect(
			audienceRow.getByRole( 'button', { name: 'Edit participant' } )
		).toBeVisible();
		await expect(
			audienceRow.getByRole( 'button', { name: 'Delete' } )
		).toHaveCount( 0 );

		await adminPage.getByRole( 'tab', { name: 'List' } ).click();
		const listRow = adminPage.getByRole( 'row', {
			name: new RegExp( signup.name ),
		} );
		await listRow.getByRole( 'button', { name: 'Delete' } ).click();
		// The open dialog hides the table from the accessibility tree, so wait
		// for the DELETE itself before asserting the row is gone.
		const deleted = adminPage.waitForResponse( ( response ) =>
			/get-tickets(\/|%2F)\d+/.test( response.url() )
		);
		await adminPage
			.getByRole( 'button', { name: 'Delete registration' } )
			.click();
		expect( ( await deleted ).ok() ).toBe( true );

		await expect( adminPage.getByRole( 'dialog' ) ).toHaveCount( 0 );
		await expect( listRow ).toHaveCount( 0 );
		const signups = await apiFetch( adminPage, {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
		} );
		expect(
			signups.filter( ( row ) => row.name === signup.name )
		).toHaveLength( 0 );
	} );
} );

test.describe( 'Manage Event — List tab alphabetical order (#2217)', () => {
	test.setTimeout( 60_000 );

	let adminContext;
	let adminPage;
	let eventPostId;
	let eventDateId;
	// Bought in this order, so the API's order is not alphabetical. The two
	// spellings of Ana López tie and keep their registration order.
	const purchases = [
		{ name: 'Zoë Álvarez', optIn: true },
		{ name: 'ana lópez', optIn: false },
		{ name: 'Émile Zola', optIn: true },
		{ name: 'Bob Brown', optIn: false },
		{ name: 'Ana López', optIn: true },
	];
	const alphabetical = [
		'ana lópez',
		'Ana López',
		'Bob Brown',
		'Émile Zola',
		'Zoë Álvarez',
	];

	const listedNames = () =>
		adminPage
			.locator( '.fair-events-signups tbody tr' )
			.evaluateAll( ( rows ) =>
				rows.map( ( row ) =>
					row
						.querySelectorAll( 'td' )[ 1 ]
						.firstChild.textContent.trim()
				)
			);

	test.beforeAll( async ( { browser } ) => {
		adminContext = await browser.newContext();
		adminPage = await adminContext.newPage();
		await login( adminPage );
		await adminPage.goto(
			'/wp-admin/admin.php?page=fair-events-all-events'
		);
		await adminPage.waitForFunction(
			() => window.wp && window.wp.apiFetch
		);

		const eventPost = await apiFetch( adminPage, {
			path: '/wp/v2/fair_event',
			method: 'POST',
			data: {
				title: `Manage Event List order e2e ${ Date.now() }`,
				status: 'publish',
			},
		} );
		eventPostId = eventPost.id;
		const eventDate = await apiFetch( adminPage, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Manage Event List order e2e',
				link_type: 'post',
				start_date: '2036-03-01',
				start_time: '10:00:00',
				end_date: '2036-03-01',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }`,
			method: 'PUT',
			data: { event_id: eventPostId },
		} );

		const tickets = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: 'Order Admission',
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Always available',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				prices: [
					{
						ticket_type_index: 0,
						sale_period_index: 0,
						price: 0,
					},
				],
				settings: {},
				options: [],
			},
		} );
		const ticketTypeId = tickets.ticket_types?.[ 0 ]?.id;
		expect( ticketTypeId ).toBeTruthy();

		const stamp = Date.now();
		for ( const [ index, purchase ] of purchases.entries() ) {
			await buyAsVisitor( {
				event_date_id: eventDateId,
				name: purchase.name,
				email: `manage-event-order-${ stamp }-${ index }@example.test`,
				ticket_type_id: ticketTypeId,
				quantity: 1,
				mailing_opt_in: purchase.optIn,
			} );
		}
	} );

	test.afterAll( async () => {
		if ( eventDateId ) {
			const signups = await apiFetch( adminPage, {
				path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
			} ).catch( () => [] );
			for ( const row of signups ) {
				await apiFetch( adminPage, {
					path: `/fair-events/v1/get-tickets/${ row.id }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		}
		if ( eventPostId ) {
			await apiFetch( adminPage, {
				path: `/wp/v2/fair_event/${ eventPostId }`,
				method: 'DELETE',
				data: { force: true },
			} ).catch( () => {} );
		}
		if ( eventDateId ) {
			await apiFetch( adminPage, {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'DELETE',
			} ).catch( () => {} );
		}
		await adminContext?.close();
	} );

	test( 'lists registrations by name before and after filtering and reloading', async () => {
		const listUrl = `/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`;
		await adminPage.goto( listUrl );
		await expect(
			adminPage.locator( '.fair-events-signups tbody tr' )
		).toHaveCount( purchases.length );

		// The stored names are shown exactly, in alphabetical order.
		expect( await listedNames() ).toEqual( alphabetical );

		await adminPage
			.getByRole( 'checkbox', {
				name: 'Registration mailing opt-ins only',
			} )
			.check();
		await expect(
			adminPage.locator( '.fair-events-signups tbody tr' )
		).toHaveCount( 3 );
		expect( await listedNames() ).toEqual( [
			'Ana López',
			'Émile Zola',
			'Zoë Álvarez',
		] );

		await adminPage.reload();
		await expect(
			adminPage.locator( '.fair-events-signups tbody tr' )
		).toHaveCount( purchases.length );
		expect( await listedNames() ).toEqual( alphabetical );
	} );
} );

test.describe( 'Manage Event — List Summary popup with Fair Audience (#2526)', () => {
	test.setTimeout( 120_000 );

	const stamp = Date.now();
	const LISTS = [
		{ label: 'Ticket type', copied: 'Copied list by ticket type' },
		{ label: 'Activity', copied: 'Copied list by activity' },
		{ label: 'Activity summary', copied: 'Copied activity summary' },
		{ label: 'Participant', copied: 'Copied list by participant' },
	];
	const people = {
		master: `Popup Master Only ${ stamp }`,
		ann: `Popup Occurrence Ann ${ stamp }`,
		bo: `Popup Occurrence Bo ${ stamp }`,
		plain: `Popup No Activities ${ stamp }`,
	};

	let context;
	let page;
	let originalAudienceStatus;
	const eventDateIds = [];
	const postIds = [];
	let seriesMasterId;
	let occurrenceId;
	let noActivitiesId;
	let emptyId;

	const ticketConfig = ( options ) => ( {
		ticket_types: [
			{
				name: 'Popup Admission',
				capacity: null,
				minimum_activities: 0,
				disable_at: null,
				recurrence_scope: 'single_instance',
				group_ids: [],
			},
		],
		sale_periods: [
			{
				name: 'Always available',
				sale_start: '2020-01-01 00:00:00',
				sale_end: '2099-01-01 00:00:00',
			},
		],
		prices: [ { ticket_type_index: 0, sale_period_index: 0, price: 0 } ],
		settings: {},
		options,
	} );

	// A post-linked date with ticket types and the given add-ons.
	async function createDate( title, data, options ) {
		const post = await apiFetch( page, {
			path: '/wp/v2/fair_event',
			method: 'POST',
			data: { title, status: 'publish' },
		} );
		postIds.push( post.id );
		const date = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title,
				link_type: 'post',
				start_time: '10:00:00',
				end_time: '12:00:00',
				...data,
			},
		} );
		eventDateIds.push(
			date.id,
			...( date.generated_occurrences || [] ).map( ( o ) => o.id )
		);
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ date.id }`,
			method: 'PUT',
			data: { event_id: post.id },
		} );
		const tickets = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ date.id }/tickets`,
			method: 'PUT',
			data: ticketConfig( options ),
		} );
		return { date, tickets };
	}

	async function register(
		eventDate,
		tickets,
		name,
		activityNames = [],
		quantity = 1
	) {
		await buyAsVisitor( {
			event_date_id: eventDate,
			name,
			email: `${ name.replace( /\W+/g, '-' ).toLowerCase() }@example.test`,
			ticket_type_id: tickets.ticket_types[ 0 ].id,
			quantity,
			// Each ticket chooses the same activities.
			ticket_activities: Array.from( { length: quantity }, () =>
				tickets.options
					.filter( ( option ) =>
						activityNames.includes( option.name )
					)
					.map( ( option ) => option.id )
			),
		} );
	}

	const manageUrl = ( id, tab ) =>
		`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }&tab=${ tab }`;

	const readClipboard = () =>
		page.evaluate( () => window.navigator.clipboard.readText() );

	// The Audience tab's "Copy lists" buttons, under its default filters.
	async function audienceToolbar( id ) {
		await page.goto( manageUrl( id, 'audience' ) );
		const toolbar = page
			.getByText( 'Copy lists:', { exact: true } )
			.locator( '..' );
		await expect( toolbar ).toBeVisible();
		// The participants have loaded once their counts show.
		await expect( page.getByText( 'Signed up:' ) ).toBeVisible();
		return toolbar;
	}

	async function openPopup( id ) {
		await page.goto( manageUrl( id, 'list' ) );
		await page.evaluate( () =>
			window.navigator.clipboard.writeText( 'untouched' )
		);
		await page
			.locator( '.fair-events-signups' )
			.getByRole( 'button', { name: 'Summary', exact: true } )
			.click();
		const dialog = page.getByRole( 'dialog', { name: 'Summary' } );
		const lists = dialog.getByRole( 'group', {
			name: 'Participant lists',
		} );
		await expect( lists ).toBeVisible();
		// Loaded once the counts of the List are copyable and the spinner
		// is gone.
		await expect( lists.locator( '.components-spinner' ) ).toHaveCount( 0 );
		expect( await readClipboard() ).toBe( 'untouched' );
		return { dialog, lists };
	}

	const listButton = ( scope, label ) =>
		scope.getByRole( 'button', { name: label, exact: true } );

	async function enabledLabels( scope ) {
		const enabled = [];
		for ( const { label } of LISTS ) {
			const button = listButton( scope, label );
			if (
				( await button.getAttribute( 'aria-disabled' ) ) !== 'true' &&
				( await button.isEnabled() )
			) {
				enabled.push( label );
			}
		}
		return enabled;
	}

	test.beforeAll( async ( { browser } ) => {
		context = await browser.newContext( {
			permissions: [ 'clipboard-read', 'clipboard-write' ],
		} );
		page = await context.newPage();
		await login( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-all-events' );
		await page.waitForFunction( () => window.wp && window.wp.apiFetch );

		const plugins = await apiFetch( page, { path: '/wp/v2/plugins' } );
		originalAudienceStatus = plugins.find(
			( plugin ) => plugin.plugin === FAIR_AUDIENCE_PLUGIN
		)?.status;
		await setPluginStatus( page, 'active' );

		const activities = [
			{ name: 'Popup Yoga', price: 0 },
			{ name: 'Popup Dance', price: 0 },
		];
		const series = await createDate(
			`List popup series ${ stamp }`,
			{
				start_date: '2036-03-02',
				end_date: '2036-03-02',
				rrule: 'FREQ=WEEKLY;COUNT=2',
			},
			activities
		);
		seriesMasterId = series.date.id;
		occurrenceId = series.date.generated_occurrences?.[ 0 ]?.id;
		expect( occurrenceId ).toBeTruthy();
		// The master's roster differs from its occurrence's. Two tickets
		// show a ticket count in the Participant list.
		await register(
			series.date.id,
			series.tickets,
			people.master,
			[ 'Popup Yoga' ],
			2
		);
		await register( occurrenceId, series.tickets, people.ann, [
			'Popup Yoga',
			'Popup Dance',
		] );
		await register( occurrenceId, series.tickets, people.bo );

		const plain = await createDate(
			`List popup no activities ${ stamp }`,
			{ start_date: '2036-03-05', end_date: '2036-03-05' },
			[]
		);
		noActivitiesId = plain.date.id;
		await register( noActivitiesId, plain.tickets, people.plain );

		const empty = await createDate(
			`List popup empty ${ stamp }`,
			{ start_date: '2036-03-06', end_date: '2036-03-06' },
			activities
		);
		emptyId = empty.date.id;
	} );

	test.afterAll( async () => {
		if ( originalAudienceStatus ) {
			await setPluginStatus( page, originalAudienceStatus ).catch(
				() => {}
			);
		}
		for ( const id of [ ...eventDateIds ].reverse() ) {
			const signups = await apiFetch( page, {
				path: `/fair-events/v1/get-tickets?event_date=${ id }`,
			} ).catch( () => [] );
			for ( const row of signups ) {
				await apiFetch( page, {
					path: `/fair-events/v1/get-tickets/${ row.id }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		}
		for ( const id of postIds ) {
			await apiFetch( page, {
				path: `/wp/v2/fair_event/${ id }`,
				method: 'DELETE',
				data: { force: true },
			} ).catch( () => {} );
		}
		for ( const id of [ ...eventDateIds ].reverse() ) {
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ id }`,
				method: 'DELETE',
			} ).catch( () => {} );
		}
		await context?.close();
	} );

	test( 'copies the Audience lists of a generated occurrence', async () => {
		const expected = {};
		const toolbar = await audienceToolbar( occurrenceId );
		const enabled = await enabledLabels( toolbar );
		expect( enabled ).toEqual(
			expect.arrayContaining( [ 'Ticket type', 'Participant' ] )
		);
		for ( const { label, copied } of LISTS ) {
			if ( ! enabled.includes( label ) ) {
				continue;
			}
			await listButton( toolbar, label ).click();
			await expect(
				page.getByText( copied, { exact: true } ).first()
			).toBeVisible();
			expected[ label ] = await readClipboard();
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
		}
		// The occurrence's own roster, not its master's.
		expect( expected[ 'Ticket type' ] ).toContain( people.ann );
		expect( expected[ 'Ticket type' ] ).not.toContain( people.master );

		const { dialog, lists } = await openPopup( occurrenceId );
		expect( await enabledLabels( lists ) ).toEqual( enabled );
		for ( const label of enabled ) {
			const { copied } = LISTS.find( ( list ) => list.label === label );
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
			await listButton( lists, label ).click();
			await expect(
				dialog.locator( '.components-notice__content' )
			).toHaveText( copied );
			expect( await readClipboard(), label ).toBe( expected[ label ] );
		}
		// The List's own counts stay available alongside.
		await expect(
			dialog.getByRole( 'button', { name: 'Ticket and add-on counts' } )
		).toBeEnabled();
	} );

	test( 'copies all four Audience lists of a date with activities', async () => {
		const expected = {};
		const toolbar = await audienceToolbar( seriesMasterId );
		expect( await enabledLabels( toolbar ) ).toEqual(
			LISTS.map( ( list ) => list.label )
		);
		for ( const { label, copied } of LISTS ) {
			await listButton( toolbar, label ).click();
			await expect(
				page.getByText( copied, { exact: true } ).first()
			).toBeVisible();
			expected[ label ] = await readClipboard();
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
		}
		expect( expected.Activity ).toContain( people.master );
		expect( expected.Participant ).toContain(
			`*${ people.master }* (2 tickets)\n`
		);

		const { dialog, lists } = await openPopup( seriesMasterId );
		for ( const { label, copied } of LISTS ) {
			await page.evaluate( () =>
				window.navigator.clipboard.writeText( 'untouched' )
			);
			await listButton( lists, label ).click();
			await expect(
				dialog.locator( '.components-notice__content' )
			).toHaveText( copied );
			expect( await readClipboard(), label ).toBe( expected[ label ] );
		}
	} );

	test( 'counts only the tickets an Audience search shows', async () => {
		const [ row ] = await apiFetch( page, {
			path: `/fair-events/v1/get-tickets?event_date=${ seriesMasterId }`,
		} );
		expect( row.tickets ).toHaveLength( 2 );

		const toolbar = await audienceToolbar( seriesMasterId );
		await page
			.getByRole( 'textbox', { name: 'Search' } )
			.fill( row.tickets[ 1 ].reference );
		await listButton( toolbar, 'Participant' ).click();
		await expect(
			page
				.getByText( 'Copied list by participant', { exact: true } )
				.first()
		).toBeVisible();
		const copied = await readClipboard();
		expect( copied ).toContain( `*${ people.master }*\n` );
		expect( copied ).not.toContain( 'tickets)' );
	} );

	test( 'follows the Audience availability rules', async () => {
		for ( const [ id, enabled ] of [
			[ noActivitiesId, [ 'Ticket type', 'Participant' ] ],
			[ emptyId, [] ],
		] ) {
			const toolbar = await audienceToolbar( id );
			expect( await enabledLabels( toolbar ) ).toEqual( enabled );

			const { dialog, lists } = await openPopup( id );
			expect( await enabledLabels( lists ) ).toEqual( enabled );
			await expect(
				dialog.getByRole( 'button', {
					name: 'Ticket and add-on counts',
				} )
			).toBeEnabled();
		}

		// A date without activities still copies its roster.
		const { dialog, lists } = await openPopup( noActivitiesId );
		await listButton( lists, 'Participant' ).click();
		await expect(
			dialog.locator( '.components-notice__content' )
		).toHaveText( 'Copied list by participant' );
		expect( await readClipboard() ).toContain( `*${ people.plain }*` );
	} );
} );
