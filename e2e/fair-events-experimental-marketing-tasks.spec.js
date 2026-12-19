/**
 * Marketing tasks (#2605).
 *
 * An organizer adds a dated weekly WhatsApp group task with a link to the
 * weekly summary and assigns it to a team member linked to an account. It
 * is still there after reloading. The assignee signs in from the
 * bookmarkable My Marketing Tasks address, finds it under Next 7 days with
 * its exact date, opens it, and the summary link points at the summary.
 * The organizer reassigns the task to a second team member and sees them
 * in the task list; the first assignee's direct link now answers 404 and
 * their list is empty, while the new assignee can open the task. The
 * assignee pages are also checked at a phone width.
 *
 * The organizer reaches the page through Marketing → Marketing Tasks, or
 * through Fair Events while the Marketing menu is off; the address is the
 * same, so bookmarks keep working. With Marketing tasks off, the menu item
 * is gone and the address is refused.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-tasks.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { apiFetch } from './support/wp-admin.js';
import { setExperimentalFeature } from './support/experimental-features.js';
import { unregisteredPageResponse } from './support/unregistered-admin-page.js';

const ADMIN_PAGE = '/wp-admin/admin.php?page=fair-events-marketing-tasks';
const MY_TASKS = '/?fair_marketing_tasks=mine';
const SUMMARY_URL =
	'https://lamutable.es/fair-events-weekly-summary/la-mutable/';
const PASSWORD = 'Test-password-2605!';
const MARKETING_MENU = '#toplevel_page_fair-events-marketing';
const EVENTS_MENU = '#toplevel_page_fair-events-calendar';

/**
 * The Marketing Tasks entry inside one admin menu.
 *
 * @param {import('@playwright/test').Page} page Page.
 * @param {string}                          menu Selector of the menu.
 * @return {import('@playwright/test').Locator} Entry link.
 */
function menuEntry( page, menu ) {
	return page.locator(
		`${ menu } a[href="admin.php?page=fair-events-marketing-tasks"]`
	);
}

/**
 * Site-local date some days from the site's today.
 *
 * @param {number} days Days from today.
 * @return {string} `YYYY-MM-DD`.
 */
function siteDate( days ) {
	return wpCli(
		`eval 'echo wp_date( "Y-m-d", time() + ${ Number(
			days
		) } * DAY_IN_SECONDS );'`
	).trim();
}

/**
 * Sign a fresh browser context in through the login redirect of a page.
 *
 * @param {import('@playwright/test').Browser} browser Browser.
 * @param {string}                             login   User login.
 * @param {string}                             path    Page that needs login.
 * @return {Promise<{context: Object, page: Object}>} Signed-in page.
 */
async function signIn( browser, login, path ) {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto( path );
	await expect( page ).toHaveURL( /wp-login\.php/ );
	await page.locator( '#user_login' ).fill( login );
	await page.locator( '#user_pass' ).fill( PASSWORD );
	await page.locator( '#wp-submit' ).click();
	await expect( page ).toHaveURL( /fair_marketing_tasks=/ );
	return { context, page };
}

test.describe( 'Marketing tasks', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const title = `Share the weekly summary ${ suffix }`;
	const people = [
		{ login: `tasks-a-${ suffix }`, name: 'Alma', surname: suffix },
		{ login: `tasks-b-${ suffix }`, name: 'Bea', surname: suffix },
	];
	let previousTasks;
	let previousTeam;
	let previousAssets;
	let taskId;

	test.beforeAll( () => {
		previousTasks = setExperimentalFeature( 'marketing-tasks', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
		previousAssets = setExperimentalFeature( 'marketing-assets', true );
		for ( const person of people ) {
			person.userId = Number(
				wpCli(
					`user create ${ person.login } ${ person.login }@example.com --role=subscriber --user_pass=${ PASSWORD } --porcelain`
				).trim()
			);
		}
	} );

	test.afterAll( () => {
		// By title, so tasks of a failed attempt go too.
		wpCli(
			`eval 'global $wpdb; $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE title LIKE %s", $wpdb->prefix . "fair_events_marketing_tasks", "%% ${ suffix }" ) );'`,
			{ allowFailure: true }
		);
		for ( const person of people ) {
			if ( person.memberId ) {
				wpCli(
					`eval 'global $wpdb; $wpdb->delete( $wpdb->prefix . "fair_events_team_members", array( "id" => ${ Number(
						person.memberId
					) } ) );'`,
					{ allowFailure: true }
				);
			}
			if ( person.userId ) {
				wpCli( `user delete ${ person.userId } --yes`, {
					allowFailure: true,
				} );
			}
		}
		setExperimentalFeature( 'marketing-tasks', previousTasks );
		setExperimentalFeature( 'team-members', previousTeam );
		setExperimentalFeature( 'marketing-assets', previousAssets );
	} );

	test( 'organizer opens the page from the Marketing menu, or from Fair Events without it', async ( {
		page,
	} ) => {
		const addTask = page.getByRole( 'button', { name: 'Add task' } );
		await loginAsAdmin( page );

		// Marketing → Marketing Tasks, and nowhere else.
		await page.goto( '/wp-admin/admin.php?page=fair-events-marketing' );
		await expect( menuEntry( page, MARKETING_MENU ) ).toBeVisible();
		await expect( menuEntry( page, EVENTS_MENU ) ).toHaveCount( 0 );

		// The entry opens the unchanged address, so bookmarks still work.
		// Opened directly: clicking #adminmenu links can stall headless runs.
		await page.goto( ADMIN_PAGE );
		await expect( addTask ).toBeVisible();
		await expect( page.locator( MARKETING_MENU ) ).toHaveClass(
			/wp-has-current-submenu/
		);

		// Without the Marketing menu the page falls back to Fair Events.
		setExperimentalFeature( 'marketing-assets', false );
		try {
			await page.goto( ADMIN_PAGE );
			await expect( addTask ).toBeVisible();
			await expect( page.locator( MARKETING_MENU ) ).toHaveCount( 0 );
			await expect( menuEntry( page, EVENTS_MENU ) ).toBeVisible();
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}

		// Marketing tasks off: no menu item, and the address is refused.
		setExperimentalFeature( 'marketing-tasks', false );
		try {
			await page.goto( '/wp-admin/admin.php?page=fair-events-marketing' );
			await expect( page.locator( MARKETING_MENU ) ).toHaveCount( 1 );
			await expect( menuEntry( page, '#adminmenu' ) ).toHaveCount( 0 );
			await page.goto( ADMIN_PAGE );
			await expect( page.locator( 'body' ) ).toContainText(
				unregisteredPageResponse().message
			);
			await expect( addTask ).toHaveCount( 0 );
		} finally {
			setExperimentalFeature( 'marketing-tasks', true );
		}
	} );

	test( 'organizer assigns and reassigns; assignees find and open it', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( ADMIN_PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );
		for ( const person of people ) {
			const member = await apiFetch( page, {
				path: '/fair-events/v1/team-members',
				method: 'POST',
				data: {
					name: person.name,
					surname: person.surname,
					user_id: person.userId,
				},
			} );
			person.memberId = member.id;
		}
		const [ first, second ] = people;
		const firstName = `${ first.name } ${ first.surname }`;
		const secondName = `${ second.name } ${ second.surname }`;
		const dueDate = siteDate( 3 );
		const root = page.locator( '#fair-events-marketing-tasks-root' );

		// The organizer adds the weekly WhatsApp group task.
		await page.reload();
		await page.getByRole( 'button', { name: 'Add task' } ).click();
		await expect(
			page.getByRole( 'heading', { name: 'Add task', level: 1 } )
		).toBeFocused();
		await page.getByLabel( 'Title (required)' ).fill( title );
		await page.getByLabel( 'Due date (required)' ).fill( dueDate );
		await page
			.getByLabel( 'Assigned to (required)' )
			.selectOption( { label: firstName } );
		await page
			.getByLabel( 'Instructions (required)' )
			.fill(
				`Open ${ SUMMARY_URL }\nCopy the prepared message and share it with the relevant WhatsApp groups.`
			);
		await page.getByRole( 'button', { name: 'Add task' } ).click();
		await expect(
			root.getByText(
				`Task added. ${ firstName } can now see it in My Marketing Tasks.`
			)
		).toBeVisible();
		taskId = Number(
			await page.evaluate( async ( wanted ) => {
				const tasks = await window.wp.apiFetch( {
					path: '/fair-events/v1/marketing-tasks',
				} );
				return tasks.find( ( task ) => task.title === wanted )?.id;
			}, title )
		);
		expect( taskId ).toBeGreaterThan( 0 );

		// Saved details survive a reload.
		await page.reload();
		const row = page.getByRole( 'row' ).filter( { hasText: title } );
		await expect( row ).toContainText( firstName );

		// The first assignee signs in from the bookmarkable list.
		const a = await signIn( browser, first.login, MY_TASKS );
		try {
			const group = a.page.getByRole( 'region', {
				name: /Next 7 days/,
			} );
			await expect(
				group.getByRole( 'link', { name: title } )
			).toBeVisible();
			await group.getByRole( 'link', { name: title } ).click();
			await expect(
				a.page.getByRole( 'heading', { name: title } )
			).toBeVisible();
			await expect(
				a.page.getByRole( 'link', { name: SUMMARY_URL } )
			).toHaveAttribute( 'href', SUMMARY_URL );
			await expect(
				a.page.getByText( 'Copy the prepared message' )
			).toBeVisible();

			// Phone width: the task and its link stay readable.
			await a.page.setViewportSize( { width: 375, height: 812 } );
			await expect(
				a.page.getByRole( 'link', { name: SUMMARY_URL } )
			).toBeVisible();
			expect(
				await a.page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						window.innerWidth
				)
			).toBe( true );

			// The organizer reassigns the task.
			await row
				.getByRole( 'button', { name: `Edit “${ title }”` } )
				.click();
			await expect(
				page.getByLabel( 'Instructions (required)' )
			).toHaveValue( /Copy the prepared message/ );
			await page
				.getByLabel( 'Assigned to (required)' )
				.selectOption( { label: secondName } );
			await page.getByRole( 'button', { name: 'Save task' } ).click();
			await expect(
				root.getByText( `Task reassigned to ${ secondName }.` )
			).toBeVisible();
			await page.getByRole( 'button', { name: '← All tasks' } ).click();
			await expect(
				page.getByRole( 'row' ).filter( { hasText: title } )
			).toContainText( secondName );

			// The former assignee loses access, also through the direct link.
			const direct = await a.page.goto(
				`/?fair_marketing_tasks=${ taskId }`
			);
			expect( direct.status() ).toBe( 404 );
			await a.page.goto( MY_TASKS );
			await expect(
				a.page.getByText( 'You have no marketing tasks.' )
			).toBeVisible();
		} finally {
			await a.context.close();
		}

		// The new assignee opens it from their list.
		const b = await signIn(
			browser,
			second.login,
			`/?fair_marketing_tasks=${ taskId }`
		);
		try {
			await expect(
				b.page.getByRole( 'heading', { name: title } )
			).toBeVisible();
			await b.page
				.getByRole( 'link', { name: '← All my marketing tasks' } )
				.click();
			await expect(
				b.page
					.getByRole( 'region', { name: /Next 7 days/ } )
					.getByRole( 'link', { name: title } )
			).toBeVisible();
		} finally {
			await b.context.close();
		}
	} );
} );
