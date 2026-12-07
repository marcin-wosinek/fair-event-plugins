import {
	canAddStill,
	errorText,
	formatBytes,
	linkableVersions,
	ofKind,
	rememberUpload,
} from '../productionModel.js';

describe( 'production tab model', () => {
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
} );
