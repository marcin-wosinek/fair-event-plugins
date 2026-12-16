/**
 * API tests for marketing occasions (#2719): named promotions that are not
 * tied to an event. Organizer workflow with text and raster image assets,
 * separate occasions, invalid and oversized images, cross-occasion asset
 * lookups, signed-in team member read access (assignment, removal, profile
 * deletion, account unlinking), the Team Members and Marketing Assets
 * bundle switches, and write permissions.
 *
 * Since #2745 new occasions start on Production and Ready to publish, and
 * legacy asset routes only serve occasions whose import failed. Each
 * occasion here is turned back into such an occasion: it gets a legacy
 * asset whose image cannot be read, so its import fails on every request
 * and it stays on the earlier editor. That asset is left out of the label
 * assertions.
 */
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	adminHeaders,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
} from './helpers/marketing-fixtures.js';
import {
	createLinkedMember,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const USER_PASSWORD = 'Test-password-2719!';
const OCCASIONS = '/wp-json/fair-events/v1/marketing-occasions';
const MEMBERS = '/wp-json/fair-events/v1/team-members';
const MIB = 1024 * 1024;
const UNREADABLE = 'Unreadable legacy image';

/** Labels of an occasion's assets, without the fixture's unreadable one. */
const labelsOf = ( assets ) =>
	assets.filter( ( a ) => a.label !== UNREADABLE ).map( ( a ) => a.label );

/**
 * Keep an occasion on the earlier asset editor: mark it legacy and give it
 * an asset whose image bytes are missing, so its import always fails.
 *
 * @param {number} id Occasion ID.
 */
const keepLegacy = ( id ) =>
	evalJson( `
		global $wpdb;
		$table = \\FairEventsExperimental\\Models\\MarketingOccasionRepository::occasions_table();
		$assets = \\FairEventsExperimental\\Models\\MarketingOccasionRepository::assets_table();
		$wpdb->update( $table, array( 'workflow' => 0 ), array( 'id' => ${ Number( id ) } ) );
		$now = current_time( 'mysql', true );
		$wpdb->insert( $assets, array( 'occasion_id' => ${ Number(
			id
		) }, 'label' => '${ UNREADABLE }', 'text' => '', 'text_format' => 'plain', 'image_name' => 'gone.png', 'image_mime' => 'image/png', 'image_size' => 10, 'created_at' => $now, 'updated_at' => $now ) );
		echo 'JSON:' . wp_json_encode( array( 'ok' => true ) );
	` );

const imageField = ( name, mimeType, buffer ) => ( {
	name,
	mimeType,
	buffer,
} );

test.describe( 'MarketingOccasionsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const occasionIds = [];
	const memberIds = [];
	const userIds = [];

	const createOccasion = async ( name, extra = {} ) => {
		const res = await api.post( OCCASIONS, {
			headers: adminHeaders,
			data: { name, ...extra },
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		occasionIds.push( body.id );
		await keepLegacy( body.id );
		return body;
	};

	const addAsset = ( occasionId, multipart, headers = adminHeaders ) =>
		api.post( `${ OCCASIONS }/${ occasionId }/assets`, {
			headers,
			multipart,
		} );

	const addAssetOk = async ( occasionId, multipart ) => {
		const res = await addAsset( occasionId, multipart );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body;
	};

	const imagePath = ( occasionId, assetId, query = '' ) =>
		`${ OCCASIONS }/${ occasionId }/assets/${ assetId }/image${ query }`;

	/** A signed-in user with a profile linked to their account. */
	const createCollaborator = async ( name ) => {
		const user = await createSubscriber(
			'occasion-member',
			USER_PASSWORD,
			userIds
		);
		const memberId = await createLinkedMember(
			api,
			name,
			user.id,
			memberIds
		);
		return { ...user, memberId };
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
		for ( const id of occasionIds ) {
			await api
				.delete( `${ OCCASIONS }/${ id }`, { headers: adminHeaders } )
				.catch( () => {} );
		}
		await cleanupMarketingFixtures( {
			memberIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'an organizer keeps separate occasions with text and image assets', async () => {
		const summer = await createOccasion( 'Summer promotion' );
		const launch = await createOccasion( 'Website launch' );

		const text = await addAssetOk( summer.id, {
			label: 'Instagram post',
			text: 'Summer is here',
			text_format: 'plain',
		} );
		const bytes = png( 30, 20 );
		const withImage = await addAssetOk( summer.id, {
			label: 'Banner',
			image: imageField( 'banner.png', 'image/png', bytes ),
		} );
		await addAssetOk( launch.id, {
			label: 'Launch message',
			text: '<p>We <strong>launch</strong></p>',
			text_format: 'html',
		} );

		expect( text.image ).toBeNull();
		expect( withImage.image ).toMatchObject( {
			name: 'banner.png',
			mime: 'image/png',
			size: bytes.length,
		} );

		const read = async ( id ) =>
			(
				await api.get( `${ OCCASIONS }/${ id }`, {
					headers: adminHeaders,
				} )
			).json();
		const summerView = await read( summer.id );
		const launchView = await read( launch.id );
		expect( labelsOf( summerView.assets ) ).toEqual( [
			'Instagram post',
			'Banner',
		] );
		expect( labelsOf( launchView.assets ) ).toEqual( [ 'Launch message' ] );
		// Bytes never travel in the list.
		expect( JSON.stringify( summerView ) ).not.toContain( 'image_data' );

		const list = await api.get( OCCASIONS, { headers: adminHeaders } );
		const rows = await list.json();
		const row = rows.find( ( o ) => o.id === summer.id );
		expect( row ).toMatchObject( {
			name: 'Summer promotion',
			asset_count: 3,
			workflow: false,
		} );

		// Edit, then replace the image with another one in the same save.
		const edited = await api.post(
			`${ OCCASIONS }/${ summer.id }/assets/${ text.id }`,
			{
				headers: adminHeaders,
				multipart: { label: 'Instagram post', text: 'Edited text' },
			}
		);
		expect( ( await edited.json() ).text ).toBe( 'Edited text' );

		const replacement = png( 10, 10, [ 200, 10, 10 ] );
		const replaced = await api.post(
			`${ OCCASIONS }/${ summer.id }/assets/${ withImage.id }`,
			{
				headers: adminHeaders,
				multipart: {
					label: 'Banner',
					image: imageField( 'new.png', 'image/png', replacement ),
				},
			}
		);
		expect( replaced.status() ).toBe( 200 );

		const served = await api.get( imagePath( summer.id, withImage.id ), {
			headers: adminHeaders,
		} );
		expect( served.status() ).toBe( 200 );
		expect( served.headers()[ 'content-type' ] ).toContain( 'image/png' );
		expect( served.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		expect( Buffer.compare( await served.body(), replacement ) ).toBe( 0 );

		const download = await api.get(
			imagePath( summer.id, withImage.id, '?download=1' ),
			{ headers: adminHeaders }
		);
		expect( download.headers()[ 'content-disposition' ] ).toContain(
			'attachment'
		);

		// Remove the image; the text asset has no image to serve.
		const removed = await api.post(
			`${ OCCASIONS }/${ summer.id }/assets/${ withImage.id }`,
			{
				headers: adminHeaders,
				multipart: {
					label: 'Banner',
					text: 'Now text only',
					remove_image: '1',
				},
			}
		);
		expect( ( await removed.json() ).image ).toBeNull();
		const gone = await api.get( imagePath( summer.id, withImage.id ), {
			headers: adminHeaders,
		} );
		expect( gone.status() ).toBe( 404 );

		// Rename.
		const renamed = await api.put( `${ OCCASIONS }/${ launch.id }`, {
			headers: adminHeaders,
			data: { name: 'Website launch 2' },
		} );
		expect( ( await renamed.json() ).name ).toBe( 'Website launch 2' );
	} );

	test( 'invalid input and images are refused and leave saved assets alone', async () => {
		const occasion = await createOccasion( 'Validation' );
		const asset = await addAssetOk( occasion.id, {
			label: 'Kept',
			image: imageField( 'kept.png', 'image/png', png( 12, 12 ) ),
		} );

		const noName = await api.post( OCCASIONS, {
			headers: adminHeaders,
			data: { name: '   ' },
		} );
		expect( noName.status() ).toBe( 400 );

		const noLabel = await addAsset( occasion.id, {
			label: ' ',
			text: 'x',
		} );
		expect( noLabel.status() ).toBe( 400 );

		const empty = await addAsset( occasion.id, { label: 'Nothing' } );
		expect( empty.status() ).toBe( 400 );

		const notAnImage = await addAsset( occasion.id, {
			label: 'Fake',
			image: imageField(
				'fake.png',
				'image/png',
				Buffer.from( 'not an image' )
			),
		} );
		expect( notAnImage.status() ).toBe( 400 );
		expect( ( await notAnImage.json() ).code ).toBe(
			'marketing_occasion_image_type'
		);

		const svg = await addAsset( occasion.id, {
			label: 'Vector',
			image: imageField(
				'vector.svg',
				'image/svg+xml',
				Buffer.from( '<svg xmlns="http://www.w3.org/2000/svg"/>' )
			),
		} );
		expect( svg.status() ).toBe( 400 );

		const big = Buffer.concat( [
			png( 20, 20 ),
			Buffer.alloc( 2 * MIB + 1 ),
		] );
		const tooBig = await addAsset( occasion.id, {
			label: 'Big',
			image: imageField( 'big.png', 'image/png', big ),
		} );
		expect( [ 400, 413 ] ).toContain( tooBig.status() );
		expect( ( await tooBig.json() ).code ).toBe(
			'marketing_occasion_image_too_large'
		);

		// A failed replacement keeps the current image and fields.
		const failed = await api.post(
			`${ OCCASIONS }/${ occasion.id }/assets/${ asset.id }`,
			{
				headers: adminHeaders,
				multipart: {
					label: 'Changed',
					image: imageField(
						'fake.png',
						'image/png',
						Buffer.from( 'nope' )
					),
				},
			}
		);
		expect( failed.status() ).toBe( 400 );
		const current = await api.get(
			`${ OCCASIONS }/${ occasion.id }/assets/${ asset.id }`,
			{ headers: adminHeaders }
		);
		expect( await current.json() ).toMatchObject( {
			label: 'Kept',
			image: { name: 'kept.png' },
		} );

		const unknown = await api.post( OCCASIONS, {
			headers: adminHeaders,
			data: { name: 'Unknown team', member_ids: [ 999999999 ] },
		} );
		expect( unknown.status() ).toBe( 400 );
	} );

	test( 'asset IDs of another occasion are 404', async () => {
		const first = await createOccasion( 'First' );
		const second = await createOccasion( 'Second' );
		const asset = await addAssetOk( first.id, {
			label: 'Only first',
			image: imageField( 'a.png', 'image/png', png( 8, 8 ) ),
		} );

		for ( const [ method, path ] of [
			[ 'get', `${ OCCASIONS }/${ second.id }/assets/${ asset.id }` ],
			[ 'get', imagePath( second.id, asset.id ) ],
			[ 'delete', `${ OCCASIONS }/${ second.id }/assets/${ asset.id }` ],
		] ) {
			const res = await api[ method ]( path, { headers: adminHeaders } );
			expect( res.status(), `${ method } ${ path }` ).toBe( 404 );
		}
		const update = await api.post(
			`${ OCCASIONS }/${ second.id }/assets/${ asset.id }`,
			{ headers: adminHeaders, multipart: { label: 'Hijack' } }
		);
		expect( update.status() ).toBe( 404 );

		const intact = await api.get(
			`${ OCCASIONS }/${ first.id }/assets/${ asset.id }`,
			{ headers: adminHeaders }
		);
		expect( ( await intact.json() ).label ).toBe( 'Only first' );

		const missing = await api.get( `${ OCCASIONS }/999999999`, {
			headers: adminHeaders,
		} );
		expect( missing.status() ).toBe( 404 );
	} );

	test( 'anonymous and unprivileged users cannot read or write', async () => {
		const occasion = await createOccasion( 'Private' );
		const asset = await addAssetOk( occasion.id, {
			label: 'Secret',
			text: 'hidden',
		} );
		const stranger = await createCollaborator( 'Stranger' );

		const anonymous = [
			[ 'get', OCCASIONS ],
			[ 'get', `${ OCCASIONS }/${ occasion.id }` ],
			[ 'get', `${ OCCASIONS }/${ occasion.id }/assets/${ asset.id }` ],
			[ 'get', imagePath( occasion.id, asset.id ) ],
		];
		for ( const [ method, path ] of anonymous ) {
			expect( ( await anon[ method ]( path ) ).status(), path ).toBe(
				401
			);
		}
		expect(
			(
				await anon.post( OCCASIONS, { data: { name: 'Anon' } } )
			).status()
		).toBe( 401 );

		// Signed in, but on no team: no reads, no writes.
		const reads = [
			OCCASIONS,
			`${ OCCASIONS }/${ occasion.id }`,
			`${ OCCASIONS }/${ occasion.id }/assets/${ asset.id }`,
			imagePath( occasion.id, asset.id ),
			`${ OCCASIONS }/999999999`,
		];
		for ( const path of reads ) {
			const res = await api.get( path, { headers: stranger.headers } );
			expect( res.status(), path ).toBe( 403 );
		}
		const writes = [
			api.post( OCCASIONS, {
				headers: stranger.headers,
				data: { name: 'No' },
			} ),
			api.put( `${ OCCASIONS }/${ occasion.id }`, {
				headers: stranger.headers,
				data: { name: 'No' },
			} ),
			api.delete( `${ OCCASIONS }/${ occasion.id }`, {
				headers: stranger.headers,
			} ),
			addAsset(
				occasion.id,
				{ label: 'No', text: 'x' },
				stranger.headers
			),
		];
		for ( const res of await Promise.all( writes ) ) {
			expect( res.status() ).toBe( 403 );
		}
	} );

	test( 'an assigned team member reads and downloads only their occasion, read-only', async () => {
		const mine = await createOccasion( 'Team occasion' );
		const other = await createOccasion( 'Other occasion' );
		const maya = await createCollaborator( 'Maya' );
		const bytes = png( 16, 16 );
		const asset = await addAssetOk( mine.id, {
			label: 'Poster',
			text: 'Copy me',
			image: imageField( 'poster.png', 'image/png', bytes ),
		} );
		const otherAsset = await addAssetOk( other.id, {
			label: 'Other',
			text: 'nope',
		} );

		const assign = await api.put( `${ OCCASIONS }/${ mine.id }`, {
			headers: adminHeaders,
			data: { member_ids: [ maya.memberId ] },
		} );
		expect( ( await assign.json() ).members ).toEqual( [
			expect.objectContaining( {
				id: maya.memberId,
				has_wordpress_user: true,
			} ),
		] );

		const view = await api.get( `${ OCCASIONS }/${ mine.id }`, {
			headers: maya.headers,
		} );
		expect( view.status() ).toBe( 200 );
		const body = await view.json();
		expect( labelsOf( body.assets ) ).toEqual( [ 'Poster' ] );
		// Members get no team details.
		expect( body.members ).toBeUndefined();

		const image = await api.get(
			imagePath( mine.id, asset.id, '?download=1' ),
			{
				headers: maya.headers,
			}
		);
		expect( image.status() ).toBe( 200 );
		expect( Buffer.compare( await image.body(), bytes ) ).toBe( 0 );

		// Other occasion and the list stay closed.
		for ( const path of [
			`${ OCCASIONS }/${ other.id }`,
			imagePath( other.id, otherAsset.id ),
			OCCASIONS,
		] ) {
			expect(
				( await api.get( path, { headers: maya.headers } ) ).status(),
				path
			).toBe( 403 );
		}

		// Read-only.
		const noWrite = await Promise.all( [
			addAsset( mine.id, { label: 'New', text: 'x' }, maya.headers ),
			api.post( `${ OCCASIONS }/${ mine.id }/assets/${ asset.id }`, {
				headers: maya.headers,
				multipart: { label: 'Edited' },
			} ),
			api.delete( `${ OCCASIONS }/${ mine.id }/assets/${ asset.id }`, {
				headers: maya.headers,
			} ),
			api.put( `${ OCCASIONS }/${ mine.id }`, {
				headers: maya.headers,
				data: { name: 'Mine now' },
			} ),
		] );
		for ( const res of noWrite ) {
			expect( res.status() ).toBe( 403 );
		}

		// Removing the assignment revokes access on the next request.
		await api.put( `${ OCCASIONS }/${ mine.id }`, {
			headers: adminHeaders,
			data: { member_ids: [] },
		} );
		for ( const path of [
			`${ OCCASIONS }/${ mine.id }`,
			imagePath( mine.id, asset.id ),
		] ) {
			expect(
				( await api.get( path, { headers: maya.headers } ) ).status(),
				path
			).toBe( 403 );
		}
	} );

	test( 'deleting a profile or unlinking its account revokes access', async () => {
		const occasion = await createOccasion( 'Revocation' );
		const asset = await addAssetOk( occasion.id, {
			label: 'Image',
			image: imageField( 'r.png', 'image/png', png( 9, 9 ) ),
		} );
		const unlinked = await createCollaborator( 'Unlinked' );
		const deleted = await createCollaborator( 'Deleted' );
		await api.put( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
			data: { member_ids: [ unlinked.memberId, deleted.memberId ] },
		} );
		const path = imagePath( occasion.id, asset.id );
		for ( const user of [ unlinked, deleted ] ) {
			expect(
				( await api.get( path, { headers: user.headers } ) ).status()
			).toBe( 200 );
		}

		const unlink = await api.put( `${ MEMBERS }/${ unlinked.memberId }`, {
			headers: adminHeaders,
			data: { user_id: null },
		} );
		expect( unlink.status(), await unlink.text() ).toBe( 200 );
		expect(
			( await api.get( path, { headers: unlinked.headers } ) ).status()
		).toBe( 403 );

		const remove = await api.delete( `${ MEMBERS }/${ deleted.memberId }`, {
			headers: adminHeaders,
		} );
		expect( remove.status(), await remove.text() ).toBe( 200 );
		expect(
			( await api.get( path, { headers: deleted.headers } ) ).status()
		).toBe( 403 );

		const view = await api.get( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
		} );
		const members = ( await view.json() ).members;
		expect( members.map( ( m ) => m.id ) ).toEqual( [ unlinked.memberId ] );
		expect( members[ 0 ].has_wordpress_user ).toBe( false );
	} );

	test( 'Team Members off suspends member access and keeps assignments', async () => {
		const occasion = await createOccasion( 'Suspension' );
		const maya = await createCollaborator( 'Suspended' );
		await api.put( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
			data: { member_ids: [ maya.memberId ] },
		} );
		const own = `${ OCCASIONS }/${ occasion.id }`;
		expect(
			( await api.get( own, { headers: maya.headers } ) ).status()
		).toBe( 200 );

		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		try {
			expect(
				( await api.get( own, { headers: maya.headers } ) ).status()
			).toBe( 403 );
			const organizer = await api.get( own, { headers: adminHeaders } );
			expect( organizer.status() ).toBe( 200 );
			expect( ( await organizer.json() ).member_access ).toBe( false );
			const write = await api.put( own, {
				headers: adminHeaders,
				data: { name: 'Suspension kept' },
			} );
			expect( write.status() ).toBe( 200 );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}

		expect(
			( await api.get( own, { headers: maya.headers } ) ).status()
		).toBe( 200 );
		const view = await api.get( own, { headers: adminHeaders } );
		expect( ( await view.json() ).members.map( ( m ) => m.id ) ).toEqual( [
			maya.memberId,
		] );
	} );

	test( 'Marketing Assets off removes the routes and keeps the data', async () => {
		const occasion = await createOccasion( 'Switch' );
		await addAssetOk( occasion.id, {
			label: 'Stored',
			text: 'still here',
		} );

		await setBundles( { 'marketing-assets': false, 'team-members': true } );
		try {
			const res = await api.get( OCCASIONS, { headers: adminHeaders } );
			expect( res.status() ).toBe( 404 );
			expect( ( await res.json() ).code ).toBe( 'rest_no_route' );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}

		const view = await api.get( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
		} );
		expect( labelsOf( ( await view.json() ).assets ) ).toEqual( [
			'Stored',
		] );
	} );

	test( 'deleting an asset or an occasion removes its content', async () => {
		const occasion = await createOccasion( 'Delete me' );
		const asset = await addAssetOk( occasion.id, {
			label: 'Doomed',
			text: 'x',
		} );

		const del = await api.delete(
			`${ OCCASIONS }/${ occasion.id }/assets/${ asset.id }`,
			{ headers: adminHeaders }
		);
		expect( del.status() ).toBe( 200 );
		const after = await api.get( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
		} );
		expect( labelsOf( ( await after.json() ).assets ) ).toEqual( [] );

		const delOccasion = await api.delete(
			`${ OCCASIONS }/${ occasion.id }`,
			{
				headers: adminHeaders,
			}
		);
		expect( delOccasion.status() ).toBe( 200 );
		const gone = await api.get( `${ OCCASIONS }/${ occasion.id }`, {
			headers: adminHeaders,
		} );
		expect( gone.status() ).toBe( 404 );
	} );
} );
