/**
 * A client uploads complete image revisions into Production (#2691).
 *
 * An event date has revision 1 of a story, uploaded with two frames and
 * published. While the frames of revision 2 are still arriving, the
 * Marketing tab shows only revision 1: there is nothing to review or move
 * to Ready to publish. A repeated request after a missing frame completes
 * the revision, and the Production card, on a phone too, shows its format,
 * its three frames in order, and revision 1 with its approval.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-revision-upload.spec.js`.
 */

import { createHash, randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const section = ( page, name ) =>
	page.getByRole( 'region', { name, exact: true } );

async function apiFetch( page, options ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate(
		( opts ) =>
			window.wp
				.apiFetch( opts )
				.catch( ( error ) => ( { failed: error.code } ) ),
		options
	);
}

test.describe( 'Marketing revision uploads', () => {
	const suffix = `${ Date.now() }`;
	const stem = `e2e-revision-${ suffix }`;
	const label = 'Uploaded story';
	let previous;
	let eventDateId;

	const frame = ( revision, number ) => {
		const bytes = png( 27, 48, [ 60 * number, 40 * revision, 120 ] );
		return {
			filename: `${ stem }-r${ revision }-frame-${ number }.png`,
			bytes,
			sha256: createHash( 'sha256' ).update( bytes ).digest( 'hex' ),
		};
	};
	const send = ( page, path, { filename, bytes } ) =>
		page.evaluate(
			async ( { target, name, data } ) => {
				const form = new FormData();
				form.append(
					'file',
					new File(
						[
							Uint8Array.from( atob( data ), ( c ) =>
								c.charCodeAt( 0 )
							),
						],
						name,
						{ type: 'image/png' }
					)
				);
				return window.wp.apiFetch( {
					path: target,
					method: 'POST',
					body: form,
				} );
			},
			{ target: path, name: filename, data: bytes.toString( 'base64' ) }
		);

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'marketing-assets', previous );
		if ( eventDateId ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
					eventDateId
				) } );'`,
				{ allowFailure: true }
			);
		}
		wpCli(
			`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "posts_per_page" => -1, "s" => "${ stem }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
			{ allowFailure: true }
		);
	} );

	test( 'a revision shows in Production only once all its frames arrived', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		eventDateId = (
			await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title: `Revision upload ${ suffix }`,
					start_date: '2035-10-02',
					end_date: '2035-10-02',
				},
			} )
		).id;
		const uploads = `/fair-events-experimental/v2/event-dates/${ eventDateId }/revision-uploads`;
		const tab = `/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=marketing-assets`;
		const identity = {
			format: 'instagram-story',
			deliverable: { uuid: randomUUID(), label },
			alternative: { uuid: randomUUID(), label: 'Bold' },
		};
		const start = ( number, frames ) =>
			apiFetch( page, {
				path: uploads,
				method: 'POST',
				data: {
					...identity,
					revision_number: number,
					frames: frames.map( ( { filename, bytes, sha256 } ) => ( {
						png: { filename, sha256, bytes: bytes.length },
					} ) ),
				},
			} );
		const complete = ( id ) =>
			apiFetch( page, {
				path: `${ uploads }/${ id }/complete`,
				method: 'POST',
			} );

		// Revision 1, published.
		const one = [ frame( 1, 1 ), frame( 1, 2 ) ];
		const first = await start( 1, one );
		for ( const [ index, item ] of one.entries() ) {
			await send(
				page,
				`${ uploads }/${ first.id }/files/${ index + 1 }/png`,
				item
			);
		}
		const saved = await complete( first.id );
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables/${ saved.deliverable.id }/publication`,
			method: 'PUT',
			data: { revision_id: saved.revision.id, text: 'Join us' },
		} );

		// Revision 2, with frame 3 missing.
		const two = [ frame( 2, 1 ), frame( 2, 2 ), frame( 2, 3 ) ];
		const second = await start( 2, two );
		for ( const index of [ 1, 0 ] ) {
			await send(
				page,
				`${ uploads }/${ second.id }/files/${ index + 1 }/png`,
				two[ index ]
			);
		}
		expect( await complete( second.id ) ).toEqual( {
			failed: 'marketing_revision_upload_incomplete',
		} );

		await page.goto( tab );
		const ready = section( page, 'Ready to publish' ).getByRole( 'region', {
			name: label,
		} );
		await expect( ready.getByText( 'Join us' ).first() ).toBeVisible();
		await expect(
			page.getByText( '0 in Production · 1 ready to publish' )
		).toBeVisible();
		await expect(
			section( page, 'Production' ).getByRole( 'region', { name: label } )
		).toHaveCount( 0 );
		await expect(
			ready.getByRole( 'button', {
				name: 'Update from a newer revision',
			} )
		).toHaveCount( 0 );

		// The client repeats its request and sends what is missing.
		const again = await start( 2, two );
		expect( again.id ).toBe( second.id );
		expect( again.frames.map( ( { png: file } ) => file.status ) ).toEqual(
			[ 'uploaded', 'uploaded', 'pending' ]
		);
		await send( page, `${ uploads }/${ second.id }/files/3/png`, two[ 2 ] );
		const done = await complete( second.id );
		expect( ( await complete( second.id ) ).revision ).toEqual(
			done.revision
		);

		await page.setViewportSize( { width: 375, height: 812 } );
		await page.goto( tab );
		const card = section( page, 'Production' ).getByRole( 'region', {
			name: label,
		} );
		await expect( card ).toContainText( 'Format: instagram-story' );
		await expect(
			card.getByRole( 'heading', { name: 'Bold – revision 2 (latest)' } )
		).toBeVisible();
		const files = card.getByRole( 'list', { name: 'Files' } );
		const images = files.first().getByRole( 'img' );
		await expect( images ).toHaveCount( 3 );
		for ( const number of [ 1, 2, 3 ] ) {
			await expect( images.nth( number - 1 ) ).toHaveAttribute(
				'src',
				new RegExp( `${ stem }-r2-frame-${ number }` )
			);
		}
		await card.getByText( 'Earlier revisions (1)' ).click();
		await expect(
			card.getByRole( 'heading', { name: 'Bold – revision 1' } )
		).toBeVisible();
		await expect( files.nth( 1 ).getByRole( 'img' ) ).toHaveCount( 2 );
		await card
			.getByRole( 'button', { name: 'Update Ready to publish item' } )
			.click();
		await expect(
			page
				.getByRole( 'dialog' )
				.getByRole( 'combobox', { name: 'Revision' } )
		).toBeVisible();
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth
			)
		).toBe( true );
	} );
} );
