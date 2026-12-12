import {
	canAddStill,
	errorText,
	formatBytes,
	linkableVersions,
	ofKind,
	rememberUpload,
	reviewItems,
	reviewsPath,
	verdictCounts,
	verdictsOf,
} from '../productionModel.js';

describe( 'production tab model', () => {
	it( 'groups verdicts by still or revision and counts them', () => {
		const asset = {
			verdicts: [
				{ revision_id: 20, member_id: 1, verdict: 'approve' },
				{ revision_id: 20, member_id: 2, verdict: 'reject' },
				{ revision_id: 21, member_id: 1, verdict: 'approve' },
			],
		};
		expect( verdictsOf( asset, { id: 20 } ) ).toHaveLength( 2 );
		expect( verdictsOf( asset, { id: 22 } ) ).toEqual( [] );
		expect(
			verdictsOf( { verdicts: [ { revision_id: null } ] }, null )
		).toHaveLength( 1 );
		expect( verdictCounts( verdictsOf( asset, { id: 20 } ) ) ).toEqual( {
			approve: 1,
			reject: 1,
		} );
		expect( verdictCounts( undefined ) ).toEqual( {
			approve: 0,
			reject: 0,
		} );
	} );

	it( 'splits assets by kind', () => {
		const assets = [ { kind: 'video' }, { kind: 'still' } ];
		expect( ofKind( assets, 'video' ) ).toHaveLength( 1 );
		expect( ofKind( undefined, 'still' ) ).toEqual( [] );
	} );

	it( 'offers marketing versions with files that are not yet stills', () => {
		const versions = [
			{ id: 1, attachment_id: 10 },
			{ id: 2, source_attachment_id: 11 },
			{ id: 3 },
			{ id: 4, attachment_id: 12 },
		];
		const assets = [ { marketing_asset_id: 4 } ];
		expect(
			linkableVersions( versions, assets ).map( ( v ) => v.id )
		).toEqual( [ 1, 2 ] );
	} );

	it( 'needs a name and a PNG or an SVG to add a still', () => {
		expect( canAddStill( { title: ' ', png: {}, svg: null } ) ).toBe(
			false
		);
		expect( canAddStill( { title: 'Poster', png: null, svg: null } ) ).toBe(
			false
		);
		expect( canAddStill( { title: 'Poster', png: null, svg: {} } ) ).toBe(
			true
		);
	} );

	it( 'remembers uploads so a retry does not repeat them', () => {
		expect( rememberUpload( { png: 1 }, 'svg', 2 ) ).toEqual( {
			png: 1,
			svg: 2,
		} );
	} );

	it( 'prefers per-field errors, then the message, then the fallback', () => {
		expect(
			errorText( { data: { errors: { a: 'One.', b: 'Two.' } } }, 'x' )
		).toBe( 'One. Two.' );
		expect( errorText( { message: 'Too big' }, 'x' ) ).toBe( 'Too big' );
		expect( errorText( null, 'Fallback' ) ).toBe( 'Fallback' );
	} );

	it( 'formats sizes', () => {
		expect( formatBytes( 64 * 1024 * 1024 ) ).toBe( '64 MB' );
		expect( formatBytes( 2048 ) ).toBe( '2 KB' );
		expect( formatBytes( 0 ) ).toBe( '' );
	} );

	it( 'lists the video and stills a review request can include', () => {
		const assets = [
			{ id: 1, kind: 'video', title: 'Final', image: null },
			{
				id: 2,
				kind: 'still',
				title: 'Poster',
				image: { available: true, url: 'http://x/p.png' },
			},
			{
				id: 3,
				kind: 'still',
				title: 'Gone',
				image: { available: false, url: null },
			},
		];
		expect( reviewItems( assets ) ).toEqual( [
			{ id: 1, label: 'Final', thumb: null },
			{ id: 2, label: 'Poster', thumb: 'http://x/p.png' },
			{ id: 3, label: 'Gone', thumb: null },
		] );
		expect( reviewItems( undefined ) ).toEqual( [] );
		expect( reviewsPath( 5 ) ).toBe(
			'/fair-events/v1/event-dates/5/production-reviews'
		);
	} );
} );
