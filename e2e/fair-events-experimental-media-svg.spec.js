/**
 * SVG uploads in the Media Library while Marketing assets are on (#2734).
 *
 * An administrator uploads a static SVG through the Media Library frame of
 * the Marketing tab, links it as an image's SVG source in a new revision
 * (#2733), and anyone opens its
 * direct URL signed out. Unsafe, malformed and disguised SVGs are refused
 * by the frame and the REST media route and leave no attachment or file.
 * A user without `upload_files` is refused, PNG and JPEG uploads and the
 * dedicated source upload keep working, and with the bundle off the site's
 * ordinary upload policy (core refuses SVG) applies again.
 */
import { test, expect, request } from '@playwright/test';
import { jpeg, png } from './support/png.js';
import {
	ADMIN_BASIC_AUTH_HEADERS,
	loginAsAdmin,
	wpCli,
} from './support/wp-cli.js';
import { apiFetch } from './support/wp-admin.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const manageUrl = ( id ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }&tab=marketing-assets`;

const svg = ( body ) =>
	Buffer.from(
		`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${ body }</svg>`
	);

const notice = ( page, text ) =>
	page.locator( '.components-notice__content' ).getByText( text );

test.describe( 'SVG uploads in the Media Library', () => {
	test.describe.configure( { mode: 'serial' } );

	const prefix = `e2e-media-svg-${ Date.now() }`;
	const contributor = `${ prefix }-contributor`;
	const contributorPassword = 'contributor-password';
	let previous;
	let eventDateId;
	let anon;
	let api;

	/**
	 * Upload a file through the core REST media route as the administrator.
	 *
	 * @param {string} name    Filename.
	 * @param {Buffer} bytes   Content.
	 * @param {string} type    Content type.
	 * @param {Object} headers Auth headers.
	 * @return {Promise<{status: number, body: Object}>} Response.
	 */
	const upload = async (
		name,
		bytes,
		type,
		headers = ADMIN_BASIC_AUTH_HEADERS
	) => {
		const res = await api.post( '/wp-json/wp/v2/media', {
			headers: {
				...headers,
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="${ name }"`,
			},
			data: bytes,
		} );
		return { status: res.status(), body: await res.json() };
	};

	/**
	 * Whether a refused upload left anything behind: an attachment with
	 * its title, or a file in this month's uploads folder.
	 *
	 * @param {string} base Filename without extension.
	 * @return {{attachments: number, file: boolean, url: string}} Leftovers.
	 */
	const leftovers = ( base ) =>
		JSON.parse(
			wpCli(
				`eval 'echo wp_json_encode( array( "attachments" => count( get_posts( array( "post_type" => "attachment", "post_status" => "any", "title" => "${ base }", "fields" => "ids" ) ) ), "file" => file_exists( wp_upload_dir()["path"] . "/${ base }.svg" ), "url" => wp_upload_dir()["url"] . "/${ base }.svg" ) );'`
			)
				.trim()
				.split( '\n' )
				.pop()
		);

	const expectNothingLeft = async ( base ) => {
		const left = leftovers( base );
		expect( left.attachments ).toBe( 0 );
		expect( left.file ).toBe( false );
		const path = new URL( left.url ).pathname;
		expect( ( await anon.get( path ) ).status() ).toBe( 404 );
	};

	test.beforeAll( async ( { baseURL } ) => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		anon = await request.newContext( {
			baseURL,
			storageState: { cookies: [], origins: [] },
		} );
		api = await request.newContext( { baseURL } );
		wpCli(
			`user create ${ contributor } ${ contributor }@example.org --role=contributor --user_pass=${ contributorPassword }`
		);
	} );

	test.afterAll( async () => {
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
			`eval 'global $wpdb; foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM %i WHERE post_type = %s AND post_title LIKE %s", $wpdb->posts, "attachment", "${ prefix }%" ) ) as $id ) { wp_delete_attachment( (int) $id, true ); }'`,
			{ allowFailure: true }
		);
		wpCli( `user delete ${ contributor } --yes`, { allowFailure: true } );
		await anon?.dispose();
		await api?.dispose();
	} );

	test( 'upload an SVG in the Media Library, link it as a source and open it signed out', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		await page.waitForFunction( () => window.wp?.apiFetch );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Media SVG event ${ prefix }`,
				start_date: '2035-08-04',
				end_date: '2035-08-04',
			},
		} );
		eventDateId = created.id;
		const image = await page.evaluate(
			async ( { base64, name } ) => {
				const bytes = Uint8Array.from( atob( base64 ), ( c ) =>
					c.charCodeAt( 0 )
				);
				return window.wp.apiFetch( {
					path: '/wp/v2/media',
					method: 'POST',
					body: new Blob( [ bytes ], { type: 'image/png' } ),
					headers: {
						'Content-Type': 'image/png',
						'Content-Disposition': `attachment; filename="${ name }.png"`,
					},
				} );
			},
			{
				base64: png( 30, 30 ).toString( 'base64' ),
				name: `${ prefix }-poster`,
			}
		);
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`,
			method: 'POST',
			data: {
				kind: 'image',
				label: 'Poster',
				alternative_label: '',
				media: [ { role: 'image', attachment_id: image.id } ],
			},
		} );

		await page.goto( manageUrl( eventDateId ) );
		const card = page
			.getByRole( 'region', { name: 'Production', exact: true } )
			.getByRole( 'region', { name: 'Poster' } );
		await card
			.getByRole( 'button', { name: 'New revision of Alternative 1' } )
			.click();
		await page
			.getByRole( 'button', {
				name: 'Choose SVG source for Image from the Media Library',
			} )
			.click();
		const modal = page.locator( '.media-modal:visible' );
		await expect( modal ).toBeVisible();

		// An unsafe SVG is refused in the frame.
		await modal.locator( 'input[type="file"]' ).setInputFiles( {
			name: `${ prefix }-frame-unsafe.svg`,
			mimeType: 'image/svg+xml',
			buffer: svg( '<script>alert(1)</script>' ),
		} );
		await expect( modal.locator( '.upload-error' ) ).toContainText(
			'contains scripts',
			{ timeout: 30000 }
		);

		// A static SVG is uploaded and selected.
		await modal.locator( 'input[type="file"]' ).setInputFiles( {
			name: `${ prefix }-frame.svg`,
			mimeType: 'image/svg+xml',
			buffer: svg( '<rect width="10" height="10"/>' ),
		} );
		await expect(
			modal.locator( '.attachments .attachment.selected:not(.uploading)' )
		).toHaveCount( 1, { timeout: 30000 } );
		await modal.getByRole( 'button', { name: 'Use this SVG' } ).click();
		await expect(
			page.getByText( `SVG source: ${ prefix }-frame.svg` )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Save new revision' } ).click();
		await expect(
			notice( page, /A new revision of “Poster” was saved/ )
		).toBeVisible();

		await page.reload();
		const link = card
			.locator( '.fair-events-workflow-revision' )
			.first()
			.getByRole( 'link', { name: 'SVG source' } );
		await expect( link ).toBeVisible();
		const href = await link.getAttribute( 'href' );
		expect( href ).toContain( `${ prefix }-frame` );

		// Anyone with the direct URL can open it, signed out.
		const file = await anon.get( new URL( href ).pathname );
		expect( file.status() ).toBe( 200 );
		expect( file.headers()[ 'content-type' ] ).toContain( 'image/svg+xml' );
		expect( await file.text() ).toContain( '<rect' );

		await expectNothingLeft( `${ prefix }-frame-unsafe` );
	} );

	test( 'unsafe, malformed and disguised SVGs leave no attachment or file', async () => {
		const refused = {
			script: svg( '<script>alert(1)</script>' ),
			handler: svg( '<rect onclick="alert(1)"/>' ),
			external: svg( '<image href="https://example.org/x.png"/>' ),
			html: Buffer.from( '<html><body>Not an SVG</body></html>' ),
			png: png( 4, 4 ),
			broken: Buffer.from(
				'<svg xmlns="http://www.w3.org/2000/svg"><rect>'
			),
		};
		for ( const [ kind, bytes ] of Object.entries( refused ) ) {
			const base = `${ prefix }-refused-${ kind }`;
			const res = await upload( `${ base }.svg`, bytes, 'image/svg+xml' );
			expect( res.status, kind ).toBeGreaterThanOrEqual( 400 );
			await expectNothingLeft( base );
		}
	} );

	test( 'users without upload permission cannot upload SVGs', async () => {
		const res = await upload(
			`${ prefix }-contributor.svg`,
			svg( '<rect/>' ),
			'image/svg+xml',
			{
				Authorization:
					'Basic ' +
					Buffer.from(
						`${ contributor }:${ contributorPassword }`
					).toString( 'base64' ),
			}
		);
		expect( res.status ).toBe( 403 );
		await expectNothingLeft( `${ prefix }-contributor` );

		// SVG is allowed for upload-capable users only.
		const allowed = wpCli(
			`eval '$c = get_user_by( "login", "${ contributor }" ); $a = get_user_by( "login", "admin" ); echo wp_json_encode( array( isset( get_allowed_mime_types( $c )["svg"] ), isset( get_allowed_mime_types( $a )["svg"] ) ) );'`
		)
			.trim()
			.split( '\n' )
			.pop();
		expect( JSON.parse( allowed ) ).toEqual( [ false, true ] );
	} );

	test( 'PNG, JPEG and the dedicated source upload keep working', async () => {
		const pngRes = await upload(
			`${ prefix }-image.png`,
			png( 20, 20 ),
			'image/png'
		);
		expect( pngRes.status ).toBe( 201 );
		expect( pngRes.body.mime_type ).toBe( 'image/png' );
		const jpegRes = await upload(
			`${ prefix }-image.jpg`,
			jpeg(),
			'image/jpeg'
		);
		expect( jpegRes.status ).toBe( 201 );
		expect( jpegRes.body.mime_type ).toBe( 'image/jpeg' );

		// The dedicated source upload, and linking its result.
		const sourceRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/marketing-assets/sources`,
			{
				headers: ADMIN_BASIC_AUTH_HEADERS,
				multipart: {
					file: {
						name: `${ prefix }-source.svg`,
						mimeType: 'image/svg+xml',
						buffer: svg( '<circle r="4"/>' ),
					},
				},
			}
		);
		expect( sourceRes.status() ).toBe( 201 );
		const source = await sourceRes.json();
		const assetRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/marketing-assets`,
			{
				headers: ADMIN_BASIC_AUTH_HEADERS,
				data: {
					label: 'Story',
					text: 'Soon',
					attachment_id: pngRes.body.id,
					source_attachment_id: source.attachment_id,
				},
			}
		);
		expect( assetRes.status() ).toBe( 201 );
		expect( ( await assetRes.json() ).source ).toMatchObject( {
			attachment_id: source.attachment_id,
			available: true,
		} );
	} );

	test( 'with Marketing assets off, the ordinary upload policy applies', async () => {
		setExperimentalFeature( 'marketing-assets', false );
		try {
			const res = await upload(
				`${ prefix }-off.svg`,
				svg( '<rect/>' ),
				'image/svg+xml'
			);
			expect( res.status ).toBeGreaterThanOrEqual( 400 );
			expect( res.body.message ).toContain( 'not allowed' );
			await expectNothingLeft( `${ prefix }-off` );

			const pngRes = await upload(
				`${ prefix }-off.png`,
				png( 20, 20 ),
				'image/png'
			);
			expect( pngRes.status ).toBe( 201 );
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
	} );
} );
