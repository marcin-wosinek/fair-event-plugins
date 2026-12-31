/**
 * E2E: deleting participant profiles from the All Participants list and
 * from a participant's own page goes through the same popup (#1775). It
 * names who is deleted, cancelling changes nothing, a profile whose deletion
 * failed stays selected for a retry, and the participant page returns to
 * the list once its profile is gone. Profiles left behind by a failed run
 * are removed by address.
 *
 * Records another plugin can't clean up yet stay listed under Data cleanup
 * until it returns and the cleanup is retried (#2943).
 */

import { test, expect } from './support/plugin-state.js';
import { eventFixtures, runTeardown } from './support/event-fixtures.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

// apiFetch sends DELETE as POST with an X-HTTP-Method-Override header.
const deletedParticipantId = ( request ) => {
	const match = decodeURIComponent( request.url() ).match(
		/\/fair-audience\/v1\/participants\/(\d+)(?:[?&]|$)/
	);
	const isDelete =
		request.method() === 'DELETE' ||
		request.headers()[ 'x-http-method-override' ] === 'DELETE';
	return match && isDelete ? Number( match[ 1 ] ) : null;
};

test.describe( 'Fair Audience — delete participant profiles', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const stamp = Date.now();
	const surname = `Deletion${ stamp }`;
	// Two people share a name: the popup tells them apart by email.
	const people = [
		{ name: 'Twin', email: `twin-a-${ stamp }@example.test` },
		{ name: 'Twin', email: `twin-b-${ stamp }@example.test` },
		{ name: 'Solo', email: `solo-${ stamp }@example.test` },
		{ name: 'Detail', email: `detail-${ stamp }@example.test` },
	];
	const waitingEmail = `waiting-${ stamp }@example.test`;
	const ids = [];
	const phoneEmail = `phone-${ stamp }@example.test`;
	const fixtures = eventFixtures();
	for ( const { email } of [
		...people,
		{ email: phoneEmail },
		{ email: waitingEmail },
	] ) {
		fixtures.participantEmail( email );
	}

	const exists = async ( id ) =>
		adminPage.evaluate( async ( participantId ) => {
			try {
				// eslint-disable-next-line no-undef
				await wp.apiFetch( {
					path: `/fair-audience/v1/participants/${ participantId }`,
				} );
				return true;
			} catch ( error ) {
				return false;
			}
		}, id );

	test.beforeAll( async ( { browser } ) => {
		adminContext = await browser.newContext();
		adminPage = await adminContext.newPage();
		await openAdminApi(
			adminPage,
			'/wp-admin/admin.php?page=fair-audience'
		);

		for ( const person of people ) {
			const participant = await apiFetch( adminPage, {
				path: '/fair-audience/v1/participants',
				method: 'POST',
				data: { ...person, surname },
			} );
			ids.push( participant.id );
		}
	} );

	// Through WP-CLI: the last test leaves the page after a script redirect.
	test.afterAll( () =>
		runTeardown( [
			[ 'remove participants', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const rows = () =>
		adminPage.locator( '.dataviews-view-table tbody tr', {
			hasText: surname,
		} );

	const openList = async () => {
		await adminPage.goto( '/wp-admin/admin.php?page=fair-audience' );
		await adminPage.getByRole( 'searchbox' ).fill( surname );
		await expect( rows().first() ).toBeVisible();
	};

	const openBulkDelete = async (
		names,
		title = 'Delete participant profiles'
	) => {
		for ( const name of names ) {
			const matching = rows().filter( {
				hasText: `${ name } ${ surname }`,
			} );
			const count = await matching.count();
			for ( let i = 0; i < count; i++ ) {
				await matching
					.nth( i )
					// The row's accessible selection checkbox.
					.getByRole( 'checkbox' )
					.check( { force: true } );
			}
		}
		// The bulk action, beside "N items selected".
		await adminPage
			.getByRole( 'button', { name: 'Delete', exact: true } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', { name: title } );
		await expect( dialog ).toBeVisible();
		return dialog;
	};

	test( 'lists who is selected, and cancelling deletes no one', async () => {
		await openList();
		await expect( rows() ).toHaveCount( 4 );

		const dialog = await openBulkDelete( [ 'Twin', 'Solo' ] );
		await expect( dialog ).toContainText(
			'Permanently delete the profiles of 3 participants?'
		);
		const list = dialog.getByRole( 'list', {
			name: 'Participants to delete',
		} );
		await expect( list.getByRole( 'listitem' ) ).toHaveCount( 3 );
		await expect( list ).toContainText(
			`Twin ${ surname } (${ people[ 0 ].email })`
		);
		await expect( list ).toContainText(
			`Twin ${ surname } (${ people[ 1 ].email })`
		);
		// A name that is unique in the selection stands alone.
		await expect( list ).not.toContainText( people[ 2 ].email );
		await expect( dialog ).toContainText(
			'Deleting a profile does not cancel tickets, delete event registrations or refund payments.'
		);

		let requested = false;
		const watch = ( request ) => {
			requested = requested || deletedParticipantId( request ) !== null;
		};
		adminPage.on( 'request', watch );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( dialog ).toBeHidden();
		adminPage.off( 'request', watch );

		expect( requested ).toBe( false );
		await openList();
		await expect( rows() ).toHaveCount( 4 );
	} );

	test( 'keeps the profile whose deletion failed, and deletes it on retry', async () => {
		await openList();
		const dialog = await openBulkDelete( [ 'Twin', 'Solo' ] );

		const soloId = ids[ 2 ];
		const fail = async ( route ) => {
			if ( deletedParticipantId( route.request() ) !== soloId ) {
				return route.fallback();
			}
			return route.fulfill( {
				status: 500,
				contentType: 'application/json',
				body: JSON.stringify( {
					code: 'deletion_failed',
					message: 'Failed to delete participant.',
					data: { status: 500 },
				} ),
			} );
		};
		await adminPage.route( '**/*', fail );
		await dialog
			.getByRole( 'button', { name: 'Delete 3 participants' } )
			.click();

		await expect( dialog ).toContainText(
			'2 participant profiles were deleted.'
		);
		await expect( dialog ).toContainText(
			'1 participant profile could not be deleted and was kept. Try again:'
		);
		const failed = dialog.getByRole( 'list', {
			name: 'Profiles that could not be deleted',
		} );
		await expect( failed ).toContainText( `Solo ${ surname }` );
		await expect( failed ).toContainText( 'Failed to delete participant.' );
		await adminPage.unroute( '**/*', fail );

		// The list behind the popup already lost the two deleted profiles.
		await expect( rows() ).toHaveCount( 2 );
		expect( await exists( ids[ 0 ] ) ).toBe( false );
		expect( await exists( ids[ 1 ] ) ).toBe( false );
		expect( await exists( soloId ) ).toBe( true );

		await dialog
			.getByRole( 'button', { name: 'Delete 1 participant' } )
			.click();
		await expect( dialog ).toBeHidden();
		await expect(
			adminPage.getByText( '1 participant profile deleted.' ).first()
		).toBeVisible();
		await expect( rows() ).toHaveCount( 1 );
		expect( await exists( soloId ) ).toBe( false );
	} );

	test( 'shows the popup and its actions on a phone', async () => {
		const participant = await apiFetch( adminPage, {
			path: '/fair-audience/v1/participants',
			method: 'POST',
			data: {
				name: 'Phone',
				// Long enough to wrap: the popup must not overflow.
				surname: `${ surname } Wolfeschlegelsteinhausenbergerdorff`,
				email: phoneEmail,
			},
		} );
		ids.push( participant.id );

		const viewport = adminPage.viewportSize();
		await adminPage.setViewportSize( { width: 375, height: 812 } );
		try {
			await adminPage.goto(
				`/wp-admin/admin.php?page=fair-audience-participant-detail&participant_id=${ participant.id }`
			);
			await adminPage
				.getByRole( 'button', { name: 'Delete participant' } )
				.click();
			const dialog = adminPage.getByRole( 'dialog' );
			await expect( dialog ).toBeVisible();
			const confirm = dialog.getByRole( 'button', {
				name: 'Delete participant',
			} );
			await confirm.scrollIntoViewIfNeeded();
			await expect( confirm ).toBeInViewport();
			await expect(
				dialog.getByRole( 'button', { name: 'Cancel' } )
			).toBeInViewport();
			// Nothing sticks out sideways: the popup is as wide as the screen.
			expect(
				await dialog.evaluate( ( node ) =>
					[ node, ...node.querySelectorAll( '*' ) ].every(
						( element ) =>
							element.getBoundingClientRect().right <=
							window.innerWidth + 1
					)
				)
			).toBe( true );
			await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
			await expect( dialog ).toBeHidden();
		} finally {
			await adminPage.setViewportSize( viewport );
		}
	} );

	test( 'lists what an inactive plugin still has to do, and finishes it on its return', async ( {
		pluginState,
	} ) => {
		const { id } = await apiFetch( adminPage, {
			path: '/fair-audience/v1/participants',
			method: 'POST',
			data: { name: 'Waiting', surname, email: waitingEmail },
		} );
		await apiFetch( adminPage, {
			path: '/fair-e2e/v1/data-deletion/form-responses',
			method: 'POST',
			data: {
				participant_id: id,
				form_id: 'cleanup-view',
				answers: [ { value: 'Synthetic' } ],
			},
		} );
		pluginState.deactivate( 'fair-form' );

		await openList();
		const dialog = await openBulkDelete(
			[ 'Waiting' ],
			`Delete participant — Waiting ${ surname }`
		);
		const erase = dialog.getByRole( 'checkbox', {
			name: 'Erase linked form responses',
		} );
		await expect( erase ).not.toBeChecked();
		await expect( dialog ).toContainText(
			'you can only delete them one by one in Fair Form'
		);
		await erase.focus();
		await adminPage.keyboard.press( 'Space' );
		await expect( erase ).toBeChecked();
		await dialog
			.getByRole( 'button', { name: 'Delete participant' } )
			.click();
		await expect( dialog ).toBeHidden();
		expect( await exists( id ) ).toBe( false );
		await expect(
			adminPage
				.getByText( /of deleted profiles?|of a deleted profile/ )
				.first()
		).toBeVisible();

		// The whole view works from the keyboard.
		const opener = adminPage.getByRole( 'button', {
			name: 'Data cleanup',
		} );
		await opener.focus();
		await adminPage.keyboard.press( 'Enter' );
		const cleanup = adminPage.getByRole( 'dialog', {
			name: 'Data cleanup',
		} );
		const entry = cleanup.getByRole( 'group', {
			name: `Profile #${ id }`,
		} );
		await expect( entry ).toContainText(
			'Erase the linked form responses'
		);
		await expect( entry ).toContainText( 'Activate Fair Form' );
		await expect( entry ).not.toContainText( waitingEmail );

		const retry = cleanup.getByRole( 'button', { name: 'Try again now' } );
		await retry.focus();
		await adminPage.keyboard.press( 'Enter' );
		await expect( cleanup ).toContainText( 'still pending' );
		await expect( entry ).toBeVisible();

		pluginState.activate( 'fair-form' );
		await retry.focus();
		await adminPage.keyboard.press( 'Enter' );
		await expect( entry ).toBeHidden();
		await adminPage.keyboard.press( 'Escape' );
		await expect( cleanup ).toBeHidden();
		await expect( opener ).toBeFocused();
	} );

	// Last: the page it leaves behind was reached by a script redirect, which
	// stalls rendering in headless runs.
	test( 'asks the same way on the participant page, and returns to the list', async () => {
		const detailId = ids[ 3 ];
		const fullName = `Detail ${ surname }`;
		let nativeDialogs = 0;
		const countDialog = ( nativeDialog ) => {
			nativeDialogs++;
			nativeDialog.dismiss();
		};
		adminPage.on( 'dialog', countDialog );

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-audience-participant-detail&participant_id=${ detailId }`
		);
		await adminPage
			.getByRole( 'button', { name: 'Delete participant' } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', {
			name: `Delete participant — ${ fullName }`,
		} );
		await expect( dialog ).toBeVisible();
		expect( nativeDialogs ).toBe( 0 );
		await expect( dialog ).toContainText(
			`Permanently delete the participant profile of ${ fullName }?`
		);

		// Focus starts inside the popup, and Escape keeps the profile.
		expect(
			await dialog.evaluate( ( node ) =>
				node.contains( document.activeElement )
			)
		).toBe( true );
		await adminPage.keyboard.press( 'Escape' );
		await expect( dialog ).toBeHidden();
		expect( await exists( detailId ) ).toBe( true );

		await adminPage
			.getByRole( 'button', { name: 'Delete participant' } )
			.click();
		await dialog
			.getByRole( 'button', { name: 'Delete participant' } )
			.click();

		await adminPage.waitForURL( /page=fair-audience(?:&|$)/ );
		await expect(
			adminPage.getByRole( 'heading', { name: 'All Participants' } )
		).toBeVisible();
		adminPage.off( 'dialog', countDialog );
		expect( await exists( detailId ) ).toBe( false );
	} );
} );
