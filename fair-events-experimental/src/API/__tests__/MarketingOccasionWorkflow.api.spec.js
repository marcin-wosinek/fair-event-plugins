/**
 * API tests for marketing occasions on Production and Ready to publish
 * (#2745).
 *
 * - An organizer makes a video with ordered stills, adds an alternative
 *   and a revision, asks an assigned member for feedback on one exact
 *   revision, and publishes it. The member reviews only that revision
 *   while signed in; a newer revision leaves the publication and the team
 *   page as approved.
 * - Access: unassigned, removed and signed-out users reach no production
 *   work or feedback; revoking a request ends its review at once; event
 *   and occasion IDs that coincide never cross over.
 * - The private image brief saves, reloads and clears for organizers,
 *   never for members or signed-out visitors.
 * - The migration imports image-only, text-only and mixed legacy assets
 *   into Ready to publish, survives an interruption after the Media
 *   Library copy without duplicates, keeps the legacy image link working,
 *   and runs with Team Members off.
 * - Deleting an occasion removes its workflow and requests and keeps the
 *   Media Library files.
 */
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
} from './helpers/marketing-fixtures.js';
import {
	createEventDate,
	createLinkedMember,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const PASSWORD = 'Test-password-2745!';
const OCCASIONS = '/wp-json/fair-events/v1/marketing-occasions';
const BRIEF = ( id ) =>
	`/wp-json/fair-events-experimental/v1/marketing-occasions/${ id }/image-brief`;
const work = ( id ) => `${ OCCASIONS }/${ id }/marketing-deliverables`;
const requests = ( id ) => `${ OCCASIONS }/${ id }/marketing-reviews`;
const review = ( id ) => `${ OCCASIONS }/${ id }/marketing-review`;

// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

test.describe( 'Marketing occasion workflow', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const occasionIds = [];
	const eventDateIds = [];
	const attachmentIds = [];
	const memberIds = [];
	const userIds = [];

	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};
	const createOccasion = async ( name, memberIdList = [] ) => {
		const body = await ok(
			await api.post( OCCASIONS, {
				headers: adminHeaders,
				data: { name, member_ids: memberIdList },
			} ),
			201
		);
		occasionIds.push( body.id );
		return body;
	};
	const upload = async ( name, bytes, type ) => {
		const body = await ok(
			await api.post( '/wp-json/wp/v2/media', {
				headers: {
					...adminHeaders,
					'Content-Type': type,
					'Content-Disposition': `attachment; filename="${ name }"`,
				},
				data: bytes,
			} ),
			201
		);
		attachmentIds.push( body.id );
		return body.id;
	};
	const collaborator = async ( name ) => {
		const user = await createSubscriber(
			'occasion-review',
			PASSWORD,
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
	const latestRevision = ( deliverable, alternative = 0 ) => {
		const revisions = deliverable.alternatives[ alternative ].revisions;
		return revisions[ revisions.length - 1 ];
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
			eventDateIds,
			attachmentIds,
			memberIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'publishes a reviewed occasion video with ordered stills', async () => {
		const maya = await collaborator( 'Maya' );
		const occasion = await createOccasion( 'Summer promotion', [
			maya.memberId,
		] );
		expect( occasion.workflow ).toBe( true );

		const video = await upload( 'teaser.mp4', MP4, 'video/mp4' );
		const still1 = await upload( 'still-1.png', png( 12, 8 ), 'image/png' );
		const still2 = await upload(
			'still-2.png',
			png( 12, 8, [ 10, 200, 10 ] ),
			'image/png'
		);
		const media = ( stills ) => [
			{ role: 'video', attachment_id: video },
			...stills.map( ( id ) => ( { role: 'still', attachment_id: id } ) ),
		];

		const created = await ok(
			await api.post( work( occasion.id ), {
				headers: adminHeaders,
				data: {
					kind: 'video',
					label: 'Teaser',
					text: 'Five summer workshops',
					media: media( [ still1, still2 ] ),
				},
			} ),
			201
		);
		const item = `${ work( occasion.id ) }/${ created.id }`;
		const withAlternative = await ok(
			await api.post( `${ item }/alternatives`, {
				headers: adminHeaders,
				data: {
					label: 'Short cut',
					text: 'Other cut',
					media: media( [ still2 ] ),
				},
			} ),
			201
		);
		expect( withAlternative.alternatives ).toHaveLength( 2 );
		const first = latestRevision( withAlternative ).id;
		const other = latestRevision( withAlternative, 1 ).id;

		// Ask Maya about the first revision only.
		const sent = await ok(
			await api.post( requests( occasion.id ), {
				headers: adminHeaders,
				data: {
					revision_ids: [ first ],
					member_ids: [ maya.memberId ],
				},
			} ),
			201
		);
		expect( sent.links ).toEqual( [] );
		expect( sent.review_url ).toContain(
			`fair_marketing_occasion_review=${ occasion.id }`
		);

		const scope = await ok(
			await api.get( review( occasion.id ), { headers: maya.headers } )
		);
		expect( scope.event ).toMatchObject( {
			occasion_id: occasion.id,
			title: 'Summer promotion',
		} );
		expect( scope.revisions.map( ( r ) => r.id ) ).toEqual( [ first ] );
		expect( scope.revisions[ 0 ].media.map( ( m ) => m.role ) ).toEqual( [
			'video',
			'still',
			'still',
		] );

		await ok(
			await api.post(
				`${ review( occasion.id ) }/revisions/${ first }/comments`,
				{
					headers: maya.headers,
					data: {
						body: 'Love the first still',
						submission_key: crypto.randomUUID(),
					},
				}
			),
			201
		);
		await ok(
			await api.put(
				`${ review( occasion.id ) }/revisions/${ first }/verdict`,
				{
					headers: maya.headers,
					data: { verdict: 'approve' },
				}
			)
		);
		// Revisions outside the request are not hers to review.
		const outside = await api.put(
			`${ review( occasion.id ) }/revisions/${ other }/verdict`,
			{ headers: maya.headers, data: { verdict: 'reject' } }
		);
		expect( outside.status() ).toBe( 404 );

		const published = await ok(
			await api.put( `${ item }/publication`, {
				headers: adminHeaders,
				data: { revision_id: first, text: 'Book your workshop' },
			} )
		);
		expect( published.publication.source.revision_id ).toBe( first );

		// A newer revision keeps the approved one published.
		await ok(
			await api.post(
				`${ item }/alternatives/${ withAlternative.alternatives[ 0 ].id }/revisions`,
				{
					headers: adminHeaders,
					data: {
						text: 'Draft 2',
						media: media( [ still2, still1 ] ),
					},
				}
			),
			201
		);
		const listed = await ok(
			await api.get( work( occasion.id ), { headers: adminHeaders } )
		);
		expect( listed.counts ).toEqual( {
			production: 1,
			ready_to_publish: 1,
		} );
		const reviewed = listed.items[ 0 ].alternatives[ 0 ].revisions[ 0 ];
		expect( reviewed.feedback.counts ).toEqual( { approve: 1, reject: 0 } );
		expect( reviewed.feedback.comments[ 0 ] ).toMatchObject( {
			body: 'Love the first still',
			author: 'Maya Production',
		} );

		const team = await ok(
			await api.get( `${ OCCASIONS }/${ occasion.id }`, {
				headers: maya.headers,
			} )
		);
		expect( team.workflow ).toBe( true );
		expect( team.assets ).toEqual( [] );
		expect( team.items ).toHaveLength( 1 );
		expect( team.items[ 0 ] ).toMatchObject( {
			kind: 'video',
			text: 'Book your workshop',
		} );
		expect( team.items[ 0 ].media.map( ( m ) => m.role ) ).toEqual( [
			'video',
			'still',
			'still',
		] );
		expect( team.items[ 0 ].media[ 1 ].url ).toContain( 'still-1' );
		expect( team.review_url ).toContain( String( occasion.id ) );
		// Drafts, briefs and review history stay out of the team view.
		expect( JSON.stringify( team ) ).not.toMatch(
			/Draft 2|Other cut|image_brief|Love the first still/
		);
	} );

	test( 'production work and feedback stay with organizers and requested members', async () => {
		const assigned = await collaborator( 'Assigned' );
		const unassigned = await collaborator( 'Unassigned' );
		const occasion = await createOccasion( 'Private launch', [
			assigned.memberId,
		] );
		const image = await upload( 'launch.png', png( 10, 10 ), 'image/png' );
		const created = await ok(
			await api.post( work( occasion.id ), {
				headers: adminHeaders,
				data: {
					kind: 'image',
					label: 'Poster',
					media: [ { role: 'image', attachment_id: image } ],
				},
			} ),
			201
		);
		const revision = latestRevision( created ).id;

		// Organizer-only routes.
		const organizerRoutes = [
			[ 'get', work( occasion.id ) ],
			[ 'get', `${ work( occasion.id ) }/options` ],
			[ 'get', requests( occasion.id ) ],
			[ 'get', BRIEF( occasion.id ) ],
		];
		for ( const [ method, path ] of organizerRoutes ) {
			expect( ( await anon[ method ]( path ) ).status(), path ).toBe(
				401
			);
			for ( const user of [ assigned, unassigned ] ) {
				expect(
					(
						await api[ method ]( path, { headers: user.headers } )
					).status(),
					path
				).toBe( 403 );
			}
		}

		// Assigned but not requested: the team page, no review.
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: assigned.headers,
				} )
			).status()
		).toBe( 403 );
		const view = await ok(
			await api.get( `${ OCCASIONS }/${ occasion.id }`, {
				headers: assigned.headers,
			} )
		);
		expect( view.review_url ).toBeNull();

		// Unassigned members cannot be asked.
		const refused = await api.post( requests( occasion.id ), {
			headers: adminHeaders,
			data: {
				revision_ids: [ revision ],
				member_ids: [ unassigned.memberId ],
			},
		} );
		expect( refused.status() ).toBe( 400 );

		const sent = await ok(
			await api.post( requests( occasion.id ), {
				headers: adminHeaders,
				data: {
					revision_ids: [ revision ],
					member_ids: [ assigned.memberId ],
				},
			} ),
			201
		);
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: assigned.headers,
				} )
			).status()
		).toBe( 200 );
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: unassigned.headers,
				} )
			).status()
		).toBe( 403 );
		expect( ( await anon.get( review( occasion.id ) ) ).status() ).toBe(
			401
		);

		// Removing the assignment ends the review at once.
		await ok(
			await api.put( `${ OCCASIONS }/${ occasion.id }`, {
				headers: adminHeaders,
				data: { member_ids: [] },
			} )
		);
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: assigned.headers,
				} )
			).status()
		).toBe( 403 );
		await ok(
			await api.put( `${ OCCASIONS }/${ occasion.id }`, {
				headers: adminHeaders,
				data: { member_ids: [ assigned.memberId ] },
			} )
		);
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: assigned.headers,
				} )
			).status()
		).toBe( 200 );

		// Revoking the request ends it too.
		const invitation = sent.review.invitations[ 0 ].id;
		await ok(
			await api.post(
				`${ requests( occasion.id ) }/invitations/${ invitation }/revoke`,
				{ headers: adminHeaders }
			)
		);
		expect(
			(
				await api.get( review( occasion.id ), {
					headers: assigned.headers,
				} )
			).status()
		).toBe( 403 );
	} );

	test( 'event and occasion IDs that coincide never cross over', async () => {
		// An occasion whose ID is also an event date's ID.
		const { id: eventDateId } = await createEventDate( api, eventDateIds );
		const probe = await createOccasion( 'Overlap probe' );
		const target = Math.max( eventDateId, probe.id ) + 1;
		const pair = await evalJson( `
			global $wpdb;
			$o = \\FairEventsExperimental\\Models\\MarketingOccasionRepository::occasions_table();
			$now = current_time( 'mysql', true );
			$wpdb->insert( $o, array( 'id' => ${ target }, 'name' => 'Overlap', 'workflow' => 1, 'created_at' => $now, 'updated_at' => $now ) );
			$d = $wpdb->prefix . 'fair_event_dates';
			$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $d, ${ eventDateId } ), ARRAY_A );
			unset( $row['id'] );
			$row['id'] = ${ target };
			$wpdb->insert( $d, $row );
			echo 'JSON:' . wp_json_encode( array( 'occasion' => $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE id = %d', $o, ${ target } ) ), 'event' => $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE id = %d', $d, ${ target } ) ) ) );
		` );
		expect( Number( pair.occasion ) ).toBe( target );
		expect( Number( pair.event ) ).toBe( target );
		occasionIds.push( target );
		eventDateIds.push( target );

		const image = await upload( 'overlap.png', png( 6, 6 ), 'image/png' );
		const eventItem = await ok(
			await api.post(
				`${ EVENT_DATES_PATH }/${ target }/marketing-deliverables`,
				{
					headers: adminHeaders,
					data: {
						kind: 'image',
						label: 'Event poster',
						media: [ { role: 'image', attachment_id: image } ],
					},
				}
			),
			201
		);

		// The occasion sees none of the event's work, and the reverse.
		const occasionWork = await ok(
			await api.get( work( target ), { headers: adminHeaders } )
		);
		expect( occasionWork.items ).toEqual( [] );
		expect(
			(
				await api.get( `${ work( target ) }/${ eventItem.id }`, {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );
		const occasionRevision = latestRevision( eventItem ).id;
		const crossed = await api.post( requests( target ), {
			headers: adminHeaders,
			data: { revision_ids: [ occasionRevision ], member_ids: [ 1 ] },
		} );
		expect( crossed.status() ).toBe( 400 );
		const eventRequests = await ok(
			await api.get(
				`${ EVENT_DATES_PATH }/${ target }/marketing-reviews`,
				{
					headers: adminHeaders,
				}
			)
		);
		const occasionRequests = await ok(
			await api.get( requests( target ), { headers: adminHeaders } )
		);
		expect( eventRequests.reviews ).toEqual( [] );
		expect( occasionRequests.reviews ).toEqual( [] );
	} );

	test( 'the image brief saves, reloads and clears for organizers only', async () => {
		const maya = await collaborator( 'Brief reader' );
		const occasion = await createOccasion( 'Brief', [ maya.memberId ] );

		expect(
			await ok(
				await api.get( BRIEF( occasion.id ), { headers: adminHeaders } )
			)
		).toMatchObject( { occasion_id: occasion.id, image_brief: '' } );

		const saved = await ok(
			await api.post( BRIEF( occasion.id ), {
				headers: adminHeaders,
				data: { image_brief: '  Orange palette.\r\nShow the date.  ' },
			} )
		);
		expect( saved.image_brief ).toBe( 'Orange palette.\nShow the date.' );

		expect(
			(
				await api.get( BRIEF( occasion.id ), { headers: maya.headers } )
			).status()
		).toBe( 403 );
		expect( ( await anon.get( BRIEF( occasion.id ) ) ).status() ).toBe(
			401
		);
		const tooLong = await api.post( BRIEF( occasion.id ), {
			headers: adminHeaders,
			data: { image_brief: 'x'.repeat( 10001 ) },
		} );
		expect( tooLong.status() ).toBe( 400 );

		await ok(
			await api.post( BRIEF( occasion.id ), {
				headers: adminHeaders,
				data: { image_brief: null },
			} )
		);
		expect(
			(
				await ok(
					await api.get( BRIEF( occasion.id ), {
						headers: adminHeaders,
					} )
				)
			).image_brief
		).toBe( '' );
		expect(
			(
				await api.get( BRIEF( 999999999 ), { headers: adminHeaders } )
			).status()
		).toBe( 404 );
	} );

	test( 'the migration imports legacy assets once, also after an interruption', async () => {
		const maya = await collaborator( 'Legacy reader' );
		const occasion = await createOccasion( 'Legacy summer', [
			maya.memberId,
		] );
		const bytes = png( 14, 9, [ 220, 120, 30 ] ).toString( 'base64' );

		// Back to the legacy editor with image-only, text-only and mixed
		// assets, then an import that fails after the Media Library copy.
		const interrupted = await evalJson( `
			use FairEventsExperimental\\Models\\MarketingOccasionRepository as O;
			use FairEventsExperimental\\Services\\MarketingWorkflow\\OccasionMigration as M;
			global $wpdb;
			$r = new O();
			$wpdb->update( O::occasions_table(), array( 'workflow' => 0 ), array( 'id' => ${ occasion.id } ) );
			$img = array( 'name' => 'legacy.png', 'mime' => 'image/png', 'bytes' => base64_decode( '${ bytes }' ) );
			$ids = array(
				$r->create_asset( ${ occasion.id }, array( 'label' => 'Image only', 'text' => '', 'text_format' => 'plain' ), $img ),
				$r->create_asset( ${ occasion.id }, array( 'label' => 'Text only', 'text' => '<p>Hello <strong>team</strong></p>', 'text_format' => 'html' ) ),
				$r->create_asset( ${ occasion.id }, array( 'label' => 'Mixed', 'text' => 'Caption', 'text_format' => 'plain' ), $img ),
			);
			$break = static function ( $q ) {
				return false !== strpos( $q, 'fair_events_marketing_publications' ) && 0 === stripos( ltrim( $q ), 'INSERT' ) ? 'SELECT broken_on_purpose FROM nowhere' : $q;
			};
			add_filter( 'query', $break );
			$result = ( new M() )->migrate_occasion( ${ occasion.id } );
			remove_filter( 'query', $break );
			$copies = get_posts( array( 'post_type' => 'attachment', 'post_status' => 'any', 'fields' => 'ids', 'posts_per_page' => -1, 'meta_key' => M::META_ASSET, 'meta_value' => $ids[0] ) );
			echo 'JSON:' . wp_json_encode( array(
				'assets' => $ids,
				'failed' => is_wp_error( $result ),
				'workflow' => $r->find( ${ occasion.id } )['workflow'],
				'deliverables' => count( ( new \\FairEventsExperimental\\Models\\MarketingWorkflowRepository() )->deliverables_for_owner( 'occasion', ${ occasion.id } ) ),
				'copies' => $copies,
			) );
		` );
		expect( interrupted.failed ).toBe( true );
		expect( interrupted.workflow ).toBe( false );
		expect( interrupted.deliverables ).toBe( 0 );
		expect( interrupted.copies ).toHaveLength( 1 );
		attachmentIds.push( ...interrupted.copies );
		const [ imageOnly, , mixed ] = interrupted.assets;

		// Still on the legacy page meanwhile: its assets and image read.
		const legacyImage = `${ OCCASIONS }/${ occasion.id }/assets/${ imageOnly }/image`;
		// This request retries the import on init.
		const before = await api.get( legacyImage, { headers: maya.headers } );
		expect( before.status() ).toBe( 200 );

		const after = await evalJson( `
			use FairEventsExperimental\\Services\\MarketingWorkflow\\OccasionMigration as M;
			$again = ( new M() )->maybe_migrate();
			$copies = array();
			foreach ( array( ${ imageOnly }, ${ mixed } ) as $asset ) {
				$copies[ $asset ] = get_posts( array( 'post_type' => 'attachment', 'post_status' => 'any', 'fields' => 'ids', 'posts_per_page' => -1, 'meta_key' => M::META_ASSET, 'meta_value' => $asset ) );
			}
			echo 'JSON:' . wp_json_encode( array( 'again' => $again, 'copies' => $copies ) );
		` );
		expect( after.again ).toBe( true );
		expect( after.copies[ imageOnly ] ).toEqual( interrupted.copies );
		expect( after.copies[ mixed ] ).toHaveLength( 1 );
		attachmentIds.push( ...after.copies[ mixed ] );

		const listed = await ok(
			await api.get( work( occasion.id ), { headers: adminHeaders } )
		);
		expect( listed.counts ).toEqual( {
			production: 0,
			ready_to_publish: 3,
		} );
		expect( listed.items.map( ( item ) => item.label ) ).toEqual( [
			'Image only',
			'Text only',
			'Mixed',
		] );
		for ( const item of listed.items ) {
			expect( item.legacy.source ).toBe( 'occasion' );
			expect( item.publication.legacy_import ).toBe( true );
			expect( item.publication.approved_by ).toBeNull();
		}
		expect( listed.items[ 1 ].publication.text_format ).toBe( 'html' );
		expect( listed.items[ 2 ].publication.text ).toBe( 'Caption' );

		// The team page shows them; the files are the same bytes.
		const team = await ok(
			await api.get( `${ OCCASIONS }/${ occasion.id }`, {
				headers: maya.headers,
			} )
		);
		expect( team.items.map( ( item ) => item.label ) ).toEqual( [
			'Image only',
			'Text only',
			'Mixed',
		] );
		const file = await anon.get( team.items[ 0 ].image.url );
		expect( Buffer.compare( await file.body(), await before.body() ) ).toBe(
			0
		);
		// The legacy image link keeps working under its access check.
		expect(
			( await api.get( legacyImage, { headers: maya.headers } ) ).status()
		).toBe( 200 );
		expect( ( await anon.get( legacyImage ) ).status() ).toBe( 401 );
		// Legacy writes are refused once the occasion moved.
		const write = await api.post(
			`${ OCCASIONS }/${ occasion.id }/assets`,
			{
				headers: adminHeaders,
				multipart: { label: 'Late', text: 'x' },
			}
		);
		expect( write.status() ).toBe( 409 );

		// Rerunning adds nothing.
		const rerun = await evalJson( `
			$m = new \\FairEventsExperimental\\Services\\MarketingWorkflow\\OccasionMigration();
			$r = $m->migrate_occasion( ${ occasion.id } );
			echo 'JSON:' . wp_json_encode( array( 'ok' => true === $r, 'count' => count( ( new \\FairEventsExperimental\\Models\\MarketingWorkflowRepository() )->deliverables_for_owner( 'occasion', ${ occasion.id } ) ) ) );
		` );
		expect( rerun ).toEqual( { ok: true, count: 3 } );
	} );

	test( 'with Team Members off the import runs and member access returns later', async () => {
		const maya = await collaborator( 'Returning' );
		const occasion = await createOccasion( 'Off and on', [
			maya.memberId,
		] );
		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		try {
			await evalJson( `
				global $wpdb;
				$r = new \\FairEventsExperimental\\Models\\MarketingOccasionRepository();
				$wpdb->update( $r::occasions_table(), array( 'workflow' => 0 ), array( 'id' => ${ occasion.id } ) );
				$r->create_asset( ${ occasion.id }, array( 'label' => 'Kept text', 'text' => 'Hello', 'text_format' => 'plain' ) );
				echo 'JSON:' . wp_json_encode( array( 'ok' => true ) );
			` );
			// This request imports it.
			const listed = await ok(
				await api.get( work( occasion.id ), { headers: adminHeaders } )
			);
			expect( listed.items.map( ( i ) => i.label ) ).toEqual( [
				'Kept text',
			] );
			await ok(
				await api.post( BRIEF( occasion.id ), {
					headers: adminHeaders,
					data: { image_brief: 'Off brief' },
				} )
			);
			expect(
				(
					await api.get( `${ OCCASIONS }/${ occasion.id }`, {
						headers: maya.headers,
					} )
				).status()
			).toBe( 403 );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}
		const team = await ok(
			await api.get( `${ OCCASIONS }/${ occasion.id }`, {
				headers: maya.headers,
			} )
		);
		expect( team.items.map( ( i ) => i.label ) ).toEqual( [ 'Kept text' ] );
	} );

	test( 'deleting an occasion removes its work and keeps the files', async () => {
		const maya = await collaborator( 'Leaving' );
		const occasion = await createOccasion( 'Short lived', [
			maya.memberId,
		] );
		const image = await upload( 'kept.png', png( 7, 7 ), 'image/png' );
		const created = await ok(
			await api.post( work( occasion.id ), {
				headers: adminHeaders,
				data: {
					kind: 'image',
					label: 'Kept file',
					media: [ { role: 'image', attachment_id: image } ],
				},
			} ),
			201
		);
		await ok(
			await api.post( requests( occasion.id ), {
				headers: adminHeaders,
				data: {
					revision_ids: [ latestRevision( created ).id ],
					member_ids: [ maya.memberId ],
				},
			} ),
			201
		);
		await ok(
			await api.delete( `${ OCCASIONS }/${ occasion.id }`, {
				headers: adminHeaders,
			} )
		);
		const left = await evalJson( `
			global $wpdb;
			$w = new \\FairEventsExperimental\\Models\\MarketingWorkflowRepository();
			$reviews = $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE owner_type = 'occasion' AND event_date_id = %d", $wpdb->prefix . 'fair_events_marketing_reviews', ${ occasion.id } ) );
			echo 'JSON:' . wp_json_encode( array( 'deliverables' => count( $w->deliverables_for_owner( 'occasion', ${ occasion.id } ) ), 'reviews' => (int) $reviews, 'file' => (bool) get_post( ${ image } ) ) );
		` );
		expect( left ).toEqual( { deliverables: 0, reviews: 0, file: true } );
	} );
} );
