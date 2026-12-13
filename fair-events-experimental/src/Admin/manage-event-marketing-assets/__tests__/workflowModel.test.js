/**
 * Tests for the Marketing tab's workflow model (#2733): phases, revision
 * order, frame and still ordering, payloads, save blockers, publish forms
 * and restoring a parked editor.
 */
import {
	KIND_FRAMES,
	KIND_IMAGE,
	KIND_VIDEO,
	addFiles,
	allRevisions,
	choosePublishRevision,
	detailsFormFor,
	detailsPayload,
	emptyWorkForm,
	fileFromAttachment,
	inProduction,
	mediaPayload,
	moveFile,
	newerRevisions,
	publishBlocker,
	publishFormFor,
	readyToPublish,
	restoreEditor,
	workBlocker,
	workFormFor,
	workPayload,
} from '../workflowModel.js';

const png = ( id ) => ( {
	id,
	mime: 'image/png',
	url: `/f${ id }.png`,
	filename: `f${ id }.png`,
} );
const mp4 = ( id ) => ( {
	id,
	mime: 'video/mp4',
	url: `/v${ id }.mp4`,
	filename: `v${ id }.mp4`,
} );

const revision = ( id, number, overrides = {} ) => ( {
	id,
	number,
	text: `Text ${ id }`,
	text_format: 'plain',
	media: [
		{
			role: 'image',
			position: 0,
			attachment_id: 100 + id,
			file: {
				available: true,
				url: `/r${ id }.png`,
				mime_type: 'image/png',
			},
			source_attachment_id: null,
			source: null,
		},
	],
	feedback: { comments: [], verdicts: [], counts: { approve: 0, reject: 0 } },
	created_at: '2026-12-01T10:00:00Z',
	...overrides,
} );

const deliverable = ( overrides = {} ) => ( {
	id: 5,
	kind: KIND_IMAGE,
	label: 'Instagram story – early bird',
	format: 'instagram-story',
	members: [],
	schedule_item_id: null,
	phases: { production: true, ready_to_publish: false },
	alternatives: [
		{
			id: 1,
			label: '',
			revisions: [ revision( 10, 1 ), revision( 12, 2 ) ],
		},
		{ id: 2, label: 'Dark', revisions: [ revision( 11, 1 ) ] },
	],
	publication: null,
	...overrides,
} );

const messages = {
	label: 'label',
	format: 'format',
	files: 'files',
	problem: 'problem',
	tooLong: 'tooLong',
	same: 'same',
};

describe( 'phases', () => {
	it( 'puts one deliverable in both phases', () => {
		const both = deliverable( {
			phases: { production: true, ready_to_publish: true },
			publication: { source: { revision_id: 10 } },
		} );
		const draftOnly = deliverable( { id: 6 } );
		const readyOnly = deliverable( {
			id: 7,
			phases: { production: false, ready_to_publish: true },
			publication: { source: { revision_id: 12 } },
		} );
		const items = [ both, draftOnly, readyOnly ];
		expect( inProduction( items ).map( ( d ) => d.id ) ).toEqual( [
			5, 6,
		] );
		expect( readyToPublish( items ).map( ( d ) => d.id ) ).toEqual( [
			5, 7,
		] );
	} );
} );

describe( 'revisions', () => {
	it( 'lists every revision newest first with its alternative', () => {
		expect(
			allRevisions( deliverable() ).map( ( entry ) => [
				entry.revision.id,
				entry.alternativeIndex,
			] )
		).toEqual( [
			[ 12, 0 ],
			[ 11, 1 ],
			[ 10, 0 ],
		] );
	} );

	it( 'finds revisions saved after the approved one', () => {
		const item = deliverable( {
			publication: { source: { revision_id: 10 } },
		} );
		expect( newerRevisions( item ).map( ( e ) => e.revision.id ) ).toEqual(
			[ 12, 11 ]
		);
		expect( newerRevisions( deliverable() ) ).toEqual( [] );
	} );
} );

describe( 'files', () => {
	it( 'reorders frames and keeps stills after the video', () => {
		let files = addFiles(
			[],
			'frame',
			[ png( 1 ), png( 2 ), png( 3 ) ].map( ( a ) =>
				fileFromAttachment( a, 'frame' )
			)
		);
		files = moveFile( files, files[ 0 ].key, 1 );
		expect(
			mediaPayload( files, KIND_FRAMES ).map( ( m ) => m.attachment_id )
		).toEqual( [ 2, 1, 3 ] );
		// Moving past the end changes nothing.
		expect( moveFile( files, files[ 2 ].key, 1 ) ).toBe( files );

		let video = addFiles(
			[],
			'still',
			[ png( 7 ), png( 8 ) ].map( ( a ) =>
				fileFromAttachment( a, 'still' )
			)
		);
		video = addFiles( video, 'video', [
			fileFromAttachment( mp4( 9 ), 'video' ),
		] );
		expect( mediaPayload( video, KIND_VIDEO ) ).toEqual( [
			{ role: 'video', attachment_id: 9, source_attachment_id: null },
			{ role: 'still', attachment_id: 7, source_attachment_id: null },
			{ role: 'still', attachment_id: 8, source_attachment_id: null },
		] );
	} );

	it( 'replaces the one image instead of adding a second', () => {
		const first = addFiles( [], 'image', [
			fileFromAttachment( png( 1 ), 'image' ),
		] );
		const second = addFiles( first, 'image', [
			fileFromAttachment( png( 2 ), 'image' ),
		] );
		expect( second.map( ( f ) => f.attachmentId ) ).toEqual( [ 2 ] );
	} );

	it( 'marks a file of the wrong type as unusable', () => {
		expect(
			fileFromAttachment( { id: 3, mime: 'image/gif' }, 'image' )
				.available
		).toBe( false );
		expect( fileFromAttachment( mp4( 3 ), 'image' ).available ).toBe(
			false
		);
		expect( fileFromAttachment( mp4( 3 ), 'video' ).available ).toBe(
			true
		);
	} );
} );

describe( 'workBlocker', () => {
	it( 'explains what a create needs, in order', () => {
		const form = emptyWorkForm( KIND_FRAMES );
		expect( workBlocker( form, form, 'create', messages ) ).toBe( 'label' );
		const named = { ...form, label: 'Carousel', format: 'Instagram Story' };
		expect( workBlocker( named, form, 'create', messages ) ).toBe(
			'format'
		);
		const formatted = { ...named, format: 'instagram-carousel' };
		expect( workBlocker( formatted, form, 'create', messages ) ).toBe(
			'files'
		);
		const withFiles = {
			...formatted,
			files: [ fileFromAttachment( png( 1 ), 'frame' ) ],
		};
		expect( workBlocker( withFiles, form, 'create', messages ) ).toBe( '' );
		const bad = {
			...withFiles,
			files: [
				fileFromAttachment( { id: 2, mime: 'image/gif' }, 'frame' ),
			],
		};
		expect( workBlocker( bad, form, 'create', messages ) ).toBe(
			'problem'
		);
	} );

	it( 'refuses a revision with the same files, order and text', () => {
		const item = deliverable();
		const form = workFormFor( item, item.alternatives[ 0 ] );
		expect( workBlocker( form, form, 'revision', messages ) ).toBe(
			'same'
		);
		expect(
			workBlocker( { ...form, text: 'New' }, form, 'revision', messages )
		).toBe( '' );
	} );

	it( 'sends kind, name and format only on create', () => {
		const form = {
			...emptyWorkForm( KIND_IMAGE ),
			label: 'Poster',
			alternativeLabel: 'Light',
			files: [ fileFromAttachment( png( 4 ), 'image' ) ],
		};
		expect( workPayload( form, 'create' ) ).toEqual( {
			kind: 'image',
			label: 'Poster',
			alternative_label: 'Light',
			media: [
				{ role: 'image', attachment_id: 4, source_attachment_id: null },
			],
			text: '',
			text_format: 'plain',
		} );
		expect(
			workPayload( { ...form, alternativeLabel: ' ' }, 'alternative' )
				.alternative_label
		).toBe( '' );
		expect( workPayload( form, 'revision' ) ).toEqual( {
			media: [
				{ role: 'image', attachment_id: 4, source_attachment_id: null },
			],
			text: '',
			text_format: 'plain',
		} );
	} );
} );

describe( 'publish form', () => {
	it( 'starts from the revision text, or the approved text for the approved revision', () => {
		const item = deliverable( {
			publication: {
				source: { revision_id: 10 },
				text: 'Approved words',
				text_format: 'plain',
				use_from: '2026-12-20',
				use_to: null,
			},
		} );
		expect( publishFormFor( item, 10 ) ).toEqual( {
			revisionId: 10,
			text: 'Approved words',
			textFormat: 'plain',
			useFrom: '2026-12-20',
			useTo: '',
		} );
		expect( publishFormFor( item, 12 ).text ).toBe( 'Text 12' );
	} );

	it( 'keeps edited text when another revision is chosen', () => {
		const item = deliverable();
		const form = publishFormFor( item, 12 );
		expect( choosePublishRevision( form, item, 11 ).text ).toBe(
			'Text 11'
		);
		const edited = { ...form, text: 'My words' };
		expect( choosePublishRevision( edited, item, 11 ).text ).toBe(
			'My words'
		);
	} );

	it( 'needs text when the revision lost its files, and a valid range', () => {
		const lost = revision( 20, 1, {
			text: '',
			media: [ { role: 'image', file: { available: false } } ],
		} );
		const item = deliverable( {
			alternatives: [ { id: 1, revisions: [ lost ] } ],
		} );
		const msgs = {
			revision: 'revision',
			range: 'range',
			content: 'content',
			tooLong: 'tooLong',
		};
		const form = publishFormFor( item, 20 );
		expect( publishBlocker( form, item, msgs ) ).toBe( 'content' );
		expect( publishBlocker( { ...form, text: 'Words' }, item, msgs ) ).toBe(
			''
		);
		expect(
			publishBlocker(
				{
					...form,
					text: 'Words',
					useFrom: '2026-12-10',
					useTo: '2026-12-09',
				},
				item,
				msgs
			)
		).toBe( 'range' );
		expect(
			publishBlocker( { ...form, revisionId: 999 }, item, msgs )
		).toBe( 'revision' );
	} );
} );

describe( 'details', () => {
	it( 'sends only what changed, and the members with a name confirmation', () => {
		const item = deliverable( {
			members: [ { id: 2, name: 'Ana Ruiz', public: true } ],
		} );
		const original = detailsFormFor( item );
		expect(
			detailsPayload(
				{ ...original, format: 'whatsapp-status' },
				original
			)
		).toEqual( {
			format: 'whatsapp-status',
		} );
		expect(
			detailsPayload(
				{ ...original, memberIds: [ 2, 3 ], publishMemberNames: true },
				original
			)
		).toEqual( { member_ids: [ 2, 3 ], publish_member_names: true } );
	} );
} );

describe( 'restoreEditor', () => {
	it( 'drops an editor whose deliverable or alternative is gone', () => {
		const items = [ deliverable() ];
		const parked = {
			mode: 'revision',
			deliverableId: 5,
			alternativeId: 2,
			form: {},
			original: {},
		};
		expect( restoreEditor( parked, items ) ).toBe( parked );
		expect(
			restoreEditor( { ...parked, alternativeId: 99 }, items )
		).toBeNull();
		expect(
			restoreEditor( { ...parked, deliverableId: 99 }, items )
		).toBeNull();
		const create = { mode: 'create', form: {}, original: {} };
		expect( restoreEditor( create, [] ) ).toBe( create );
		expect( restoreEditor( undefined, items ) ).toBeNull();
	} );
} );
