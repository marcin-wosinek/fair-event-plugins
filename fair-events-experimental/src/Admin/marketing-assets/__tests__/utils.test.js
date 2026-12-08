/**
 * @jest-environment jsdom
 *
 * Tests for the Marketing Assets admin helpers (#2719): what makes an asset
 * form saveable, what counts as unsaved, the multipart body that carries a
 * replacement image with the asset's fields, and the image limit.
 */
import {
	blockedReason,
	emptyForm,
	formFromAsset,
	imageProblem,
	isDirty,
	occasionUrl,
} from '../utils.js';
import { assetBody } from '../api.js';

const stored = {
	id: 3,
	label: 'Banner',
	text: '',
	text_format: 'plain',
	image: { name: 'banner.png', mime: 'image/png', size: 10 },
};

describe( 'blockedReason', () => {
	it( 'requires a label', () => {
		expect( blockedReason( { ...emptyForm(), text: 'Hi' }, null ) ).toBe(
			'label'
		);
	} );

	it( 'requires text or an image', () => {
		expect( blockedReason( { ...emptyForm(), label: 'A' }, null ) ).toBe(
			'content'
		);
		expect(
			blockedReason(
				{
					...emptyForm(),
					label: 'A',
					text: '<p><br></p>',
					textFormat: 'html',
				},
				null
			)
		).toBe( 'content' );
		expect(
			blockedReason( { ...emptyForm(), label: 'A', text: 'Hi' }, null )
		).toBe( '' );
	} );

	it( 'accepts a stored image unless it is being removed', () => {
		const form = formFromAsset( stored );
		expect( blockedReason( form, stored ) ).toBe( '' );
		expect( blockedReason( { ...form, removeImage: true }, stored ) ).toBe(
			'content'
		);
	} );
} );

describe( 'isDirty', () => {
	it( 'compares with the stored asset', () => {
		const form = formFromAsset( stored );
		expect( isDirty( form, stored ) ).toBe( false );
		expect( isDirty( { ...form, label: 'Other' }, stored ) ).toBe( true );
		expect( isDirty( { ...form, removeImage: true }, stored ) ).toBe(
			true
		);
		expect( isDirty( emptyForm(), null ) ).toBe( false );
	} );
} );

describe( 'assetBody', () => {
	it( 'sends the replacement image with the fields', () => {
		const file = new window.File( [ 'x' ], 'a.png', { type: 'image/png' } );
		const body = assetBody( {
			...emptyForm(),
			label: 'L',
			imageFile: file,
		} );
		expect( body.get( 'label' ) ).toBe( 'L' );
		expect( body.get( 'image' ).name ).toBe( 'a.png' );
		expect( body.has( 'remove_image' ) ).toBe( false );
	} );

	it( 'asks to remove the image only without a replacement', () => {
		expect(
			assetBody( { ...emptyForm(), label: 'L', removeImage: true } ).get(
				'remove_image'
			)
		).toBe( '1' );
	} );
} );

describe( 'imageProblem', () => {
	const types = [ 'image/png' ];

	it( 'refuses other types and files over the limit', () => {
		expect(
			imageProblem( { type: 'image/svg+xml', size: 1 }, 10, types )
		).toBe( 'type' );
		expect(
			imageProblem( { type: 'image/png', size: 11 }, 10, types )
		).toBe( 'size' );
		expect(
			imageProblem( { type: 'image/png', size: 10 }, 10, types )
		).toBe( '' );
	} );
} );

describe( 'occasionUrl', () => {
	it( 'appends the occasion to the home URL', () => {
		expect( occasionUrl( 'https://x.test/', 'q', 4 ) ).toBe(
			'https://x.test/?q=4'
		);
		expect( occasionUrl( 'https://x.test/?a=1', 'q', 4 ) ).toBe(
			'https://x.test/?a=1&q=4'
		);
	} );
} );
