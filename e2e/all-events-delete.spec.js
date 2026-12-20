import { test, expect } from '@playwright/test';
import {
	createEventDate,
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

/**
 * E2E: deleting events, series and single dates from Fair Events > All
 * Events (#2794). The dialog names the target, a failed request stays in the
 * dialog for a retry, the list keeps its search and opened series, focus
 * lands on a sensible control, and a deleted date stays away after a reload
 * and after the same schedule is saved again.
 */
test.describe( 'Deleting from the All Events list (#2794)', () => {
	const stamp = Date.now();
	const fixtures = eventFixtures();
	let adminContext;
	let admin;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: admin } =
			await openAdminPage( browser ) );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const readDate = ( id ) =>
		apiFetch( admin, { path: `/fair-events/v1/event-dates/${ id }` } );

	const createSeries = async ( title ) => {
		const { id } = await createEventDate( admin, fixtures, {
			title,
			start_date: '2041-04-02',
			start_time: '19:00',
			end_time: '21:00',
			rrule: 'FREQ=WEEKLY;COUNT=4',
		} );
		const series = await readDate( id );
		for ( const occurrence of series.generated_occurrences ) {
			fixtures.eventDate( occurrence.id );
		}
		return series;
	};

	// The search is debounced, and its results close open menus and series.
	const searchList = async ( page, search ) => {
		const results = page.waitForResponse( ( response ) => {
			const url = decodeURIComponent( response.url() );
			return (
				url.includes( 'event-dates/all' ) && url.includes( 'search=' )
			);
		} );
		await page.getByRole( 'searchbox' ).fill( search );
		await results;
	};
	const openList = async ( page, search ) => {
		await openAdminApi( page );
		await searchList( page, search );
	};
	const rowNamed = ( page, name ) =>
		page.getByRole( 'row' ).filter( { hasText: name } );
	const openDialog = async ( page, row, action ) => {
		await row.getByRole( 'button', { name: 'Actions' } ).click();
		await page.getByRole( 'menuitem', { name: action } ).click();
		return page.getByRole( 'dialog' );
	};
	const notice = ( page, text ) =>
		page.locator( '.components-notice' ).filter( { hasText: text } );

	test( 'deletes a standalone event and keeps its page', async ( {
		page,
	} ) => {
		const title = `Delete event ${ stamp }`;
		const { post, eventDate } = await createLinkedEvent( admin, fixtures, {
			title,
			date: {
				start_date: '2041-05-04',
				start_time: '19:00',
				end_time: '21:00',
			},
		} );
		await openList( page, title );
		const row = rowNamed( page, title );
		const actions = row.getByRole( 'button', { name: 'Actions' } );
		const dialog = await openDialog( page, row, 'Delete event' );

		await expect( dialog ).toContainText( title );
		await expect( dialog ).toContainText( 'May 4, 2041' );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( dialog ).toBeHidden();
		await expect( actions ).toBeFocused();
		await readDate( eventDate.id );

		// The first request fails; the open dialog offers the retry.
		let failed = false;
		await page.route( /event-dates(\/|%2F)\d+/, ( route ) => {
			const request = route.request();
			const method =
				request.headers()[ 'x-http-method-override' ] ||
				request.method();
			if ( failed || method !== 'DELETE' ) {
				return route.fallback();
			}
			failed = true;
			return route.fulfill( {
				status: 500,
				json: {
					code: 'rest_event_date_delete_failed',
					message: 'Simulated failure',
				},
			} );
		} );
		await openDialog( page, row, 'Delete event' );
		const confirm = dialog.getByRole( 'button', { name: 'Delete event' } );
		await confirm.click();
		await expect( notice( page, 'Simulated failure' ) ).toBeVisible();
		await readDate( eventDate.id );
		await confirm.click();

		await expect( dialog ).toBeHidden();
		await expect( notice( page, 'deleted' ) ).toBeVisible();
		await expect( row ).toHaveCount( 0 );
		await expect( page.getByRole( 'searchbox' ) ).toHaveValue( title );

		const kept = await apiFetch( admin, {
			path: `/wp/v2/fair_event/${ post.id }?context=edit`,
		} );
		expect( kept.status ).toBe( 'publish' );
		await page.reload();
		await searchList( page, title );
		await expect( page.getByText( 'No results' ) ).toBeVisible();
	} );

	test( 'a date deleted from a series stays deleted', async ( { page } ) => {
		const title = `Delete occurrence ${ stamp }`;
		const series = await createSeries( title );
		await openList( page, title );
		const seriesRow = rowNamed( page, title );
		await seriesRow
			.getByRole( 'button', { name: 'Expand series dates' } )
			.click();
		const dates = rowNamed( page, 'Series date' );
		await expect( dates ).toHaveCount( 3 );

		const target = rowNamed( page, 'April 16, 2041' );
		const dialog = await openDialog( page, target, 'Delete occurrence' );
		await expect( dialog ).toContainText( title );
		await expect( dialog ).toContainText( 'April 16, 2041' );
		await dialog
			.getByRole( 'button', { name: 'Delete occurrence' } )
			.click();

		await expect( dialog ).toBeHidden();
		await expect( target ).toHaveCount( 0 );
		// The series stays open, and focus is on its toggle.
		await expect( dates ).toHaveCount( 2 );
		await expect(
			seriesRow.getByRole( 'button', { name: 'Collapse series dates' } )
		).toBeFocused();

		await apiFetch( admin, {
			path: `/fair-events/v1/event-dates/${ series.id }`,
			method: 'PUT',
			data: { rrule: 'FREQ=WEEKLY;COUNT=4', excluded_dates: [] },
		} );
		await page.reload();
		await searchList( page, title );
		await seriesRow
			.getByRole( 'button', { name: 'Expand series dates' } )
			.click();
		await expect( dates ).toHaveCount( 2 );
		await expect( target ).toHaveCount( 0 );
	} );

	test( 'deletes a whole series', async ( { page } ) => {
		const title = `Delete series ${ stamp }`;
		const series = await createSeries( title );
		await openList( page, title );
		const row = rowNamed( page, title );
		const dialog = await openDialog( page, row, 'Delete series' );
		await expect( dialog ).toContainText( '4 dates' );
		await dialog.getByRole( 'button', { name: 'Delete series' } ).click();

		await expect( dialog ).toBeHidden();
		await expect( row ).toHaveCount( 0 );
		for ( const { id } of [ series, ...series.generated_occurrences ] ) {
			await expect( readDate( id ) ).rejects.toThrow( 'failed' );
		}
	} );
} );
