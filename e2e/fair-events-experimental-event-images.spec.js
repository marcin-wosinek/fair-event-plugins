/**
 * Event photos in Manage Event (#2397, #2736).
 *
 * From Overview's Event photos card: uploads two images through the Media
 * Library, reorders and saves them, then sets, moves, resizes, cancels and
 * clears a focal circle in its dialog, checking the preview outline and
 * what survives a reload. From Schedule: two saved programme items share
 * one attachment, and a circle or a new order saved on one leaves the
 * other intact; an unsaved item gets photos once the schedule is saved.
 * Also checks that an old Images tab link opens Overview, and that both
 * photo surfaces are absent while the `event-images` bundle is off.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-event-images.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';
import { png } from './support/png.js';

const manageUrl = ( id, tab = '' ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }${
		tab ? `&tab=${ tab }` : ''
	}`;

async function apiFetch( page, options ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );
}

const photosCard = ( page ) =>
	page.locator( '.fair-events-section-card', {
		has: page.getByRole( 'heading', { name: 'Event photos' } ),
	} );

const scheduleCard = ( page, title ) =>
	page.locator( '.fair-events-schedule-entry', {
		has: page.getByRole( 'heading', { name: title, exact: true } ),
	} );

// A long activity title must not widen its card's Save photos button
// (#2736): every activity uses the same short label.
const LONG_TITLE =
	'Landscapes at golden hour along the northern coastline, with long exposures';

const photoItem = ( scope, heading ) =>
	scope.locator( '.fair-events-images-item', {
		has: scope.page().getByRole( 'heading', { name: heading } ),
	} );

const savedNotice = ( scope, text ) =>
	scope.locator( '.components-notice__content' ).getByText( text );

test.describe( 'Event photos', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const names = [
		`e2e-images-first-${ suffix }`,
		`e2e-images-second-${ suffix }`,
	];
	let previous;
	let eventDateId;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'event-images', true );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'event-images', previous );
		if ( eventDateId ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
					eventDateId
				) } );'`,
				{ allowFailure: true }
			);
		}
		for ( const name of names ) {
			wpCli(
				`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "title" => "${ name }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
				{ allowFailure: true }
			);
		}
	} );

	test( 'Overview: upload, order and a focal circle survive a reload', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Images event ${ suffix }`,
				start_date: '2035-06-01',
				end_date: '2035-06-01',
				start_time: '09:00',
				end_time: '18:00',
			},
		} );
		eventDateId = created.id;

		// An old Images tab link opens Overview, where the photos are now.
		await page.goto( manageUrl( eventDateId, 'images' ) );
		await expect(
			page.getByRole( 'tab', { name: 'Overview', selected: true } )
		).toBeVisible();
		await expect( page ).not.toHaveURL( /tab=images/ );
		await expect( page.getByRole( 'tab', { name: 'Images' } ) ).toHaveCount(
			0
		);
		const card = photosCard( page );
		await expect(
			card.getByText( 'No event photos yet.', { exact: false } )
		).toBeVisible();

		await card
			.getByRole( 'button', { name: 'Add images for the event' } )
			.click();
		const modal = page.locator( '.media-modal:visible' );
		await expect( modal ).toBeVisible();
		await modal.locator( 'input[type="file"]' ).setInputFiles( [
			{
				name: `${ names[ 0 ] }.png`,
				mimeType: 'image/png',
				buffer: png( 320, 160, [ 200, 60, 60 ] ),
			},
			{
				name: `${ names[ 1 ] }.png`,
				mimeType: 'image/png',
				buffer: png( 160, 160, [ 60, 60, 200 ] ),
			},
		] );
		// Both uploads finish and are selected.
		await expect(
			modal.locator( '.attachments .attachment.selected:not(.uploading)' )
		).toHaveCount( 2, { timeout: 30000 } );
		await modal.locator( '.media-button-select' ).click();

		await expect(
			card.getByRole( 'heading', { name: `1. ${ names[ 0 ] }` } )
		).toBeVisible();
		await card
			.getByRole( 'button', { name: `Move ${ names[ 1 ] } up` } )
			.click();
		await expect(
			card.getByRole( 'heading', { name: `1. ${ names[ 1 ] }` } )
		).toBeVisible();
		await expect(
			page.getByRole( 'tab', { name: 'Overview •' } )
		).toBeVisible();

		await card.getByRole( 'button', { name: 'Save photos' } ).click();
		await expect(
			savedNotice( card, 'Event photos saved.' )
		).toBeVisible();

		// Now saved, the 320 × 160 image can take a circle, set in its dialog.
		const wide = photoItem( card, `2. ${ names[ 0 ] }` );
		await expect( wide.getByText( '320 × 160 px' ) ).toBeVisible();
		await expect( wide.getByTestId( 'focal-outline' ) ).toHaveCount( 0 );
		await expect( wide.getByRole( 'spinbutton' ) ).toHaveCount( 0 );
		const editButton = wide.getByRole( 'button', {
			name: `Edit focal region of ${ names[ 0 ] }`,
		} );
		await editButton.click();
		let dialog = page.getByRole( 'dialog', {
			name: `Focal region — ${ names[ 0 ] }`,
		} );
		await dialog.getByRole( 'button', { name: 'Add circle' } ).click();
		await dialog
			.getByRole( 'spinbutton', {
				name: 'Circle centre, from the left (%)',
			} )
			.fill( '30' );
		await dialog.getByRole( 'button', { name: 'Apply' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect( editButton ).toBeFocused();
		await expect( wide.getByTestId( 'focal-outline' ) ).toHaveAttribute(
			'style',
			/left: 30%/
		);
		await card.getByRole( 'button', { name: 'Save photos' } ).click();
		await expect(
			savedNotice( card, 'Event photos saved.' )
		).toBeVisible();

		await page.reload();
		const reloaded = photoItem( photosCard( page ), `2. ${ names[ 0 ] }` );
		await expect(
			photosCard( page ).getByRole( 'heading', {
				name: `1. ${ names[ 1 ] }`,
			} )
		).toBeVisible();
		await expect(
			reloaded.getByText( 'Focal region set', { exact: false } )
		).toBeVisible();
		await expect( reloaded.getByTestId( 'focal-outline' ) ).toHaveAttribute(
			'style',
			/left: 30%/
		);

		// Move and resize, then cancel: the saved circle stays.
		await reloaded
			.getByRole( 'button', {
				name: `Edit focal region of ${ names[ 0 ] }`,
			} )
			.click();
		dialog = page.getByRole( 'dialog' );
		await expect(
			dialog.getByRole( 'spinbutton', {
				name: 'Circle radius, % of the shorter side',
			} )
		).toHaveValue( '25' );
		await dialog
			.getByRole( 'spinbutton', {
				name: 'Circle centre, from the left (%)',
			} )
			.fill( '60' );
		await dialog
			.getByRole( 'spinbutton', {
				name: 'Circle radius, % of the shorter side',
			} )
			.fill( '40' );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect( reloaded.getByTestId( 'focal-outline' ) ).toHaveAttribute(
			'style',
			/left: 30%/
		);
		await expect(
			photosCard( page ).getByText( 'No unsaved changes.' )
		).toBeVisible();

		// Clear it and save: no outline after a reload.
		await reloaded
			.getByRole( 'button', {
				name: `Edit focal region of ${ names[ 0 ] }`,
			} )
			.click();
		dialog = page.getByRole( 'dialog' );
		await dialog
			.getByRole( 'button', { name: 'Clear focal region' } )
			.click();
		await dialog.getByRole( 'button', { name: 'Apply' } ).click();
		await expect( reloaded.getByTestId( 'focal-outline' ) ).toHaveCount(
			0
		);
		await photosCard( page )
			.getByRole( 'button', { name: 'Save photos' } )
			.click();
		await expect(
			savedNotice( photosCard( page ), 'Event photos saved.' )
		).toBeVisible();
		await page.reload();
		await expect(
			photoItem( photosCard( page ), `2. ${ names[ 0 ] }` ).getByText(
				'No focal region.'
			)
		).toBeVisible();
		await expect(
			photosCard( page ).getByTestId( 'focal-outline' )
		).toHaveCount( 0 );

		// Unlink one and save.
		await photosCard( page )
			.getByRole( 'button', {
				name: `Unlink ${ names[ 1 ] } (it stays in the Media Library)`,
			} )
			.click();
		await photosCard( page )
			.getByRole( 'button', { name: 'Save photos' } )
			.click();
		await expect(
			savedNotice( photosCard( page ), 'Event photos saved.' )
		).toBeVisible();
		await page.reload();
		await expect(
			photosCard( page ).getByRole( 'heading', {
				name: `1. ${ names[ 0 ] }`,
			} )
		).toBeVisible();
		await expect(
			photosCard( page ).locator( '.fair-events-images-item' )
		).toHaveCount( 1 );
	} );

	test( 'Schedule: each item keeps its own order and circle for a shared photo', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( manageUrl( eventDateId ) );
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/schedule`,
			method: 'PUT',
			data: {
				schedule_enabled: true,
				items: [
					{
						key: 'a',
						ticket_option_id: null,
						title: 'Portraits',
						start_datetime: '2035-06-01 10:00:00',
						end_datetime: '2035-06-01 11:00:00',
					},
					{
						key: 'b',
						ticket_option_id: null,
						title: LONG_TITLE,
						start_datetime: '2035-06-01 12:00:00',
						end_datetime: '2035-06-01 13:00:00',
					},
				],
			},
		} );
		const images = await apiFetch( page, {
			path: `/fair-events-experimental/v1/event-dates/${ eventDateId }/images`,
		} );
		const [ shared, other ] = await page.evaluate(
			( titles ) =>
				Promise.all(
					titles.map( ( title ) =>
						window.wp
							.apiFetch( {
								path: `/wp/v2/media?search=${ title }&_fields=id`,
							} )
							.then( ( found ) => found[ 0 ].id )
					)
				),
			names
		);
		for ( const item of images.scheduleItems ) {
			await apiFetch( page, {
				path: `/fair-events-experimental/v1/event-dates/${ eventDateId }/images/schedule-items/${ item.scheduleItemId }`,
				method: 'PUT',
				data: {
					revision: item.revision,
					images: [
						{ attachmentId: shared, focalRegion: null },
						{ attachmentId: other, focalRegion: null },
					],
				},
			} );
		}

		await page.goto( manageUrl( eventDateId, 'schedule' ) );
		const portraits = scheduleCard( page, 'Portraits' );
		const landscapes = scheduleCard( page, LONG_TITLE );
		await expect(
			portraits.getByRole( 'heading', { name: `1. ${ names[ 0 ] }` } )
		).toBeVisible();

		// A circle on the shared photo in Portraits only.
		await photoItem( portraits, `1. ${ names[ 0 ] }` )
			.getByRole( 'button', {
				name: `Edit focal region of ${ names[ 0 ] }`,
			} )
			.click();
		const dialog = page.getByRole( 'dialog' );
		await dialog.getByRole( 'button', { name: 'Add circle' } ).click();
		await dialog
			.getByRole( 'spinbutton', {
				name: 'Circle centre, from the left (%)',
			} )
			.fill( '35' );
		await dialog.getByRole( 'button', { name: 'Apply' } ).click();
		await expect(
			page.getByRole( 'tab', { name: 'Schedule •' } )
		).toBeVisible();

		// A new order in Landscapes, pending while Portraits saves.
		await landscapes
			.getByRole( 'button', { name: `Move ${ names[ 1 ] } up` } )
			.click();
		// Both activities show the identical label, whatever the title length.
		for ( const scope of [ portraits, landscapes ] ) {
			await expect(
				scope.getByRole( 'button', {
					name: 'Save photos',
					exact: true,
				} )
			).toHaveText( 'Save photos' );
		}
		await portraits
			.getByRole( 'button', { name: 'Save photos', exact: true } )
			.click();
		await expect(
			savedNotice( portraits, 'Photos for Portraits saved.' )
		).toBeVisible();
		await expect(
			landscapes.getByRole( 'heading', { name: `1. ${ names[ 1 ] }` } )
		).toBeVisible();
		await landscapes
			.getByRole( 'button', { name: 'Save photos', exact: true } )
			.click();
		await expect(
			savedNotice( landscapes, `Photos for ${ LONG_TITLE } saved.` )
		).toBeVisible();

		await page.reload();
		const portraitsShared = photoItem(
			scheduleCard( page, 'Portraits' ),
			`1. ${ names[ 0 ] }`
		);
		await expect(
			portraitsShared.getByTestId( 'focal-outline' )
		).toHaveAttribute( 'style', /left: 35%/ );
		const landscapesShared = photoItem(
			scheduleCard( page, LONG_TITLE ),
			`2. ${ names[ 0 ] }`
		);
		await expect( landscapesShared ).toBeVisible();
		await expect(
			landscapesShared.getByTestId( 'focal-outline' )
		).toHaveCount( 0 );
		// No duplicate associations were created.
		const after = await apiFetch( page, {
			path: `/fair-events-experimental/v1/event-dates/${ eventDateId }/images`,
		} );
		expect(
			after.scheduleItems.map( ( item ) => item.images.length )
		).toEqual( [ 2, 2 ] );
	} );

	test( 'Schedule: an unsaved item gets photos once the schedule is saved', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( manageUrl( eventDateId, 'schedule' ) );
		await expect( scheduleCard( page, 'Portraits' ) ).toBeVisible();

		await page.getByRole( 'button', { name: 'Add schedule item' } ).click();
		const entries = page.locator( '.fair-events-schedule-entry' );
		const added = entries.last();
		await expect(
			added.getByText( 'Save the schedule to add photos to this item.' )
		).toBeVisible();
		await added.getByRole( 'textbox', { name: 'Title' } ).fill( 'Night' );
		await page.getByRole( 'button', { name: 'Save schedule' } ).click();
		await expect(
			page
				.locator( '.components-notice__content' )
				.getByText( 'Schedule saved.' )
		).toBeVisible();

		const night = scheduleCard( page, 'Night' );
		await expect(
			night.getByRole( 'button', { name: 'Add images for Night' } )
		).toBeVisible();
		await expect(
			night.getByText( 'No photos for this item yet.' )
		).toBeVisible();
	} );

	test( 'both photo surfaces are absent while the bundle is off', async ( {
		page,
	} ) => {
		setExperimentalFeature( 'event-images', false );
		try {
			await loginAsAdmin( page );
			await page.goto( manageUrl( eventDateId ) );
			await expect(
				page.getByRole( 'tab', { name: 'Overview' } )
			).toBeVisible();
			await expect(
				page.getByRole( 'heading', { name: 'Details' } )
			).toBeVisible();
			await expect(
				page.getByRole( 'heading', { name: 'Event photos' } )
			).toHaveCount( 0 );
			await expect(
				page.getByRole( 'tab', { name: 'Images' } )
			).toHaveCount( 0 );

			await page.goto( manageUrl( eventDateId, 'schedule' ) );
			await expect( scheduleCard( page, 'Portraits' ) ).toBeVisible();
			await expect(
				page.getByRole( 'heading', { name: 'Photos' } )
			).toHaveCount( 0 );
		} finally {
			setExperimentalFeature( 'event-images', true );
		}
	} );
} );
