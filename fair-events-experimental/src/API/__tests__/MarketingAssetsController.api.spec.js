/**
 * Playwright API tests for occurrence marketing assets (#2396):
 * MarketingAssetsController (`/fair-events/v1/event-dates/{id}/marketing-assets`).
 *
 * Covers the `marketing-assets` bundle (off by default) hiding every route
 * while keeping stored assets, administrator-only access, text-only,
 * image-only and combined assets, exact text round-trips, PNG/JPEG
 * uploads through the core media route and refused files, team and
 * schedule links scoped to the event (a series' team and schedule on a
 * generated occurrence), occurrence isolation, cleanup when a member is
 * unlinked, a schedule item removed, an attachment deleted or an
 * occurrence deleted, links kept while team management is off, and
 * anonymous direct-image URLs that keep working through detachment,
 * deletion and disabling the bundle.
 *
 * Text formats (#2521): plain text by default and kept exactly, HTML
 * sanitized on save, the stored format kept when an update omits it, a
 * format-only switch applied to the stored text, an unknown format refused
 * and markup without readable content treated as no text.
 *
 * SVG sources (#2599): uploads checked for unsafe content before they are
 * stored, an organizer-only upload, save, replace and remove keeping the
 * image, a changed or foreign SVG refused when linked, Media Library
 * deletion, public responses without the source, and the standard direct
 * file URL; embedded TrueType fonts accepted in `@font-face` and other
 * font sources refused.
 *
 * Image versions (#2607): a create retried with its request UUID, after a
 * lost response or overlapping, returns the asset it saved; the UUID is
 * scoped to its date, a replay without permission reveals nothing, and the
 * list filters by exact use case.
 *
 * Marketing workflow (#2733): Studio's create, retried create, read,
 * update and delete keep their response shapes and are mirrored into one
 * Ready to publish deliverable in the same save.
 *
 * Linking a member needs `publish_member_names` since #2430; the public
 * side is covered by PublicMarketingAssetsController.api.spec.js.
 *
 * The suite removes the events, profiles, attachments and user it creates,
 * and leaves both bundles off (their default).
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	assetsPath,
	basic,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';

const EDITOR_PASSWORD = 'Test-password-2396!';

// Unicode, CRLF and LF line breaks, tabs, leading/trailing and repeated
// spaces, a combining accent, an emoji ZWJ sequence and markup-like text.
const EXACT_TEXT =
	'  Ven al taller 🎉\r\n\tPlazas: 20  \n\nCafé é 👩‍👩‍👧 <b>not bold</b> &amp;\n  ';

test.describe( 'MarketingAssetsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	let editorId;
	let editorHeaders;
	const eventDateIds = [];
	const memberIds = [];
	const attachmentIds = [];

	const createEvent = async ( { rrule, startDate = '2035-10-03' } = {} ) => {
		const res = await api.post( EVENT_DATES_PATH, {
			headers: adminHeaders,
			data: {
				title: `Marketing event ${ Date.now() } ${ Math.random() }`,
				start_date: startDate,
				start_time: '18:00:00',
				end_date: startDate,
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

	const createMember = async ( name ) => {
		const res = await api.post( '/wp-json/fair-events/v1/team-members', {
			headers: adminHeaders,
			data: { name, surname: 'Test' },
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

	/** Enable the schedule on an event and save the given entries. */
	const saveSchedule = async ( eventDateId, titles ) => {
		await wp(
			'eval',
			`FairEvents\\Models\\EventDateSetting::set( ${ Number(
				eventDateId
			) }, 'schedule_enabled', '1' );`
		);
		const res = await api.put(
			`${ EVENT_DATES_PATH }/${ eventDateId }/schedule`,
			{
				headers: adminHeaders,
				data: {
					items: titles.map( ( title, i ) => ( {
						title,
						start_datetime: `2035-10-03 18:${ i }0:00`,
						end_datetime: `2035-10-03 18:${ i }5:00`,
					} ) ),
				},
			}
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body.items.map( ( item ) => item.id );
	};

	const upload = async ( name, bytes, type ) => {
		const res = await api.post( '/wp-json/wp/v2/media', {
			headers: {
				...adminHeaders,
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="${ name }"`,
			},
			data: bytes,
		} );
		const body = await res.json();
		if ( res.ok() ) {
			attachmentIds.push( body.id );
		}
		return { res, body };
	};

	const create = ( eventDateId, data, headers = adminHeaders ) =>
		api.post( assetsPath( eventDateId ), { headers, data } );
	const createOk = async ( eventDateId, data ) => {
		const res = await create( eventDateId, data );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body;
	};
	const patch = ( eventDateId, id, data ) =>
		api.patch( `${ assetsPath( eventDateId ) }/${ id }`, {
			headers: adminHeaders,
			data,
		} );
	const read = ( eventDateId, id ) =>
		api.get( `${ assetsPath( eventDateId ) }/${ id }`, {
			headers: adminHeaders,
		} );

	/** Status of an uncached anonymous request for a file URL. */
	const anonymousFileStatus = async ( url ) => {
		const path = new URL( url ).pathname;
		const res = await anon.get( `${ path }?nocache=${ Date.now() }`, {
			headers: { 'Cache-Control': 'no-cache' },
		} );
		return res.status();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( {
			'marketing-assets': true,
			'team-members': true,
		} );
		editorId = Number(
			(
				await wp(
					'user',
					'create',
					`ma-editor-${ Date.now() }`,
					`ma-editor-${ Date.now() }@example.com`,
					'--role=editor',
					`--user_pass=${ EDITOR_PASSWORD }`,
					'--porcelain'
				)
			).trim()
		);
		const login = (
			await wp( 'user', 'get', String( editorId ), '--field=user_login' )
		).trim();
		editorHeaders = basic( login, EDITOR_PASSWORD );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		// Some attachments were already deleted by the tests themselves.
		await cleanupMarketingFixtures( {
			eventDateIds,
			attachmentIds,
			memberIds,
			userIds: [ editorId ],
			contexts: [ api, anon ],
		} );
	} );

	test( 'requires an administrator', async () => {
		const { id } = await createEvent();

		const anonymous = await anon.get( assetsPath( id ) );
		expect( anonymous.status() ).toBe( 401 );
		const anonymousWrite = await anon.post( assetsPath( id ), {
			data: { label: 'X', text: 'Y' },
		} );
		expect( anonymousWrite.status() ).toBe( 401 );

		const editorRead = await api.get( assetsPath( id ), {
			headers: editorHeaders,
		} );
		expect( editorRead.status() ).toBe( 403 );
		const editorWrite = await create(
			id,
			{ label: 'X', text: 'Y' },
			editorHeaders
		);
		expect( editorWrite.status() ).toBe( 403 );
		const editorOptions = await api.get( `${ assetsPath( id ) }/options`, {
			headers: editorHeaders,
		} );
		expect( editorOptions.status() ).toBe( 403 );

		const missing = await api.get( assetsPath( 99999999 ), {
			headers: adminHeaders,
		} );
		expect( missing.status() ).toBe( 404 );
	} );

	test( 'stores text exactly and requires a label and some content', async () => {
		const { id } = await createEvent();

		const created = await createOk( id, {
			label: 'WhatsApp group message',
			text: EXACT_TEXT,
		} );
		expect( created.text ).toBe( EXACT_TEXT );
		expect( created.image ).toBeNull();

		const reread = await ( await read( id, created.id ) ).json();
		expect( reread.text ).toBe( EXACT_TEXT );
		const stored = await evalJson(
			`global $wpdb; echo 'JSON:' . wp_json_encode( $wpdb->get_var( $wpdb->prepare( 'SELECT text FROM %i WHERE id = %d', $wpdb->prefix . 'fair_events_marketing_assets', ${ Number(
				created.id
			) } ) ) );`
		);
		expect( stored ).toBe( EXACT_TEXT );

		const noLabel = await create( id, { label: ' \t', text: 'Hi' } );
		expect( noLabel.status() ).toBe( 400 );
		expect( ( await noLabel.json() ).data.details.label.code ).toBe(
			'marketing_asset_label_required'
		);

		const missingLabel = await create( id, { text: 'Hi' } );
		expect( missingLabel.status() ).toBe( 400 );

		const empty = await create( id, {
			label: 'Instagram post',
			text: ' \n ​ ',
		} );
		expect( empty.status() ).toBe( 400 );
		expect( ( await empty.json() ).data.details.content.code ).toBe(
			'marketing_asset_content_required'
		);

		const tooLong = await create( id, {
			label: 'Long',
			text: 'x'.repeat( 10001 ),
		} );
		expect( tooLong.status() ).toBe( 400 );

		// Omitted fields keep their value; clearing the only content fails.
		const relabel = await patch( id, created.id, { label: 'Status' } );
		expect( ( await relabel.json() ).text ).toBe( EXACT_TEXT );
		const cleared = await patch( id, created.id, { text: null } );
		expect( cleared.status() ).toBe( 400 );
	} );

	test( 'saves HTML sanitized and keeps plain text and the format exactly', async () => {
		const { id } = await createEvent();

		const plain = await createOk( id, {
			label: 'Plain',
			text: EXACT_TEXT,
		} );
		expect( plain.text_format ).toBe( 'plain' );
		expect( plain.text ).toBe( EXACT_TEXT );

		const unsafe =
			'<h2 onclick="steal()">Spring Jam</h2><script>alert(1)</script>' +
			'<p style="color:red">Come <strong>dance</strong>, <em>really</em> ' +
			'<a href="javascript:alert(1)" onmouseover="x()">bad</a> ' +
			'<a href="https://example.org/tickets" target="_blank">tickets</a></p>' +
			'<ul><li>Open floor</li></ul><blockquote>Quote</blockquote>' +
			'<img src="x" onerror="alert(1)"><iframe src="https://evil.test">frame</iframe>';
		const html = await createOk( id, {
			label: 'Newsletter',
			text: unsafe,
			text_format: 'html',
		} );
		expect( html.text_format ).toBe( 'html' );
		expect( html.text ).toBe(
			'<h2>Spring Jam</h2><p>Come <strong>dance</strong>, <em>really</em> ' +
				'<a href="alert(1)">bad</a> <a href="https://example.org/tickets">tickets</a></p>' +
				'<ul><li>Open floor</li></ul><blockquote>Quote</blockquote>'
		);
		for ( const forbidden of [
			'<script',
			'onclick',
			'onmouseover',
			'onerror',
			'style=',
			'javascript:',
			'<img',
			'<iframe',
			'target=',
		] ) {
			expect( html.text ).not.toContain( forbidden );
		}
		const reread = await ( await read( id, html.id ) ).json();
		expect( reread ).toMatchObject( {
			text: html.text,
			text_format: 'html',
		} );

		// Omitted format keeps the stored one, and new text is sanitized.
		const edited = await (
			await patch( id, html.id, {
				text: '<p>New <b>text</b><script>x()</script></p>',
			} )
		).json();
		expect( edited ).toMatchObject( {
			text: '<p>New <b>text</b></p>',
			text_format: 'html',
		} );

		// A format-only switch applies to the stored text: to plain, the
		// saved source becomes literal text; to HTML, it is sanitized.
		const toPlain = await (
			await patch( id, html.id, {
				text_format: 'plain',
			} )
		).json();
		expect( toPlain ).toMatchObject( {
			text: '<p>New <b>text</b></p>',
			text_format: 'plain',
		} );
		const literal = await createOk( id, {
			label: 'Literal',
			text: 'Hi <script>x()</script><b>there</b>',
		} );
		const toHtml = await (
			await patch( id, literal.id, {
				text_format: 'html',
			} )
		).json();
		expect( toHtml ).toMatchObject( {
			text: 'Hi <b>there</b>',
			text_format: 'html',
		} );

		const unknown = await create( id, {
			label: 'X',
			text: 'Y',
			text_format: 'markdown',
		} );
		expect( unknown.status() ).toBe( 400 );

		// Markup that shows nothing is no text: an image is required.
		const empty = await create( id, {
			label: 'Empty',
			text: '<p><br></p><p>&nbsp;</p><img src="x.png"><script>alert(1)</script>',
			text_format: 'html',
		} );
		expect( empty.status() ).toBe( 400 );
		expect( ( await empty.json() ).data.details.content.code ).toBe(
			'marketing_asset_content_required'
		);
		const toEmpty = await patch( id, literal.id, {
			text: '<script>only()</script>',
		} );
		expect( toEmpty.status() ).toBe( 400 );

		const { body: image } = await upload(
			`html-${ Date.now() }.png`,
			png(),
			'image/png'
		);
		const withImage = await createOk( id, {
			label: 'Image only',
			text: '<p><br></p>',
			text_format: 'html',
			attachment_id: image.id,
		} );
		expect( withImage ).toMatchObject( { text: '', text_format: 'html' } );
	} );

	test( 'links PNG and JPEG uploads and refuses other files', async () => {
		const { id } = await createEvent();

		const { body: image } = await upload(
			`ma-${ Date.now() }.png`,
			png( 40, 20 ),
			'image/png'
		);
		const imageOnly = await createOk( id, {
			label: 'WhatsApp status',
			attachment_id: image.id,
		} );
		expect( imageOnly.image ).toMatchObject( {
			attachment_id: image.id,
			available: true,
			mime_type: 'image/png',
			url: image.source_url,
			width: 40,
			height: 20,
		} );

		const combined = await createOk( id, {
			label: 'Instagram post',
			text: 'Caption',
			attachment_id: image.id,
		} );
		expect( combined.attachment_id ).toBe( image.id );

		// Core refuses a file that is not what it claims to be.
		const fake = await upload(
			`ma-fake-${ Date.now() }.png`,
			Buffer.from( '<?php echo 1;' ),
			'image/png'
		);
		expect( fake.res.ok() ).toBeFalsy();

		// A valid upload of another type is refused by the marketing route.
		const gifBytes = Buffer.from(
			'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
			'base64'
		);
		const { res: gifRes, body: gif } = await upload(
			`ma-${ Date.now() }.gif`,
			gifBytes,
			'image/gif'
		);
		expect( gifRes.ok() ).toBeTruthy();
		const refused = await create( id, {
			label: 'GIF',
			attachment_id: gif.id,
		} );
		expect( refused.status() ).toBe( 400 );
		expect( ( await refused.json() ).data.details.attachment_id.code ).toBe(
			'marketing_asset_attachment_type'
		);

		const unknown = await create( id, {
			label: 'Ghost',
			attachment_id: 99999999,
		} );
		expect( ( await unknown.json() ).data.details.attachment_id.code ).toBe(
			'marketing_asset_attachment_not_found'
		);

		// Unlinking keeps the attachment.
		const detached = await patch( id, combined.id, {
			attachment_id: null,
		} );
		expect( ( await detached.json() ).image ).toBeNull();
		const media = await api.get( `/wp-json/wp/v2/media/${ image.id }`, {
			headers: adminHeaders,
		} );
		expect( media.status() ).toBe( 200 );
	} );

	test( 'scopes team and schedule links to the event, including a series', async () => {
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second ] = series.occurrenceIds;
		expect( second ).toBeTruthy();
		const other = await createEvent();

		const onTeam = await createMember( `Ana ${ Date.now() }` );
		const elsewhere = await createMember( `Other ${ Date.now() }` );
		await linkMember( series.id, onTeam );
		await linkMember( other.id, elsewhere );

		const [ workshop ] = await saveSchedule( series.id, [ 'Acro' ] );
		const [ otherItem ] = await saveSchedule( other.id, [ 'Other' ] );

		const options = await (
			await api.get( `${ assetsPath( first ) }/options`, {
				headers: adminHeaders,
			} )
		).json();
		expect( options.team.available ).toBe( true );
		expect( options.team.members.map( ( m ) => m.id ) ).toEqual( [
			onTeam,
		] );
		expect( options.schedule.items.map( ( i ) => i.id ) ).toEqual( [
			workshop,
		] );
		// Picker data has names only.
		expect( Object.keys( options.team.members[ 0 ] ).sort() ).toEqual( [
			'id',
			'name',
			'surname',
		] );

		const asset = await createOk( first, {
			label: 'Instagram post',
			text: 'Week one',
			member_ids: [ onTeam ],
			schedule_item_id: workshop,
			publish_member_names: true,
		} );
		expect( asset.member_ids ).toEqual( [ onTeam ] );
		expect( asset.schedule_item ).toMatchObject( {
			id: workshop,
			title: 'Acro',
		} );

		// Another occurrence of the series starts with its own empty list.
		const sibling = await (
			await api.get( assetsPath( second ), { headers: adminHeaders } )
		).json();
		expect( sibling.total ).toBe( 0 );
		const crossRead = await read( second, asset.id );
		expect( crossRead.status() ).toBe( 404 );
		const crossPatch = await patch( second, asset.id, { text: 'x' } );
		expect( crossPatch.status() ).toBe( 404 );

		const badMember = await create( first, {
			label: 'X',
			text: 'Y',
			member_ids: [ elsewhere ],
			publish_member_names: true,
		} );
		expect( badMember.status() ).toBe( 400 );
		expect( ( await badMember.json() ).data.details.member_ids.code ).toBe(
			'marketing_asset_member_not_on_team'
		);

		const badItem = await create( first, {
			label: 'X',
			text: 'Y',
			schedule_item_id: otherItem,
		} );
		expect( badItem.status() ).toBe( 400 );
		expect(
			( await badItem.json() ).data.details.schedule_item_id.code
		).toBe( 'marketing_asset_schedule_item_not_found' );

		const teamPath = `${ EVENT_DATES_PATH }/${ series.id }/team-assignments`;
		const added = await api.post( teamPath, {
			headers: adminHeaders,
			data: { member_id: onTeam, role: 'teacher' },
		} );
		expect( added.status() ).toBe( 201 );
		const { assignments } = await added.json();
		const teacher = assignments.find(
			( entry ) => entry.role === 'teacher'
		);

		const programme = await api.post(
			`${ EVENT_DATES_PATH }/${ series.id }/schedule-items/${ workshop }/contributors`,
			{
				headers: adminHeaders,
				data: { member_id: onTeam, role: 'teacher' },
			}
		);
		expect( programme.status() ).toBe( 201 );

		await api.delete(
			`${ EVENT_DATES_PATH }/${ series.id }/team-members/${ onTeam }`,
			{ headers: adminHeaders }
		);
		const stillLinked = await ( await read( first, asset.id ) ).json();
		expect( stillLinked.member_ids ).toEqual( [ onTeam ] );

		const removed = await api.delete( `${ teamPath }/${ teacher.id }`, {
			headers: adminHeaders,
		} );
		expect( removed.status() ).toBe( 200 );
		const afterTeamRemoval = await ( await read( first, asset.id ) ).json();
		expect( afterTeamRemoval.member_ids ).toEqual( [] );
		const programmeOnly = await patch( first, asset.id, {
			member_ids: [ onTeam ],
			publish_member_names: true,
		} );
		expect( programmeOnly.status() ).toBe( 400 );

		await saveSchedule( series.id, [] );
		const after = await ( await read( first, asset.id ) ).json();
		expect( after ).toMatchObject( {
			label: 'Instagram post',
			text: 'Week one',
			member_ids: [],
			schedule_item_id: null,
		} );
		const stored = await evalJson(
			`global $wpdb; echo 'JSON:' . wp_json_encode( array( 'members' => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE asset_id = %d', $wpdb->prefix . 'fair_events_marketing_asset_members', ${ Number(
				asset.id
			) } ) ), 'item' => $wpdb->get_var( $wpdb->prepare( 'SELECT schedule_item_id FROM %i WHERE id = %d', $wpdb->prefix . 'fair_events_marketing_assets', ${ Number(
				asset.id
			) } ) ) ) );`
		);
		expect( stored ).toEqual( { members: 0, item: null } );

		// Deleting an occurrence deletes its assets.
		await wp(
			'eval',
			`FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
				first
			) } );`
		);
		const rows = await evalJson(
			`global $wpdb; echo 'JSON:' . (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE event_date_id = %d', $wpdb->prefix . 'fair_events_marketing_assets', ${ Number(
				first
			) } ) );`
		);
		expect( rows ).toBe( 0 );
	} );

	test( 'keeps links while team management is off and only allows removal', async () => {
		const { id } = await createEvent();
		const a = await createMember( `Keep ${ Date.now() }` );
		const b = await createMember( `New ${ Date.now() }` );
		await linkMember( id, a );
		await linkMember( id, b );
		const asset = await createOk( id, {
			label: 'Post',
			text: 'Team',
			member_ids: [ a ],
			publish_member_names: true,
		} );

		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		try {
			const kept = await ( await read( id, asset.id ) ).json();
			expect( kept.member_ids ).toEqual( [ a ] );

			const options = await (
				await api.get( `${ assetsPath( id ) }/options`, {
					headers: adminHeaders,
				} )
			).json();
			expect( options.team.available ).toBe( false );

			const add = await patch( id, asset.id, {
				member_ids: [ a, b ],
				publish_member_names: true,
			} );
			expect( add.status() ).toBe( 409 );
			expect( ( await add.json() ).code ).toBe(
				'marketing_asset_team_unavailable'
			);

			const edit = await patch( id, asset.id, { text: 'Edited' } );
			expect( ( await edit.json() ).member_ids ).toEqual( [ a ] );

			const remove = await patch( id, asset.id, { member_ids: [] } );
			expect( ( await remove.json() ).member_ids ).toEqual( [] );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}
	} );

	test( 'an image deleted from the Media Library leaves a repairable asset', async () => {
		const { id } = await createEvent();
		const { body: image } = await upload(
			`ma-del-${ Date.now() }.png`,
			png( 10, 10 ),
			'image/png'
		);
		const member = await createMember( `Img ${ Date.now() }` );
		await linkMember( id, member );
		const asset = await createOk( id, {
			label: 'WhatsApp status',
			attachment_id: image.id,
			member_ids: [ member ],
			publish_member_names: true,
		} );

		await wp( 'post', 'delete', String( image.id ), '--force' );

		const removed = await ( await read( id, asset.id ) ).json();
		expect( removed ).toMatchObject( {
			label: 'WhatsApp status',
			attachment_id: null,
			image: null,
			image_removed: true,
			member_ids: [ member ],
		} );

		const relabel = await patch( id, asset.id, { label: 'Status' } );
		expect( relabel.status() ).toBe( 400 );

		const repaired = await patch( id, asset.id, { text: 'Repaired' } );
		expect( repaired.status() ).toBe( 200 );
		expect( ( await repaired.json() ).image_removed ).toBe( false );
	} );

	test( 'direct image URLs follow the WordPress media lifecycle', async () => {
		const { id } = await createEvent();
		const { body: image } = await upload(
			`ma-url-${ Date.now() }.png`,
			png( 12, 12 ),
			'image/png'
		);
		const url = image.source_url;

		// Right after upload, before any publication.
		expect( await anonymousFileStatus( url ) ).toBe( 200 );

		const asset = await createOk( id, {
			label: 'Post',
			text: 'Hi',
			attachment_id: image.id,
		} );

		// Anonymous visitors cannot read the asset itself.
		const anonymous = await anon.get(
			`${ assetsPath( id ) }/${ asset.id }`
		);
		expect( anonymous.status() ).toBe( 401 );

		await patch( id, asset.id, { attachment_id: null } );
		expect( await anonymousFileStatus( url ) ).toBe( 200 );

		await patch( id, asset.id, { attachment_id: image.id } );
		await api.delete( `${ assetsPath( id ) }/${ asset.id }`, {
			headers: adminHeaders,
		} );
		expect( await anonymousFileStatus( url ) ).toBe( 200 );

		await setBundles( {
			'marketing-assets': false,
			'team-members': true,
		} );
		try {
			expect( await anonymousFileStatus( url ) ).toBe( 200 );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}
	} );

	test( 'save, replace and remove an SVG source', async () => {
		const svg = ( body ) =>
			`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${ body }</svg>`;
		const uploadSource = async (
			name,
			content,
			headers = adminHeaders
		) => {
			const res = await api.post( `${ assetsPath( id ) }/sources`, {
				headers,
				multipart: {
					file: {
						name,
						mimeType: 'image/svg+xml',
						buffer: Buffer.from( content ),
					},
				},
			} );
			const body = await res.json();
			if ( res.ok() ) {
				attachmentIds.push( body.attachment_id );
			}
			return { res, body };
		};

		const { id } = await createEvent();
		const { body: image } = await upload(
			`ma-svg-${ Date.now() }.png`,
			png( 10, 10 ),
			'image/png'
		);

		// Only administrators may upload.
		const anonymous = await anon.post( `${ assetsPath( id ) }/sources`, {
			multipart: {
				file: {
					name: 'a.svg',
					mimeType: 'image/svg+xml',
					buffer: Buffer.from( svg( '<rect/>' ) ),
				},
			},
		} );
		expect( anonymous.status() ).toBe( 401 );
		const editor = await uploadSource(
			'a.svg',
			svg( '<rect/>' ),
			editorHeaders
		);
		expect( editor.res.status() ).toBe( 403 );

		// Unsafe or invalid files never reach the Media Library.
		for ( const [ content, code ] of [
			[
				svg( '<script>alert(1)</script>' ),
				'marketing_asset_source_unsafe',
			],
			[
				svg( '<rect onclick="alert(1)"/>' ),
				'marketing_asset_source_unsafe',
			],
			[
				svg( '<image href="https://example.com/a.png"/>' ),
				'marketing_asset_source_unsafe',
			],
			[ '<html><body>x</body></html>', 'marketing_asset_source_invalid' ],
			[ svg( '<rect>' ), 'marketing_asset_source_invalid' ],
		] ) {
			const refused = await uploadSource( 'bad.svg', content );
			expect( refused.res.status(), content ).toBe( 400 );
			expect( refused.body.code ).toBe( code );
		}

		const { res: firstRes, body: first } = await uploadSource(
			'design.svg',
			svg( '<rect width="10" height="10" fill="#f00"/>' )
		);
		expect( firstRes.status() ).toBe( 201 );
		expect( first ).toMatchObject( {
			available: true,
			filename: expect.stringMatching( /\.svg$/ ),
		} );

		const asset = await createOk( id, {
			label: 'Instagram post',
			attachment_id: image.id,
			source_attachment_id: first.attachment_id,
		} );
		expect( asset.source ).toMatchObject( {
			attachment_id: first.attachment_id,
			url: first.url,
		} );

		// Reopened, the source is there; omitting it keeps it.
		const relabeled = await patch( id, asset.id, { label: 'Post' } );
		expect( ( await relabeled.json() ).source_attachment_id ).toBe(
			first.attachment_id
		);

		// The direct file URL is a standard Media Library URL.
		expect( await anonymousFileStatus( first.url ) ).toBe( 200 );

		// Public responses never carry the source.
		const publicRes = await anon.get(
			`/wp-json/fair-events/v1/marketing-assets/${ id }`
		);
		expect( publicRes.status() ).toBe( 200 );
		const publicText = await publicRes.text();
		expect( publicText ).not.toContain( first.url );
		expect( publicText ).not.toContain( 'source' );

		// A file changed after upload, or one never checked, is refused and
		// the saved source is kept.
		const { body: second } = await uploadSource(
			'second.svg',
			svg( '<circle r="4"/>' )
		);
		await wp(
			'eval',
			`file_put_contents( get_attached_file( ${ Number(
				second.attachment_id
			) } ), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' );`
		);
		const changed = await patch( id, asset.id, {
			source_attachment_id: second.attachment_id,
		} );
		expect( changed.status() ).toBe( 400 );
		expect(
			( await changed.json() ).data.details.source_attachment_id.code
		).toBe( 'marketing_asset_source_unvalidated' );
		const notSvg = await patch( id, asset.id, {
			source_attachment_id: image.id,
		} );
		expect(
			( await notSvg.json() ).data.details.source_attachment_id.code
		).toBe( 'marketing_asset_source_type' );
		expect(
			( await ( await read( id, asset.id ) ).json() ).source_attachment_id
		).toBe( first.attachment_id );

		// Replace, then remove; the image stays.
		const { body: third } = await uploadSource(
			'third.svg',
			svg( '<ellipse rx="3" ry="2"/>' )
		);
		const replaced = await (
			await patch( id, asset.id, {
				source_attachment_id: third.attachment_id,
			} )
		).json();
		expect( replaced ).toMatchObject( {
			attachment_id: image.id,
			source_attachment_id: third.attachment_id,
		} );
		const removed = await (
			await patch( id, asset.id, { source_attachment_id: null } )
		).json();
		expect( removed ).toMatchObject( {
			attachment_id: image.id,
			source_attachment_id: null,
			source: null,
		} );
		// Detaching keeps the Media Library file.
		expect( await anonymousFileStatus( third.url ) ).toBe( 200 );

		// Deleting the file in the Media Library clears the association.
		await patch( id, asset.id, {
			source_attachment_id: third.attachment_id,
		} );
		await wp( 'post', 'delete', String( third.attachment_id ), '--force' );
		const cleared = await ( await read( id, asset.id ) ).json();
		expect( cleared ).toMatchObject( {
			attachment_id: image.id,
			source_attachment_id: null,
			image_removed: false,
		} );

		// An SVG uploaded through the Media Library (#2734) is checked on
		// upload, and its stored bytes again when it is linked.
		const core = await upload(
			`core-${ Date.now() }.svg`,
			svg( '<rect/>' ),
			'image/svg+xml'
		);
		expect( core.res.status() ).toBe( 201 );
		const linked = await patch( id, asset.id, {
			source_attachment_id: core.body.id,
		} );
		expect( linked.status() ).toBe( 200 );
		expect( ( await linked.json() ).source ).toMatchObject( {
			attachment_id: core.body.id,
			available: true,
		} );
	} );

	test( 'save an SVG source with an embedded TrueType font', async () => {
		const { id } = await createEvent();
		// A minimal TrueType header (sfnt version 1.0, no tables).
		const ttf = Buffer.concat( [
			Buffer.from( [ 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ] ),
			Buffer.from( 'font-fixture-bytes' ),
		] ).toString( 'base64' );
		const withFont = ( src ) =>
			`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@font-face { font-family: "Brand"; src: ${ src }; } text { font-family: "Brand"; }</style><text y="5">Hi</text></svg>`;
		const uploadSource = async ( content ) => {
			const res = await api.post( `${ assetsPath( id ) }/sources`, {
				headers: adminHeaders,
				multipart: {
					file: {
						name: 'font.svg',
						mimeType: 'image/svg+xml',
						buffer: Buffer.from( content ),
					},
				},
			} );
			const body = await res.json();
			if ( res.ok() ) {
				attachmentIds.push( body.attachment_id );
			}
			return { res, body };
		};

		// Quoted and unquoted values are both accepted.
		const quoted = withFont(
			`url("data:font/ttf;base64,${ ttf }") format("truetype")`
		);
		const unquoted = withFont( `url(data:font/ttf;base64,${ ttf })` );
		const { res: savedRes, body: saved } = await uploadSource( quoted );
		expect( savedRes.status() ).toBe( 201 );
		expect( ( await uploadSource( unquoted ) ).res.status() ).toBe( 201 );

		const asset = await createOk( id, {
			label: 'Branded post',
			text: 'Hi',
			source_attachment_id: saved.attachment_id,
		} );
		const reopened = await ( await read( id, asset.id ) ).json();
		expect( reopened.source_attachment_id ).toBe( saved.attachment_id );

		// The download keeps the embedded font payload exactly (other
		// plugins' upload filters may re-serialize the surrounding XML).
		const download = await anon.get(
			`${ new URL( saved.url ).pathname }?nocache=${ Date.now() }`,
			{ headers: { 'Cache-Control': 'no-cache' } }
		);
		expect( download.status() ).toBe( 200 );
		expect( ( await download.body() ).toString() ).toContain(
			`url("data:font/ttf;base64,${ ttf }") format("truetype")`
		);

		// Other sources, and payloads that are not TrueType, are refused.
		const notFont = Buffer.from( 'not a font at all' ).toString( 'base64' );
		for ( const src of [
			'url("https://example.com/brand.ttf")',
			`url("data:font/ttf;base64,${ notFont }")`,
			'url("data:font/ttf;base64,@@@@")',
			`url("data:font/woff2;base64,${ ttf }")`,
			`url("data:font/otf;base64,${ ttf }")`,
		] ) {
			const refused = await uploadSource( withFont( src ) );
			expect( refused.res.status(), src ).toBe( 400 );
			expect( refused.body.code ).toBe( 'marketing_asset_source_unsafe' );
		}
		expect(
			( await ( await read( id, asset.id ) ).json() ).source_attachment_id
		).toBe( saved.attachment_id );
	} );

	test( 'a create retried with its request ID returns the saved asset', async () => {
		const { id } = await createEvent();
		const { id: otherId } = await createEvent( {
			startDate: '2035-10-04',
		} );
		const storedWith = async ( requestId ) =>
			Number(
				await evalJson(
					`global $wpdb; echo 'JSON:' . wp_json_encode( $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE request_uuid = %s', $wpdb->prefix . 'fair_events_marketing_assets', '${ requestId }' ) ) );`
				)
			);

		// The first response is lost; the retry gets the asset it saved,
		// unchanged, even when the retry's body differs.
		const requestId = randomUUID();
		const first = await createOk( id, {
			label: 'Poster',
			text: 'Version A',
			request_id: requestId,
		} );
		const retry = await create( id, {
			label: 'Poster',
			text: 'Changed meanwhile',
			request_id: requestId.toUpperCase(),
		} );
		expect( retry.status() ).toBe( 200 );
		const replayed = await retry.json();
		expect( replayed.id ).toBe( first.id );
		expect( replayed.text ).toBe( 'Version A' );
		expect( await storedWith( requestId ) ).toBe( 1 );

		// Overlapping attempts save one asset and all get it back.
		const concurrentId = randomUUID();
		const attempts = await Promise.all(
			[ 1, 2, 3 ].map( () =>
				create( id, {
					label: 'Poster',
					text: 'Version B',
					request_id: concurrentId,
				} )
			)
		);
		const bodies = await Promise.all(
			attempts.map( ( res ) => res.json() )
		);
		expect(
			attempts.map( ( res ) => res.status() ).sort(),
			JSON.stringify( bodies )
		).toEqual( [ 200, 200, 201 ] );
		expect( new Set( bodies.map( ( body ) => body.id ) ).size ).toBe( 1 );
		expect( await storedWith( concurrentId ) ).toBe( 1 );

		// A request ID belongs to its date: another date creates its own.
		const elsewhere = await createOk( otherId, {
			label: 'Poster',
			text: 'Other date',
			request_id: requestId,
		} );
		expect( elsewhere.id ).not.toBe( first.id );
		expect( elsewhere.event_date_id ).toBe( otherId );

		// Without permission a replay reveals nothing.
		const anonymousReplay = await anon.post( assetsPath( id ), {
			data: { label: 'Poster', text: 'x', request_id: requestId },
		} );
		expect( anonymousReplay.status() ).toBe( 401 );
		const editorReplay = await create(
			id,
			{ label: 'Poster', text: 'x', request_id: requestId },
			editorHeaders
		);
		expect( editorReplay.status() ).toBe( 403 );
		expect( await editorReplay.text() ).not.toContain( 'Version A' );

		const invalid = await create( id, {
			label: 'Poster',
			text: 'x',
			request_id: 'not-a-uuid',
		} );
		expect( invalid.status() ).toBe( 400 );
		expect( ( await invalid.json() ).data.details.request_id.code ).toBe(
			'marketing_asset_request_id_invalid'
		);

		// Creates without a request ID are unaffected.
		await createOk( id, { label: 'Story', text: 'One' } );
		await createOk( id, { label: 'Story', text: 'One' } );

		// The list filters by exact use case and names every use case.
		const filtered = await (
			await api.get( `${ assetsPath( id ) }?label=Poster`, {
				headers: adminHeaders,
			} )
		).json();
		expect( filtered.total ).toBe( 2 );
		expect(
			filtered.items.every( ( asset ) => asset.label === 'Poster' )
		).toBe( true );
		expect( filtered.labels ).toEqual( [ 'Poster', 'Story' ] );
		const prefix = await (
			await api.get( `${ assetsPath( id ) }?label=Post`, {
				headers: adminHeaders,
			} )
		).json();
		expect( prefix.total ).toBe( 0 );
	} );

	test( 'Studio writes keep their contract and are mirrored into the workflow (#2733)', async () => {
		const { id } = await createEvent( { startDate: '2035-10-05' } );
		const deliverables = async () => {
			const res = await api.get(
				`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`,
				{ headers: adminHeaders }
			);
			const body = await res.json();
			expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
			return body;
		};
		const { body: first } = await upload(
			'studio-a.png',
			png( 12, 12 ),
			'image/png'
		);
		const { body: second } = await upload(
			'studio-b.png',
			png( 14, 14 ),
			'image/png'
		);

		// Create, then a retry with the same request ID: one asset, the
		// stable ID, the same response shape, one deliverable.
		const requestId = randomUUID();
		const created = await createOk( id, {
			label: 'Instagram post',
			text: 'From Studio',
			attachment_id: first.id,
			request_id: requestId,
		} );
		const retry = await create( id, {
			label: 'Instagram post',
			text: 'From Studio',
			attachment_id: first.id,
			request_id: requestId,
		} );
		expect( retry.status() ).toBe( 200 );
		const replayed = await retry.json();
		expect( replayed ).toEqual( created );
		expect( Object.keys( created ).sort() ).toEqual(
			[
				'attachment_id',
				'created_at',
				'event_date_id',
				'id',
				'image',
				'image_removed',
				'in_review',
				'label',
				'member_ids',
				'members',
				'schedule_item',
				'schedule_item_id',
				'source',
				'source_attachment_id',
				'text',
				'text_format',
				'updated_at',
				'use_from',
				'use_to',
			].sort()
		);

		let view = await deliverables();
		expect( view.items ).toHaveLength( 1 );
		expect( view.counts ).toEqual( { production: 0, ready_to_publish: 1 } );
		const [ mirrored ] = view.items;
		expect( mirrored.legacy ).toEqual( {
			source: 'marketing',
			id: created.id,
		} );
		// A Studio create is public, so it is approved by its caller.
		expect( mirrored.publication ).toMatchObject( {
			text: 'From Studio',
			legacy_import: false,
		} );
		expect( mirrored.publication.approved_by ).not.toBeNull();
		expect( mirrored.publication.media[ 0 ].attachment_id ).toBe(
			first.id
		);

		// Read is unchanged.
		const read1 = await ( await read( id, created.id ) ).json();
		expect( read1.id ).toBe( created.id );
		expect( read1.text ).toBe( 'From Studio' );

		// Update text and image: the public item follows, as before.
		const updated = await patch( id, created.id, {
			text: 'Updated in Studio',
			attachment_id: second.id,
			use_from: '2035-10-01',
		} );
		expect( updated.status() ).toBe( 200 );
		expect( ( await updated.json() ).attachment_id ).toBe( second.id );
		view = await deliverables();
		expect( view.items ).toHaveLength( 1 );
		expect(
			view.items[ 0 ].alternatives[ 0 ].revisions.map( ( r ) => [
				r.number,
				r.media[ 0 ].attachment_id,
			] )
		).toEqual( [
			[ 1, first.id ],
			[ 2, second.id ],
		] );
		expect( view.items[ 0 ].publication ).toMatchObject( {
			text: 'Updated in Studio',
			use_from: '2035-10-01',
			source: { number: 2 },
		} );
		expect( view.counts ).toEqual( { production: 0, ready_to_publish: 1 } );

		// Delete keeps its response and removes the deliverable.
		const deleted = await api.delete(
			`${ assetsPath( id ) }/${ created.id }`,
			{ headers: adminHeaders }
		);
		expect( deleted.status() ).toBe( 200 );
		expect( ( await deleted.json() ).deleted ).toBe( true );
		view = await deliverables();
		expect( view.items ).toEqual( [] );
	} );

	test( 'saves, clears and validates usage dates (#2602)', async () => {
		const { id } = await createEvent();
		const fieldCode = async ( res, field ) =>
			( await res.json() ).data.details[ field ]?.code;

		// Omitted on create: both blank.
		const neither = await createOk( id, { label: 'None', text: 'Hi' } );
		expect( neither ).toMatchObject( { use_from: null, use_to: null } );

		// Both, either, and the same day twice.
		const both = await createOk( id, {
			label: 'Both',
			text: 'Hi',
			use_from: '2035-10-01',
			use_to: '2035-10-03',
		} );
		expect( both ).toMatchObject( {
			use_from: '2035-10-01',
			use_to: '2035-10-03',
		} );
		const onlyTo = await createOk( id, {
			label: 'To',
			text: 'Hi',
			use_to: '2035-10-03',
		} );
		expect( onlyTo ).toMatchObject( {
			use_from: null,
			use_to: '2035-10-03',
		} );
		const sameDay = await createOk( id, {
			label: 'Same',
			text: 'Hi',
			use_from: '2035-10-02',
			use_to: '2035-10-02',
		} );
		expect( sameDay.use_from ).toBe( sameDay.use_to );

		// Reread: stored as calendar days.
		const reread = await ( await read( id, both.id ) ).json();
		expect( reread ).toMatchObject( {
			use_from: '2035-10-01',
			use_to: '2035-10-03',
		} );

		// Omitted on update keeps both; each clears independently.
		const relabel = await patch( id, both.id, { label: 'Renamed' } );
		expect( await relabel.json() ).toMatchObject( {
			use_from: '2035-10-01',
			use_to: '2035-10-03',
		} );
		const clearFrom = await patch( id, both.id, { use_from: '' } );
		expect( await clearFrom.json() ).toMatchObject( {
			use_from: null,
			use_to: '2035-10-03',
		} );
		const clearTo = await patch( id, both.id, { use_to: null } );
		expect( await clearTo.json() ).toMatchObject( {
			use_from: null,
			use_to: null,
		} );

		// Invalid days.
		for ( const bad of [ '2035-02-30', '2035-13-01', '10/03/2035', 'x' ] ) {
			const res = await create( id, {
				label: 'Bad',
				text: 'Hi',
				use_from: bad,
			} );
			expect( res.status() ).toBe( 400 );
			expect( await fieldCode( res, 'use_from' ) ).toBe(
				'marketing_asset_use_from_invalid'
			);
		}
		const badTo = await create( id, {
			label: 'Bad',
			text: 'Hi',
			use_to: '2035-02-30',
		} );
		expect( badTo.status() ).toBe( 400 );
		expect( await fieldCode( badTo, 'use_to' ) ).toBe(
			'marketing_asset_use_to_invalid'
		);

		// Reversed ranges on create and on partial updates.
		const reversed = await create( id, {
			label: 'Rev',
			text: 'Hi',
			use_from: '2035-10-03',
			use_to: '2035-10-02',
		} );
		expect( reversed.status() ).toBe( 400 );
		expect( await fieldCode( reversed, 'use_to' ) ).toBe(
			'marketing_asset_use_range_invalid'
		);
		const lateFrom = await patch( id, sameDay.id, {
			use_from: '2035-10-03',
		} );
		expect( lateFrom.status() ).toBe( 400 );
		const earlyTo = await patch( id, sameDay.id, { use_to: '2035-10-01' } );
		expect( earlyTo.status() ).toBe( 400 );
		expect( await ( await read( id, sameDay.id ) ).json() ).toMatchObject( {
			use_from: '2035-10-02',
			use_to: '2035-10-02',
		} );
	} );

	test( 'paginates and deletes', async () => {
		const { id } = await createEvent();
		const ids = [];
		for ( let i = 0; i < 3; i++ ) {
			ids.push(
				( await createOk( id, { label: `L${ i }`, text: `T${ i }` } ) )
					.id
			);
		}
		const page = await api.get( `${ assetsPath( id ) }?per_page=2&page=2`, {
			headers: adminHeaders,
		} );
		const body = await page.json();
		expect( body ).toMatchObject( {
			total: 3,
			page: 2,
			per_page: 2,
			total_pages: 2,
		} );
		expect( body.items.map( ( a ) => a.id ) ).toEqual( [ ids[ 2 ] ] );
		expect( page.headers()[ 'x-wp-total' ] ).toBe( '3' );

		const del = await api.delete( `${ assetsPath( id ) }/${ ids[ 0 ] }`, {
			headers: adminHeaders,
		} );
		expect( ( await del.json() ).previous.label ).toBe( 'L0' );
		expect( ( await read( id, ids[ 0 ] ) ).status() ).toBe( 404 );
	} );

	test( 'the bundle off hides every route and keeps stored assets', async () => {
		const { id } = await createEvent();
		const asset = await createOk( id, {
			label: 'Kept',
			text: 'Still here',
		} );

		await setBundles( {
			'marketing-assets': false,
			'team-members': true,
		} );
		try {
			for ( const res of [
				await api.get( assetsPath( id ), { headers: adminHeaders } ),
				await api.get( `${ assetsPath( id ) }/options`, {
					headers: adminHeaders,
				} ),
				await create( id, { label: 'X', text: 'Y' } ),
				await read( id, asset.id ),
			] ) {
				expect( res.status() ).toBe( 404 );
				expect( ( await res.json() ).code ).toBe( 'rest_no_route' );
			}
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}

		const back = await ( await read( id, asset.id ) ).json();
		expect( back ).toMatchObject( { label: 'Kept', text: 'Still here' } );
	} );
} );
