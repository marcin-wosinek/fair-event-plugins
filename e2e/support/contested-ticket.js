/**
 * Shared setup for the Event Signup specs where another buyer takes the last
 * place while a visitor is checking out: an event date with a one-place
 * "Front row" ticket and an unlimited "Standing" one, its signup page and
 * the other buyer's purchase.
 */

import { openAdminApi } from './wp-admin.js';
import {
	closeContexts,
	createEventDate,
	createSignupPage,
	eventFixtures,
	runTeardown,
	saveFreeTickets,
} from './event-fixtures.js';

/**
 * Whether a response answers a get-tickets purchase (plain or pretty
 * permalinks).
 *
 * @param {import('@playwright/test').Response} response Response.
 * @return {boolean} Whether it is a purchase.
 */
export const isPurchase = ( response ) =>
	response.request().method() === 'POST' &&
	/get-tickets(\?|$)/.test( decodeURIComponent( response.url() ) );

/**
 * Create the event date, its free "Front row" (one place) and "Standing"
 * tickets, and a signup page, all recorded for cleanup.
 *
 * @param {import('@playwright/test').Page} page     Admin page.
 * @param {Object}                          fixtures Tracker from `eventFixtures()`.
 * @param {Object}                          options
 * @param {string}                          options.title Event date and page title.
 * @param {string}                          options.date  Y-m-d day of the event.
 * @return {Promise<{eventDate: Object, frontRowId: number, signupPage: Object}>} Created records.
 */
export async function createContestedEvent( page, fixtures, { title, date } ) {
	const eventDate = await createEventDate( page, fixtures, {
		title,
		start_date: date,
		start_time: '10:00:00',
		end_date: date,
		end_time: '12:00:00',
	} );
	const tickets = await saveFreeTickets( page, eventDate.id, {
		types: [ { name: 'Front row', capacity: 1 }, { name: 'Standing' } ],
		salePeriodName: 'Always',
	} );
	const frontRowId = tickets.ticket_types.find(
		( type ) => type.name === 'Front row'
	).id;
	const signupPage = await createSignupPage(
		page,
		fixtures,
		`${ title } page`,
		eventDate.id
	);
	return { eventDate, frontRowId, signupPage };
}

/**
 * Buy the front row's only place as another, anonymous buyer.
 *
 * @param {import('@playwright/test').BrowserContext} context     The other buyer's context.
 * @param {Object}                                    options
 * @param {number}                                    options.eventDateId Event date.
 * @param {number}                                    options.frontRowId  Front row ticket type.
 * @param {string}                                    options.email       The other buyer's email.
 * @return {Promise<import('@playwright/test').APIResponse>} The purchase response.
 */
export function takeFrontRow( context, { eventDateId, frontRowId, email } ) {
	return context.request.post( '/wp-json/fair-events/v1/get-tickets', {
		data: {
			event_date_id: eventDateId,
			ticket_type_id: frontRowId,
			name: 'Faster Buyer',
			email,
			quantity: 1,
			_honeypot: '',
		},
	} );
}

/**
 * One contested checkout: its fixtures, the browser contexts it opens, and
 * their teardown. Buyers' addresses end in `-<stamp>@example.test`, so
 * their participants are removed with the fixtures.
 *
 * @param {string} baseURL Site URL for the visitors' contexts.
 * @return {Object} `stamp`, `open`, `newContext` and `teardown`.
 */
export function contestedCheckout( baseURL ) {
	const stamp = Date.now();
	const fixtures = eventFixtures();
	fixtures.participantEmail( `%-${ stamp }@example.test` );
	const contexts = [];

	const newContext = async ( browser ) => {
		const context = await browser.newContext( { baseURL } );
		contexts.push( context );
		return context;
	};

	return {
		stamp,
		newContext,
		/**
		 * Log the admin page in, create the event and open its signup
		 * page for the visitor.
		 *
		 * @param {import('@playwright/test').Page}    page    Page to log in as admin.
		 * @param {import('@playwright/test').Browser} browser Browser.
		 * @param {Object}                             options As for `createContestedEvent`.
		 * @return {Promise<Object>} `eventDate`, `frontRowId` and the `visitor` page.
		 */
		async open( page, browser, options ) {
			await openAdminApi( page );
			const { eventDate, frontRowId, signupPage } =
				await createContestedEvent( page, fixtures, options );
			const visitor = await ( await newContext( browser ) ).newPage();
			await visitor.goto( `/?page_id=${ signupPage.id }` );
			return { eventDate, frontRowId, visitor };
		},
		teardown: () =>
			runTeardown( [
				[ 'close contexts', () => closeContexts( contexts ) ],
				[ 'remove fixtures', () => fixtures.remove() ],
			] ),
	};
}
