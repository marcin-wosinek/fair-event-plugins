/**
 * E2E: linking finance entries, split allocations and transactions to an
 * event with the searchable selector (#2821). Saved values are read back
 * through the REST API, because the dialogs show only the linked URL.
 */
import { test, expect } from './support/plugin-state.js';
import { apiFetch } from './support/wp-admin.js';
import { wpCliAsync } from './support/wp-cli.js';
import {
	createEventDate,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

const ENTRIES = '/fair-finance/v1/financial-entries';

test.describe( 'Event link selection', () => {
	test.setTimeout( 90_000 );

	let context;
	let page;
	let single;
	let occurrences;
	let transactionId;
	const fixtures = eventFixtures();
	const entryIds = [];
	const stamp = Date.now().toString( 36 );
	const title = `E2E link event ${ stamp }`;
	const seriesTitle = `E2E link series ${ stamp }`;
	const urlOf = ( name ) => `https://example.org/${ name }-${ stamp }/`;

	const createEntry = async ( description, data = {} ) => {
		const { id } = await apiFetch( page, {
			path: ENTRIES,
			method: 'POST',
			data: {
				amount: 100,
				entry_type: 'cost',
				entry_date: '2032-04-01',
				description,
				...data,
			},
		} );
		entryIds.push( id );
		return id;
	};
	const readEntry = async ( id ) =>
		( await apiFetch( page, { path: `${ ENTRIES }?entry_id=${ id }` } ) )
			.entries[ 0 ];
	const linkOf = ( entry ) => [ entry.event_url, entry.event_date_id ];

	const openEntry = async ( id, description ) => {
		await page.goto(
			`/wp-admin/admin.php?page=fair-finance-entries&entry_id=${ id }`
		);
		await page
			.getByRole( 'row', { name: new RegExp( description ) } )
			.getByRole( 'button', { name: 'Edit', exact: true } )
			.click();
		return page.getByRole( 'dialog', { name: 'Edit Financial Entry' } );
	};
	const saveEntry = async ( dialog ) => {
		await dialog.getByRole( 'button', { name: 'Update Entry' } ).click();
		await expect( dialog ).toHaveCount( 0 );
	};

	test.beforeAll( async ( { browser } ) => {
		( { context, page } = await openAdminPage( browser ) );
		single = await createEventDate( page, fixtures, {
			title,
			start_date: '2041-05-04',
			start_time: '19:00',
			end_time: '21:00',
			link_type: 'external',
			external_url: urlOf( 'event' ),
		} );
		const { id } = await createEventDate( page, fixtures, {
			title: seriesTitle,
			start_date: '2041-04-02',
			start_time: '19:00',
			end_time: '21:00',
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const series = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ id }`,
		} );
		occurrences = series.generated_occurrences;
		occurrences.forEach( ( o ) => fixtures.eventDate( o.id ) );

		const out = await wpCliAsync( [
			'eval',
			`global $wpdb; $wpdb->insert( $wpdb->prefix . 'fair_payment_transactions', array( 'mollie_payment_id' => 'tr_e2elink${ stamp }', 'amount' => 10, 'currency' => 'EUR', 'status' => 'paid', 'testmode' => 1, 'description' => 'E2E link' ) ); echo 'TX:' . $wpdb->insert_id;`,
		] );
		transactionId = Number( out.match( /TX:(\d+)/ )[ 1 ] );
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'open an admin page',
				() =>
					page.goto(
						'/wp-admin/admin.php?page=fair-finance-entries'
					),
			],
			...entryIds.map( ( id ) => [
				`delete entry ${ id }`,
				async () => {
					if ( ( await readEntry( id ) )?.children?.length ) {
						await apiFetch( page, {
							path: `${ ENTRIES }/${ id }/split`,
							method: 'DELETE',
						} );
					}
					await apiFetch( page, {
						path: `${ ENTRIES }/${ id }`,
						method: 'DELETE',
					} );
				},
			] ),
			[
				'delete the transaction',
				() =>
					transactionId &&
					wpCliAsync( [
						'eval',
						`global $wpdb; $wpdb->delete( $wpdb->prefix . 'fair_payment_transactions', array( 'id' => ${ transactionId } ) );`,
					] ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => context?.close() ],
		] )
	);

	test( 'links an entry to a local event', async () => {
		const name = `E2E unlinked ${ stamp }`;
		const id = await createEntry( name );
		const dialog = await openEntry( id, name );
		await dialog.getByRole( 'combobox', { name: 'Event' } ).fill( title );
		await expect(
			dialog.getByRole( 'option', { name: title } )
		).toBeVisible();
		await page.keyboard.press( 'ArrowDown' );
		await page.keyboard.press( 'Enter' );
		await expect(
			dialog.getByRole( 'link', { name: urlOf( 'event' ) } )
		).toBeVisible();
		await saveEntry( dialog );
		expect( linkOf( await readEntry( id ) ) ).toEqual( [
			urlOf( 'event' ),
			single.id,
		] );
	} );

	test( 'replaces and clears a manual URL', async () => {
		const name = `E2E manual ${ stamp }`;
		const id = await createEntry( name, { event_url: urlOf( 'old' ) } );

		let dialog = await openEntry( id, name );
		await dialog.getByRole( 'button', { name: 'Clear' } ).click();
		await dialog.getByLabel( 'Or enter a URL' ).fill( urlOf( 'new' ) );
		await dialog.getByRole( 'button', { name: 'Use this URL' } ).click();
		await saveEntry( dialog );
		expect( linkOf( await readEntry( id ) ) ).toEqual( [
			urlOf( 'new' ),
			null,
		] );

		dialog = await openEntry( id, name );
		await dialog.getByRole( 'button', { name: 'Clear' } ).click();
		await saveEntry( dialog );
		expect( linkOf( await readEntry( id ) ) ).toEqual( [ null, null ] );
	} );

	test( 'keeps each split allocation’s link when another is removed', async () => {
		const name = `E2E split links ${ stamp }`;
		const id = await createEntry( name );
		await page.goto(
			`/wp-admin/admin.php?page=fair-finance-entries&entry_id=${ id }`
		);
		await page
			.getByRole( 'row', { name: new RegExp( name ) } )
			.getByRole( 'button', { name: 'Actions' } )
			.click();
		await page.getByRole( 'menuitem', { name: 'Split' } ).click();
		const dialog = page.getByRole( 'dialog', { name: 'Split Entry' } );
		await dialog.getByRole( 'button', { name: '+ Add Row' } ).click();

		const links = dialog.getByRole( 'group', { name: 'Link' } );
		await expect( links ).toHaveCount( 3 );
		await links
			.nth( 1 )
			.getByRole( 'combobox', { name: 'Event' } )
			.fill( title );
		await links.nth( 1 ).getByRole( 'option', { name: title } ).click();
		// Typed but not applied: it must stay with the last row.
		await links
			.nth( 2 )
			.getByLabel( 'Or enter a URL' )
			.fill( urlOf( 'third' ) );

		await dialog.getByRole( 'button', { name: 'Remove' } ).first().click();
		await expect( links ).toHaveCount( 2 );
		await expect(
			links.nth( 0 ).getByRole( 'link', { name: urlOf( 'event' ) } )
		).toBeVisible();
		await links
			.nth( 1 )
			.getByRole( 'button', { name: 'Use this URL' } )
			.click();

		await dialog.getByLabel( 'Amount' ).nth( 0 ).fill( '70' );
		await dialog.getByLabel( 'Amount' ).nth( 1 ).fill( '30' );
		await dialog.getByRole( 'button', { name: 'Split Entry' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		expect( ( await readEntry( id ) ).children.map( linkOf ) ).toEqual( [
			[ urlOf( 'event' ), single.id ],
			[ urlOf( 'third' ), null ],
		] );
	} );

	test( 'links a transaction to one occurrence of a series', async () => {
		await page.goto(
			`/wp-admin/admin.php?page=fair-payments-connector-transaction&transaction_id=${ transactionId }`
		);
		const row = page.getByRole( 'row', { name: /^Event\b/ } );
		await row.getByRole( 'button', { name: 'Add' } ).click();
		await row
			.getByRole( 'combobox', { name: 'Event' } )
			.fill( seriesTitle );
		// Each date goes by the series title; the last one is chosen.
		const chosen = occurrences.at( -1 );
		await expect( row.getByRole( 'option' ) ).toHaveCount(
			occurrences.length
		);
		await row
			.getByRole( 'option', { name: seriesTitle } )
			.filter( { hasText: 'April 16, 2041' } )
			.click();
		const link = row.getByRole( 'link', { name: /April 16, 2041/ } );
		await expect( link ).toBeVisible();

		await page.reload();
		await expect( link ).toHaveAttribute(
			'href',
			new RegExp( `event_date_id=${ chosen.id }$` )
		);
		const saved = await apiFetch( page, {
			path: `/fair-payments-connector/v1/transactions/${ transactionId }`,
		} );
		expect( saved.event_date_id ).toBe( chosen.id );
	} );

	test( 'hides the link and keeps the saved one without Fair Events', async ( {
		pluginState,
	} ) => {
		const name = `E2E no events ${ stamp }`;
		const id = await createEntry( name, {
			event_url: urlOf( 'event' ),
			event_date_id: single.id,
		} );
		pluginState.deactivate( 'fair-events-experimental' );
		pluginState.deactivate( 'fair-events' );

		const dialog = await openEntry( id, name );
		await expect( dialog.getByLabel( 'Amount' ) ).toHaveValue( '100' );
		await expect(
			dialog.getByRole( 'group', { name: 'Link' } )
		).toHaveCount( 0 );
		await dialog.getByLabel( 'Amount' ).fill( '80' );
		await saveEntry( dialog );
		const saved = await readEntry( id );
		expect( Number( saved.amount ) ).toBe( 80 );
		expect( linkOf( saved ) ).toEqual( [ urlOf( 'event' ), single.id ] );
	} );
} );
