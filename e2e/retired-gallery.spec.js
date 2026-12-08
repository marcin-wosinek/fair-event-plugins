/**
 * The event gallery is retired (#1675).
 *
 * Covers the upgrade cleanup on an installation that still has gallery data
 * (including a repeated run), the 410 answer for old gallery links, the
 * retired REST routes and the removed Photos tab. The `photos` bundle that
 * inherited the stored gallery choice is itself retired (#1689), so the
 * upgrade ends with neither; see retired-photo-upload.spec.js.
 *
 * Run: `npm run test:e2e:local -- e2e/retired-gallery.spec.js`.
 */

import { test, expect } from './support/fixtures.js';
import { wpCli, runScript, loginAsAdmin } from './support/wp-cli.js';

const RETIRED_ROUTES = [
	'/fair-events/v1/event-dates/1/gallery',
	'/fair-events/v1/event-dates/1/gallery/download',
	'/fair-events/v1/photos/1/likes',
	'/fair-audience/v1/gallery-access/validate',
	'/fair-audience/v1/event-dates/1/gallery-invitations',
	'/fair-audience/v1/event-dates/1/gallery-invitations/stats',
];

async function routeIsRegistered( request, path ) {
	const response = await request.get( `/wp-json${ path }` );
	if ( response.status() !== 404 ) {
		return true;
	}
	const body = await response.json().catch( () => null );
	return body?.code !== 'rest_no_route';
}

/**
 * Whether a dotted version is at least the given one. fair-audience keeps no
 * single DB version target, so the gallery step (1.44.0) counts as recorded
 * once the stored version reaches it, whatever later upgrades add.
 */
function versionAtLeast( version, minimum ) {
	const a = String( version ).split( '.' ).map( Number );
	const b = minimum.split( '.' ).map( Number );
	for ( let i = 0; i < Math.max( a.length, b.length ); i++ ) {
		if ( ( a[ i ] || 0 ) !== ( b[ i ] || 0 ) ) {
			return ( a[ i ] || 0 ) > ( b[ i ] || 0 );
		}
	}
	return true;
}

/** Any wp-cli call boots WordPress, which runs the pending upgrades. */
function readGalleryState( attachmentId ) {
	return runScript(
		'retired-gallery-state.php',
		'E2E_STATE',
		String( attachmentId )
	);
}

test.describe( 'Retired event gallery', () => {
	test( 'upgrade removes gallery data, keeps media, and can repeat', () => {
		const seed = runScript( 'seed-retired-gallery.php', 'E2E_SEED' );

		try {
			const state = readGalleryState( seed.attachmentId );

			expect( state.tables ).toEqual( {
				fair_events_event_photos: false,
				fair_events_photo_likes: false,
				fair_audience_gallery_access_keys: false,
			} );
			expect( state.attachmentExists ).toBe( true );
			// The later photo step (1.46.0) removes the authors table and the
			// `photos` choice that inherited the gallery flag.
			expect( state.photoTableExists ).toBe( false );
			expect( state.eventsDbVersion ).toBe( state.eventsDbTarget );
			expect( versionAtLeast( state.audienceDbVersion, '1.46.0' ) ).toBe(
				true
			);
			expect( state.eventsFeatures ).toEqual( [] );
			expect( state.audienceFeatures ).toEqual( [] );

			// Rewind the versions: the cleanup runs again over clean data.
			wpCli( 'option update fair_events_db_version 3.35.0' );
			wpCli( 'option update fair_audience_db_version 1.43.0' );

			const repeated = readGalleryState( seed.attachmentId );
			expect( repeated.eventsDbVersion ).toBe( repeated.eventsDbTarget );
			expect(
				versionAtLeast( repeated.audienceDbVersion, '1.44.0' )
			).toBe( true );
			expect( repeated.attachmentExists ).toBe( true );
			expect( repeated.photoTableExists ).toBe( false );
			expect( repeated.audienceFeatures ).toEqual( [] );
		} finally {
			runScript(
				'cleanup-retired-gallery.php',
				'E2E_CLEANUP',
				`${ seed.attachmentId } ${ seed.participantId }`
			);
		}
	} );

	for ( const path of [
		'/?gallery_key=e2eretiredtoken00000000000000000',
		'/?event_gallery_id=1',
		'/event-gallery/1/',
	] ) {
		test( `old gallery link ${ path } answers 410`, async ( {
			request,
		} ) => {
			const response = await request.get( path, { maxRedirects: 0 } );
			expect( response.status() ).toBe( 410 );
			expect( await response.text() ).toContain(
				'This event photo gallery is no longer available.'
			);
		} );
	}

	test( 'gallery REST routes are gone', async ( { request } ) => {
		for ( const path of RETIRED_ROUTES ) {
			expect(
				await routeIsRegistered( request, path ),
				`${ path } should be unregistered`
			).toBe( false );
		}
	} );

	test( 'manage-event page has no Photos tab', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'free' );
		await loginAsAdmin( page );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }`
		);

		await expect(
			page.getByRole( 'tab', { name: 'Event Details' } )
		).toBeVisible();
		await expect( page.getByRole( 'tab', { name: 'Photos' } ) ).toHaveCount(
			0
		);
	} );
} );
