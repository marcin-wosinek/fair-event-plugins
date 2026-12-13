/**
 * Playwright API tests for public marketing asset sharing (#2430):
 * PublicMarketingAssetsController (`/fair-events/v1/marketing-assets`) and
 * the public pages (`?fair_marketing_assets=all|{id}`).
 *
 * Since #2733 the page lists the active publications of an occurrence's
 * deliverables (Ready to publish) by deliverable ID; assets saved through
 * the Studio API reach it through the legacy mirror, and deliverables in
 * Production never do. Single images, ordered frames and videos with their
 * stills are listed with their files.
 *
 * Covers anonymous discovery (occurrences with something Ready to publish)
 * and access for draft, private, published and series occurrences through
 * publication changes, without exposing the event's own data; the public
 * field list; the publication confirmation
 * for member names, links saved before it (including a real schema
 * upgrade), association removal and profile-name edits; label and member
 * filters; caching and indexing headers; direct image URLs around
 * publication changes; and all four combinations of the
 * `marketing-assets` and `team-members` bundles.
 *
 * The suite removes the events, posts, profiles and attachments it
 * creates, and leaves both bundles off (their default).
 */

import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	assetsPath,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';

const PUBLIC_PATH = '/wp-json/fair-events/v1/marketing-assets';
const PUBLICATIONS_TABLE = 'fair_events_marketing_publications';
// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );
const deliverablesPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;
// Re-mirror a legacy asset after a row was written outside the service.
const mirror = ( assetId ) =>
	evalJson(
		`echo 'JSON:' . wp_json_encode( \\FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror::marketing_asset_changed( ${ Number(
			assetId
		) } ) );`
	);
const MEMBERS_TABLE = 'fair_events_marketing_asset_members';
const ASSETS_TABLE = 'fair_events_marketing_assets';
const EXACT_TEXT =
	'  Ven al taller 🎉\r\n\tPlazas: 20  \n\nCafé 👩‍👩‍👧 <b>not bold</b> &amp;\n  ';

const PRIVATE_PROFILE = {
	email: 'private-2430@example.com',
	phone: '+34 600 000 430',
	instagram: 'private.handle.2430',
	facebook_url: 'https://www.facebook.com/private2430',
	website_url: 'https://private-2430.example',
	bio: 'Private bio 2430',
};

test.describe( 'PublicMarketingAssetsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const postIds = [];
	const memberIds = [];
	const attachmentIds = [];

	const createEvent = async ( { title, rrule } = {} ) => {
		const res = await api.post( EVENT_DATES_PATH, {
			headers: adminHeaders,
			data: {
				title: title || `Public marketing ${ Date.now() }`,
				start_date: '2035-11-07',
				start_time: '18:00:00',
				end_date: '2035-11-07',
				end_time: '20:00:00',
				...( rrule ? { rrule } : {} ),
			},
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		const occurrenceIds = ( body.generated_occurrences || [] ).map(
			( o ) => o.id
		);
		eventDateIds.push( body.id, ...occurrenceIds );
		return { id: body.id, occurrenceIds };
	};

	const setPublication = async ( id, status ) => {
		const res = await api.post(
			`${ EVENT_DATES_PATH }/${ id }/publication-status`,
			{ headers: adminHeaders, data: { publication_status: status } }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const createMember = async ( name, surname = 'Test', extra = {} ) => {
		const res = await api.post( '/wp-json/fair-events/v1/team-members', {
			headers: adminHeaders,
			data: { name, surname, ...extra },
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		memberIds.push( body.id );
		return body.id;
	};

	const linkMember = async ( eventDateId, memberId ) => {
		const res = await api.post(
			`${ EVENT_DATES_PATH }/${ eventDateId }/team-members`,
			{ headers: adminHeaders, data: { member_id: memberId } }
		);
		expect( res.ok() ).toBeTruthy();
	};

	const createAsset = async ( eventDateId, data ) => {
		const res = await api.post( assetsPath( eventDateId ), {
			headers: adminHeaders,
			data,
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body;
	};

	const patchAsset = ( eventDateId, id, data ) =>
		api.patch( `${ assetsPath( eventDateId ) }/${ id }`, {
			headers: adminHeaders,
			data,
		} );

	const publicList = async ( eventDateId, query = '' ) => {
		const res = await anon.get(
			`${ PUBLIC_PATH }/${ eventDateId }?per_page=100${ query }`
		);
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		return body;
	};

	const names = ( members ) =>
		members.map( ( m ) => `${ m.name } ${ m.surname }` ).sort();

	const upload = async ( name, data = png( 8, 8 ), type = 'image/png' ) => {
		const res = await api.post( '/wp-json/wp/v2/media', {
			headers: {
				...adminHeaders,
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="${ name }"`,
			},
			data,
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		attachmentIds.push( body.id );
		return body;
	};

	const anonymousFileStatus = async ( url ) => {
		const res = await anon.get(
			`${ new URL( url ).pathname }?nocache=${ Date.now() }`,
			{ headers: { 'Cache-Control': 'no-cache' } }
		);
		return res.status();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( {
			'marketing-assets': true,
			'team-members': true,
		} );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await cleanupMarketingFixtures( {
			eventDateIds,
			postIds,
			attachmentIds,
			memberIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'every occurrence with something to publish is discoverable whatever its publication status', async () => {
		const publishedTitle = `Published 2430 ${ Date.now() }`;
		const draftTitle = `Secret draft 2430 ${ Date.now() }`;
		const privateTitle = `Private page 2430 ${ Date.now() }`;

		const published = await createEvent( { title: publishedTitle } );
		const draft = await createEvent( { title: draftTitle } );
		await setPublication( draft.id, 'draft' );
		const series = await createEvent( {
			title: `Series 2430 ${ Date.now() }`,
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second ] = series.occurrenceIds;

		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: privateTitle, status: 'private' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		const postId = ( await postRes.json() ).id;
		postIds.push( postId );
		const linked = await createEvent( { title: privateTitle } );
		const linkRes = await api.put( `${ EVENT_DATES_PATH }/${ linked.id }`, {
			headers: adminHeaders,
			data: { link_type: 'post', event_id: postId },
		} );
		expect( linkRes.ok(), await linkRes.text() ).toBeTruthy();

		await createAsset( draft.id, {
			label: 'Instagram post',
			text: 'Before the announcement',
		} );
		await createAsset( first, { label: 'Status', text: 'Week one' } );
		await createAsset( published.id, { label: 'Post', text: 'Hello' } );
		await createAsset( linked.id, { label: 'Post', text: 'Private' } );
		// Work still in Production is not something to publish.
		const inProduction = await api.post( deliverablesPath( second ), {
			headers: adminHeaders,
			data: {
				kind: 'image',
				label: 'Draft poster',
				text: 'Not yet',
				media: [],
			},
		} );
		expect( inProduction.status(), await inProduction.text() ).toBe( 201 );

		// Discovery lists every one of them, newest first.
		const discovery = await anon.get( `${ PUBLIC_PATH }?per_page=100` );
		expect( discovery.status() ).toBe( 200 );
		expect( discovery.headers()[ 'cache-control' ] ).toContain(
			'no-store'
		);
		expect( discovery.headers()[ 'x-robots-tag' ] ).toBe( 'noindex' );
		const entries = ( await discovery.json() ).items;
		const entry = ( id ) => entries.find( ( e ) => e.event_date_id === id );
		expect( entry( published.id ) ).toEqual( {
			event_date_id: published.id,
			title: publishedTitle,
			url: expect.stringContaining(
				`fair_marketing_assets=${ published.id }`
			),
		} );
		// Unpublished events are listed by ID only.
		expect( entry( draft.id ).title ).toBeNull();
		expect( entry( linked.id ).title ).toBeNull();
		expect( entry( first ) ).toBeTruthy();
		// An occurrence with only Production work is not listed.
		expect( entry( second ) ).toBeUndefined();
		expect( JSON.stringify( entries ) ).not.toContain( draftTitle );
		expect( JSON.stringify( entries ) ).not.toContain( privateTitle );

		// Each page and its assets open anonymously, empty ones included.
		for ( const id of [ published.id, draft.id, linked.id, second ] ) {
			const page = await anon.get( `/?fair_marketing_assets=${ id }` );
			expect( page.status() ).toBe( 200 );
			const html = await page.text();
			expect( html ).toContain( `data-event-date-id="${ id }"` );
			expect( html ).toMatch( /<meta name=['"]robots['"][^>]*noindex/ );
			expect( page.headers()[ 'cache-control' ] ).toContain( 'no-store' );
			expect( html ).not.toContain( draftTitle );
			expect( html ).not.toContain( privateTitle );
		}
		expect(
			await (
				await anon.get( `/?fair_marketing_assets=${ published.id }` )
			).text()
		).toContain( publishedTitle );

		const draftAssets = await publicList( draft.id );
		expect( draftAssets ).toMatchObject( { title: null, total: 1 } );
		expect( draftAssets.items[ 0 ].text ).toBe( 'Before the announcement' );
		expect( ( await publicList( second ) ).total ).toBe( 0 );
		expect( ( await publicList( first ) ).total ).toBe( 1 );

		const index = await anon.get( '/?fair_marketing_assets=all' );
		expect( index.status() ).toBe( 200 );
		expect( await index.text() ).toContain( 'data-view="index"' );

		// Publishing names the event; drafting it again keeps the page.
		await setPublication( draft.id, 'publish' );
		expect( ( await publicList( draft.id ) ).title ).toBe( draftTitle );
		await setPublication( draft.id, 'draft' );
		const again = await publicList( draft.id );
		expect( again ).toMatchObject( { title: null, total: 1 } );

		// The event itself stays unpublished.
		const facts = await anon.get(
			`${ EVENT_DATES_PATH }/${ draft.id }/public-campaign-facts`
		);
		expect( facts.status() ).toBe( 404 );
		const eventRead = await anon.get(
			`${ EVENT_DATES_PATH }/${ draft.id }`
		);
		expect( eventRead.status() ).toBeGreaterThanOrEqual( 401 );

		// A missing occurrence is a 404 on both.
		const missing = await anon.get( `${ PUBLIC_PATH }/99999999` );
		expect( missing.status() ).toBe( 404 );
		expect( ( await missing.json() ).code ).toBe(
			'rest_event_date_not_found'
		);
		const missingPage = await anon.get(
			'/?fair_marketing_assets=99999999'
		);
		expect( missingPage.status() ).toBe( 404 );
	} );

	test( 'public responses carry only asset content and published names', async () => {
		const { id } = await createEvent();
		const ana = await createMember(
			`Ana${ Date.now() }`,
			'Ruiz',
			PRIVATE_PROFILE
		);
		const bo = await createMember( `Bo${ Date.now() }`, '' );
		const twinA = await createMember( 'Twin', 'Same' );
		const twinB = await createMember( 'Twin', 'Same' );
		const teamOnly = await createMember( `TeamOnly${ Date.now() }` );
		const profileOnly = await createMember( `ProfileOnly${ Date.now() }` );
		for ( const member of [ ana, bo, twinA, twinB, teamOnly ] ) {
			await linkMember( id, member );
		}
		const image = await upload( `pub-${ Date.now() }.png` );

		const post = await createAsset( id, {
			label: 'Instagram post',
			text: EXACT_TEXT,
			attachment_id: image.id,
			member_ids: [ ana ],
			publish_member_names: true,
		} );
		const status = await createAsset( id, {
			label: 'WhatsApp status',
			text: 'Status',
			member_ids: [ bo, twinA, twinB ],
			publish_member_names: true,
		} );
		await createAsset( id, { label: 'WhatsApp status', text: 'No team' } );

		const body = await publicList( id );
		expect( body.total ).toBe( 3 );
		const [ first ] = body.items;
		expect( Object.keys( first ).sort() ).toEqual( [
			'id',
			'image',
			'image_unavailable',
			'kind',
			'label',
			'media',
			'members',
			'text',
			'text_format',
			'use_from',
			'use_to',
		] );
		expect( first.kind ).toBe( 'image' );
		// The ID is the deliverable's, not the Studio asset's.
		const workflow = await (
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		).json();
		const deliverableOf = ( assetId ) =>
			workflow.items.find(
				( item ) =>
					item.legacy?.source === 'marketing' &&
					item.legacy?.id === assetId
			).id;
		expect( first.id ).toBe( deliverableOf( post.id ) );
		expect( first.use_from ).toBeNull();
		expect( first.use_to ).toBeNull();
		expect( first.text ).toBe( EXACT_TEXT );
		expect( Object.keys( first.image ).sort() ).toEqual( [
			'alt',
			'mime_type',
			'url',
		] );
		expect( first.image ).toMatchObject( {
			url: image.source_url,
			mime_type: 'image/png',
		} );
		expect( Object.keys( first.members[ 0 ] ).sort() ).toEqual( [
			'key',
			'name',
			'surname',
		] );
		expect( body.filters.labels ).toEqual( [
			'Instagram post',
			'WhatsApp status',
		] );

		// Filters offer exactly the members with a published link: not
		// the team-only member, nor a profile on no team.
		const anaName = body.items[ 0 ].members[ 0 ].name;
		const boName = body.items[ 1 ].members.find(
			( m ) => 'Twin' !== m.name
		).name;
		expect( names( body.filters.members ) ).toEqual(
			[
				`${ anaName } Ruiz`,
				`${ boName } `,
				'Twin Same',
				'Twin Same',
			].sort()
		);
		expect( body.filters.members ).toHaveLength( 4 );
		const twins = body.filters.members.filter( ( m ) => m.name === 'Twin' );
		expect( twins ).toHaveLength( 2 );
		expect( twins[ 0 ].key ).not.toBe( twins[ 1 ].key );

		// Nothing private, no profile IDs, nothing of the schedule or file.
		const raw = JSON.stringify( body );
		for ( const value of Object.values( PRIVATE_PROFILE ) ) {
			expect( raw ).not.toContain( value );
		}
		for ( const field of [
			'member_id',
			'attachment_id',
			'schedule_item',
			'email',
			'phone',
			'gender',
		] ) {
			expect( raw ).not.toContain( `"${ field }` );
		}
		expect( raw ).not.toContain( 'TeamOnly' );
		expect( raw ).not.toContain( 'ProfileOnly' );
		expect( profileOnly ).toBeTruthy();

		// Filtering by member includes assets shared with others.
		const anaKey = first.members[ 0 ].key;
		const byAna = await publicList( id, `&member=${ anaKey }` );
		expect( byAna.items.map( ( a ) => a.id ) ).toEqual( [
			deliverableOf( post.id ),
		] );
		const byTwin = await publicList( id, `&member=${ twins[ 1 ].key }` );
		expect( byTwin.items.map( ( a ) => a.id ) ).toEqual( [
			deliverableOf( status.id ),
		] );
		const byLabel = await publicList(
			id,
			`&label=${ encodeURIComponent( 'WhatsApp status' ) }`
		);
		expect( byLabel.total ).toBe( 2 );
		const both = await publicList(
			id,
			`&label=${ encodeURIComponent( 'WhatsApp status' ) }&member=${ anaKey }`
		);
		expect( both.total ).toBe( 0 );
		expect(
			( await publicList( id, '&member=0000000000000000' ) ).total
		).toBe( 0 );
		const badKey = await anon.get(
			`${ PUBLIC_PATH }/${ id }?member=${ ana }`
		);
		expect( badKey.status() ).toBe( 400 );
		// Keys are scoped to the occurrence.
		const other = await createEvent();
		await linkMember( other.id, ana );
		await createAsset( other.id, {
			label: 'Post',
			text: 'Elsewhere',
			member_ids: [ ana ],
			publish_member_names: true,
		} );
		const otherKey = ( await publicList( other.id ) ).filters.members[ 0 ]
			.key;
		expect( otherKey ).not.toBe( anaKey );

		// A profile edit shows on the next read.
		const edit = await api.put(
			`/wp-json/fair-events/v1/team-members/${ ana }`,
			{ headers: adminHeaders, data: { name: 'Anabel', surname: 'Ruiz' } }
		);
		expect( edit.ok(), await edit.text() ).toBeTruthy();
		const renamed = await publicList( id, `&member=${ anaKey }` );
		expect( renamed.items[ 0 ].members[ 0 ] ).toMatchObject( {
			name: 'Anabel',
			surname: 'Ruiz',
		} );

		// Removing a link removes the name and, once unused, its filter.
		const unlinked = await patchAsset( id, status.id, {
			member_ids: [ twinA, twinB ],
		} );
		expect( unlinked.status() ).toBe( 200 );
		const after = await publicList( id );
		expect(
			after.filters.members.some( ( m ) => m.name.startsWith( 'Bo' ) )
		).toBe( false );
		expect( JSON.stringify( after ) ).not.toContain( boName );
		const statusAfter = after.items.find(
			( a ) => a.id === deliverableOf( status.id )
		);
		expect( statusAfter.members.map( ( m ) => m.name ) ).toEqual( [
			'Twin',
			'Twin',
		] );

		// So does unlinking the member from the event's team.
		await api.delete(
			`${ EVENT_DATES_PATH }/${ id }/team-members/${ twinA }`,
			{
				headers: adminHeaders,
			}
		);
		expect(
			( await publicList( id ) ).filters.members.filter(
				( m ) => m.name === 'Twin'
			)
		).toHaveLength( 1 );

		// A deleted image reads as unavailable.
		await wp( 'post', 'delete', String( image.id ), '--force' );
		const noImage = ( await publicList( id ) ).items.find(
			( a ) => a.id === deliverableOf( post.id )
		);
		expect( noImage ).toMatchObject( {
			image: null,
			image_unavailable: true,
		} );
	} );

	test( 'member names need an explicit, recorded confirmation', async () => {
		const { id } = await createEvent();
		const ana = await createMember( `Confirm${ Date.now() }` );
		await linkMember( id, ana );

		const unconfirmed = await api.post( assetsPath( id ), {
			headers: adminHeaders,
			data: { label: 'Post', text: 'Hi', member_ids: [ ana ] },
		} );
		expect( unconfirmed.status() ).toBe( 400 );
		expect(
			( await unconfirmed.json() ).data.details.member_ids.code
		).toBe( 'marketing_asset_publication_unconfirmed' );

		const asset = await createAsset( id, {
			label: 'Post',
			text: 'Hi',
			member_ids: [ ana ],
			publish_member_names: true,
		} );
		expect( asset.members[ 0 ].public ).toBe( true );

		const withoutList = await patchAsset( id, asset.id, {
			publish_member_names: true,
		} );
		expect( withoutList.status() ).toBe( 400 );
		expect(
			( await withoutList.json() ).data.details.member_ids.code
		).toBe( 'marketing_asset_publication_needs_members' );

		// A link saved before the confirmation existed stays private.
		await wp(
			'eval',
			`global $wpdb; $wpdb->update( $wpdb->prefix . '${ MEMBERS_TABLE }', array( 'disclosure_version' => 0 ), array( 'asset_id' => ${ Number(
				asset.id
			) } ) );`
		);
		await mirror( asset.id );
		expect( ( await publicList( id ) ).filters.members ).toEqual( [] );
		expect( ( await publicList( id ) ).items[ 0 ].members ).toEqual( [] );

		const edited = await patchAsset( id, asset.id, { text: 'Edited' } );
		const editedBody = await edited.json();
		expect( editedBody.members[ 0 ] ).toMatchObject( {
			id: ana,
			public: false,
		} );
		expect( ( await publicList( id ) ).filters.members ).toEqual( [] );

		const approved = await patchAsset( id, asset.id, {
			member_ids: [ ana ],
			publish_member_names: true,
		} );
		expect( ( await approved.json() ).members[ 0 ].public ).toBe( true );
		expect( ( await publicList( id ) ).filters.members ).toHaveLength( 1 );
		const stored = await evalJson(
			`global $wpdb; echo 'JSON:' . (int) $wpdb->get_var( $wpdb->prepare( 'SELECT disclosure_version FROM %i WHERE asset_id = %d', $wpdb->prefix . '${ MEMBERS_TABLE }', ${ Number(
				asset.id
			) } ) );`
		);
		expect( stored ).toBe( 1 );
	} );

	test( 'upgrading keeps every earlier link private', async () => {
		const { id } = await createEvent();
		const ana = await createMember( `Upgrade${ Date.now() }` );
		await linkMember( id, ana );
		const asset = await createAsset( id, {
			label: 'Post',
			text: 'Legacy',
			member_ids: [ ana ],
			publish_member_names: true,
		} );

		// Back to the #2396 schema, then let the next request upgrade it.
		await wp(
			'eval',
			`global $wpdb; $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP COLUMN disclosure_version', $wpdb->prefix . '${ MEMBERS_TABLE }' ) ); update_option( FairEventsExperimental\\Models\\MarketingAssetRepository::DB_VERSION_OPTION, '1' );`
		);
		// The next request upgrades the schema; the mirror then carries the
		// now private link to the public page.
		await mirror( asset.id );
		const upgraded = await publicList( id );
		expect( upgraded.items[ 0 ].text ).toBe( 'Legacy' );
		expect( upgraded.items[ 0 ].members ).toEqual( [] );
		const admin = await (
			await api.get( `${ assetsPath( id ) }/${ asset.id }`, {
				headers: adminHeaders,
			} )
		).json();
		expect( admin.member_ids ).toEqual( [ ana ] );
		expect( admin.members[ 0 ].public ).toBe( false );
	} );

	test( 'HTML text is sanitized again on output; plain text stays exact', async () => {
		const { id } = await createEvent();
		const plainText = '  Tab\there <b>not bold</b> &amp; 🎉\n\nEnd  ';
		const plain = await createAsset( id, {
			label: 'Plain',
			text: plainText,
		} );
		const html = await createAsset( id, {
			label: 'Rich',
			text: '<h3>Title</h3><p>Body</p>',
			text_format: 'html',
		} );
		// A row written outside the service still reaches no visitor unsafe.
		await wp(
			'eval',
			`global $wpdb; $d = ( new \\FairEventsExperimental\\Models\\MarketingWorkflowRepository() )->find_legacy_deliverable( 'marketing', ${ Number(
				html.id
			) } ); $wpdb->update( $wpdb->prefix . '${ PUBLICATIONS_TABLE }', array( 'text' => '<h3 onclick="x()">Title</h3><script>alert(1)</script><p><a href="javascript:alert(1)">Body</a></p>' ), array( 'deliverable_id' => (int) $d['id'] ) );`
		);

		const list = await publicList( id );
		const byLabel = Object.fromEntries(
			list.items.map( ( item ) => [ item.label, item ] )
		);
		expect( plain.id ).toBeTruthy();
		expect( byLabel.Plain ).toMatchObject( {
			text: plainText,
			text_format: 'plain',
		} );
		expect( byLabel.Rich.text_format ).toBe( 'html' );
		expect( byLabel.Rich.text ).toBe(
			'<h3>Title</h3><p><a href="alert(1)">Body</a></p>'
		);
	} );

	test( 'upgrading from schema version 2 keeps every text as exact plain text', async () => {
		const { id } = await createEvent();
		const legacyText = 'Café 👩‍👩‍👧\r\n\t<3 <b>literal</b>  \n';
		const asset = await createAsset( id, {
			label: 'Legacy',
			text: legacyText,
		} );

		// Back to the #2430 schema while the bundle is off, then turn it on
		// again: the next request upgrades and keeps the asset.
		await setBundles( { 'marketing-assets': false } );
		try {
			await wp(
				'eval',
				`global $wpdb; $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP COLUMN text_format', $wpdb->prefix . '${ ASSETS_TABLE }' ) ); update_option( FairEventsExperimental\\Models\\MarketingAssetRepository::DB_VERSION_OPTION, '2' );`
			);
			const off = await anon.get( `${ PUBLIC_PATH }/${ id }` );
			expect( off.status() ).toBe( 404 );
		} finally {
			await setBundles( { 'marketing-assets': true } );
		}

		const upgraded = await publicList( id );
		expect( asset.id ).toBeTruthy();
		expect( upgraded.items[ 0 ] ).toMatchObject( {
			text: legacyText,
			text_format: 'plain',
		} );
		const admin = await (
			await api.get( `${ assetsPath( id ) }/${ asset.id }`, {
				headers: adminHeaders,
			} )
		).json();
		expect( admin ).toMatchObject( {
			text: legacyText,
			text_format: 'plain',
		} );
		// The upgrade runs every later migration too, ending at the current
		// schema version rather than a fixed number.
		const versions = await evalJson(
			`echo 'JSON:' . wp_json_encode( array( 'stored' => get_option( FairEventsExperimental\\Models\\MarketingAssetRepository::DB_VERSION_OPTION ), 'current' => FairEventsExperimental\\Models\\MarketingAssetRepository::DB_VERSION ) );`
		);
		expect( versions.stored ).toBe( versions.current );
		expect( Number( versions.current ) ).toBeGreaterThan( 2 );
	} );

	test( 'usage dates are guidance: past, current and future assets stay listed (#2602)', async () => {
		const { id } = await createEvent();
		await createAsset( id, {
			label: 'Past',
			text: 'Past',
			use_from: '2001-01-01',
			use_to: '2001-01-31',
		} );
		await createAsset( id, {
			label: 'Current',
			text: 'Current',
			use_from: '2001-01-01',
			use_to: '2999-12-31',
		} );
		await createAsset( id, {
			label: 'Future',
			text: 'Future',
			use_from: '2998-01-01',
		} );
		await createAsset( id, { label: 'Undated', text: 'Undated' } );

		const body = await publicList( id );
		expect( body.total ).toBe( 4 );
		const byLabel = Object.fromEntries(
			body.items.map( ( item ) => [ item.label, item ] )
		);
		expect( byLabel.Past ).toMatchObject( {
			use_from: '2001-01-01',
			use_to: '2001-01-31',
		} );
		expect( byLabel.Current.use_to ).toBe( '2999-12-31' );
		expect( byLabel.Future ).toMatchObject( {
			use_from: '2998-01-01',
			use_to: null,
		} );
		expect( byLabel.Undated ).toMatchObject( {
			use_from: null,
			use_to: null,
		} );
	} );

	test( 'direct image URLs stay reachable around publication changes', async () => {
		const { id } = await createEvent();
		await setPublication( id, 'draft' );
		const image = await upload( `pub-url-${ Date.now() }.png` );
		expect( await anonymousFileStatus( image.source_url ) ).toBe( 200 );

		await createAsset( id, { label: 'Poster', attachment_id: image.id } );
		const shared = await publicList( id );
		expect( shared.items[ 0 ].image.url ).toBe( image.source_url );
		expect( await anonymousFileStatus( image.source_url ) ).toBe( 200 );

		await setPublication( id, 'publish' );
		expect( await anonymousFileStatus( image.source_url ) ).toBe( 200 );
		await setPublication( id, 'draft' );
		expect( await anonymousFileStatus( image.source_url ) ).toBe( 200 );
	} );

	test( 'the marketing and directory bundles combine as documented', async () => {
		const { id } = await createEvent();
		const kept = await createMember( `Kept${ Date.now() }` );
		const added = await createMember( `Added${ Date.now() }` );
		await linkMember( id, kept );
		await linkMember( id, added );
		const asset = await createAsset( id, {
			label: 'Post',
			text: 'Matrix',
			member_ids: [ kept ],
			publish_member_names: true,
		} );

		const check = async ( { marketing, directory } ) => {
			await setBundles( {
				'marketing-assets': marketing,
				'team-members': directory,
			} );

			const publicRes = await anon.get( `${ PUBLIC_PATH }/${ id }` );
			const page = await anon.get( `/?fair_marketing_assets=${ id }` );
			const indexPage = await anon.get( '/?fair_marketing_assets=all' );
			const manage = await api.get( assetsPath( id ), {
				headers: adminHeaders,
			} );
			const directoryRes = await api.get(
				`/wp-json/fair-events/v1/team-members/${ kept }`,
				{ headers: adminHeaders }
			);

			expect( directoryRes.status() ).toBe( directory ? 200 : 404 );
			if ( ! marketing ) {
				expect( publicRes.status() ).toBe( 404 );
				expect( ( await publicRes.json() ).code ).toBe(
					'rest_no_route'
				);
				expect( page.status() ).toBe( 404 );
				expect( await page.text() ).not.toContain(
					'fair-marketing-assets__app'
				);
				expect( indexPage.status() ).toBe( 404 );
				expect( manage.status() ).toBe( 404 );
				return;
			}

			expect( publicRes.status() ).toBe( 200 );
			expect( page.status() ).toBe( 200 );
			expect( indexPage.status() ).toBe( 200 );
			const body = await publicRes.json();
			// Published names and filters stay with the directory off.
			expect( body.items[ 0 ].text ).toBe( 'Matrix' );
			expect( body.filters.members.map( ( m ) => m.name ) ).toEqual( [
				expect.stringMatching( /^Kept/ ),
			] );
			expect( manage.status() ).toBe( 200 );
		};

		await check( { marketing: false, directory: false } );
		await check( { marketing: false, directory: true } );

		await check( { marketing: true, directory: false } );
		// Marketing only: content edits and removals, no additions.
		const addition = await patchAsset( id, asset.id, {
			member_ids: [ kept, added ],
			publish_member_names: true,
		} );
		expect( addition.status() ).toBe( 409 );
		const swap = await patchAsset( id, asset.id, {
			member_ids: [ added ],
			publish_member_names: true,
		} );
		expect( swap.status() ).toBe( 409 );
		const content = await patchAsset( id, asset.id, { text: 'Matrix' } );
		expect( content.status() ).toBe( 200 );
		expect( ( await content.json() ).member_ids ).toEqual( [ kept ] );
		const options = await (
			await api.get( `${ assetsPath( id ) }/options`, {
				headers: adminHeaders,
			} )
		).json();
		expect( options.team ).toEqual( { available: false, members: [] } );

		await check( { marketing: true, directory: true } );

		// Removal works with the directory off, and is public at once.
		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		const removed = await patchAsset( id, asset.id, { member_ids: [] } );
		expect( removed.status() ).toBe( 200 );
		expect( ( await publicList( id ) ).filters.members ).toEqual( [] );

		// Turning marketing off and on keeps the assets.
		await setBundles( { 'marketing-assets': false, 'team-members': true } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
		const back = await publicList( id );
		expect( back.items.map( ( a ) => a.text ) ).toEqual( [ 'Matrix' ] );
	} );

	test( 'frames and videos are listed with their files; Production stays private (#2733)', async () => {
		const { id } = await createEvent();
		const frameA = await upload( `frame-a-${ Date.now() }.png` );
		const frameB = await upload( `frame-b-${ Date.now() }.png` );
		const still = await upload( `still-${ Date.now() }.png` );
		const video = await upload(
			`teaser-${ Date.now() }.mp4`,
			MP4,
			'video/mp4'
		);
		const ok = async ( res, status = 200 ) => {
			const body = await res.json();
			expect( res.status(), JSON.stringify( body ) ).toBe( status );
			return body;
		};
		const create = async ( data ) =>
			ok(
				await api.post( deliverablesPath( id ), {
					headers: adminHeaders,
					data,
				} ),
				201
			);
		const publish = async ( deliverable ) =>
			ok(
				await api.put(
					`${ deliverablesPath( id ) }/${ deliverable.id }/publication`,
					{
						headers: adminHeaders,
						data: {
							revision_id:
								deliverable.alternatives[ 0 ].revisions[ 0 ].id,
						},
					}
				)
			);

		const story = await create( {
			kind: 'frames',
			label: 'Story',
			text: 'Swipe',
			media: [
				{ role: 'frame', attachment_id: frameB.id },
				{ role: 'frame', attachment_id: frameA.id },
			],
		} );
		const teaser = await create( {
			kind: 'video',
			label: 'Teaser',
			media: [
				{ role: 'video', attachment_id: video.id },
				{ role: 'still', attachment_id: still.id },
			],
		} );
		const poster = await create( {
			kind: 'image',
			label: 'Poster',
			text: 'Still in Production',
			media: [],
		} );
		expect( ( await publicList( id ) ).total ).toBe( 0 );

		await publish( story );
		await publish( teaser );
		const body = await publicList( id );
		expect( body.total ).toBe( 2 );
		const byId = Object.fromEntries(
			body.items.map( ( item ) => [ item.id, item ] )
		);
		expect( byId[ poster.id ] ).toBeUndefined();
		expect( byId[ story.id ] ).toMatchObject( {
			kind: 'frames',
			label: 'Story',
			text: 'Swipe',
			image: null,
			image_unavailable: false,
		} );
		expect(
			byId[ story.id ].media.map( ( m ) => [ m.role, m.url ] )
		).toEqual( [
			[ 'frame', frameB.source_url ],
			[ 'frame', frameA.source_url ],
		] );
		expect( byId[ teaser.id ].kind ).toBe( 'video' );
		expect(
			byId[ teaser.id ].media.map( ( m ) => [
				m.role,
				m.available,
				m.mime_type,
			] )
		).toEqual( [
			[ 'video', true, 'video/mp4' ],
			[ 'still', true, 'image/png' ],
		] );
		expect( Object.keys( byId[ teaser.id ].media[ 0 ] ).sort() ).toEqual( [
			'alt',
			'available',
			'mime_type',
			'role',
			'url',
		] );
		expect( JSON.stringify( body ) ).not.toContain( 'attachment_id' );
		expect( JSON.stringify( body ) ).not.toContain( 'Still in Production' );
	} );
} );
