/**
 * Tests for the Marketing tab's editor model (#2396).
 */
import {
	emptyForm,
	formFromAsset,
	hasMeaningfulText,
	isFormDirty,
	publicationNeeds,
	saveBlocker,
	toPayload,
} from '../assetsModel.js';

const messages = {
	label: 'label',
	content: 'content',
	image: 'image',
	tooLong: 'long',
};

describe( 'hasMeaningfulText', () => {
	it( 'ignores whitespace, separators and formatting characters', () => {
		expect( hasMeaningfulText( ' \n\t ​ ' ) ).toBe( false );
		expect( hasMeaningfulText( '' ) ).toBe( false );
		expect( hasMeaningfulText( ' 🎉 ' ) ).toBe( true );
		expect( hasMeaningfulText( '\n  ż' ) ).toBe( true );
	} );
} );

describe( 'saveBlocker', () => {
	it( 'requires a label, then text or a usable image', () => {
		const form = emptyForm();
		expect( saveBlocker( form, messages ) ).toBe( 'label' );
		expect( saveBlocker( { ...form, label: 'Post' }, messages ) ).toBe(
			'content'
		);
		expect(
			saveBlocker( { ...form, label: 'Post', text: 'Hi' }, messages )
		).toBe( '' );
		expect(
			saveBlocker(
				{
					...form,
					label: 'Post',
					image: { attachment_id: 1, available: true },
				},
				messages
			)
		).toBe( '' );
		expect(
			saveBlocker(
				{
					...form,
					label: 'Post',
					text: 'Hi',
					image: { attachment_id: 1, available: false },
				},
				messages
			)
		).toBe( 'image' );
	} );

	it( 'counts characters, not UTF-16 units, against the limits', () => {
		const form = { ...emptyForm(), label: 'P', text: '🎉🎉' };
		expect( saveBlocker( form, messages, { maxText: 2 } ) ).toBe( '' );
		expect( saveBlocker( form, messages, { maxText: 1 } ) ).toBe( 'long' );
	} );
} );

describe( 'toPayload', () => {
	const original = {
		label: 'Post',
		text: 'A\r\nB',
		image: { attachment_id: 5 },
		memberIds: [ 2, 3 ],
		scheduleItemId: 31,
	};

	it( 'sends every field on create', () => {
		expect( toPayload( original ) ).toEqual( {
			label: 'Post',
			text: 'A\r\nB',
			attachment_id: 5,
			source_attachment_id: null,
			member_ids: [ 2, 3 ],
			schedule_item_id: 31,
			use_from: null,
			use_to: null,
		} );
	} );

	it( 'sends only changed fields on update, null to clear', () => {
		const form = {
			...original,
			memberIds: [ 3, 2 ],
			image: null,
			scheduleItemId: null,
		};
		expect( isFormDirty( form, original ) ).toBe( true );
		expect( toPayload( form, original ) ).toEqual( {
			attachment_id: null,
			schedule_item_id: null,
		} );
		expect(
			isFormDirty( { ...original, memberIds: [ 3, 2 ] }, original )
		).toBe( false );
	} );
} );

describe( 'SVG source (#2599)', () => {
	const original = {
		label: 'Post',
		text: 'Hi',
		image: { attachment_id: 5, available: true },
		source: { attachment_id: 8, available: true },
		memberIds: [],
		scheduleItemId: null,
	};

	it( 'sends only the source when replaced or removed, keeping the image', () => {
		const replaced = {
			...original,
			source: { attachment_id: 9, available: true },
		};
		expect( isFormDirty( replaced, original ) ).toBe( true );
		expect( toPayload( replaced, original ) ).toEqual( {
			source_attachment_id: 9,
		} );
		expect( toPayload( { ...original, source: null }, original ) ).toEqual(
			{
				source_attachment_id: null,
			}
		);
		expect( toPayload( { ...original }, original ) ).toEqual( {} );
	} );

	it( 'blocks saving an unusable source', () => {
		const form = {
			...original,
			source: { attachment_id: 9, available: false },
		};
		expect( saveBlocker( form, { ...messages, source: 'source' } ) ).toBe(
			'source'
		);
	} );
} );

describe( 'member name publication (#2430)', () => {
	const stored = formFromAsset( {
		label: 'Post',
		text: 'Hi',
		member_ids: [ 2, 3 ],
		schedule_item_id: null,
	} );
	const linked = [
		{ id: 2, public: true },
		{ id: 3, public: false },
	];

	it( 'tells added members from stored members not yet public', () => {
		const form = { ...stored, memberIds: [ 2, 3, 4 ] };
		expect( publicationNeeds( form, stored, linked ) ).toEqual( {
			added: [ 4 ],
			unpublished: [ 3 ],
		} );
		expect(
			publicationNeeds( { ...emptyForm(), memberIds: [ 5 ] }, null )
		).toEqual( {
			added: [ 5 ],
			unpublished: [],
		} );
	} );

	it( 'blocks a save that adds members until names are confirmed', () => {
		const form = { ...stored, memberIds: [ 2, 4 ] };
		const needs = publicationNeeds( form, stored, linked );
		const withMessage = { ...messages, publication: 'publication' };
		expect( saveBlocker( form, withMessage, {}, needs ) ).toBe(
			'publication'
		);
		expect(
			saveBlocker(
				{ ...form, publishMemberNames: true },
				withMessage,
				{},
				needs
			)
		).toBe( '' );
		// Members not yet public don't block other edits.
		const kept = { ...stored, text: 'Edited' };
		expect(
			saveBlocker(
				kept,
				withMessage,
				{},
				publicationNeeds( kept, stored, linked )
			)
		).toBe( '' );
	} );

	it( 'sends the member list with the confirmation', () => {
		expect(
			toPayload( { ...stored, publishMemberNames: true }, stored )
		).toEqual( { member_ids: [ 2, 3 ], publish_member_names: true } );
		expect( toPayload( { ...stored, text: 'Edited' }, stored ) ).toEqual( {
			text: 'Edited',
		} );
		expect(
			isFormDirty( { ...stored, publishMemberNames: true }, stored )
		).toBe( true );
		expect(
			toPayload( {
				...emptyForm(),
				label: 'L',
				memberIds: [ 2 ],
				publishMemberNames: true,
			} )
		).toMatchObject( { member_ids: [ 2 ], publish_member_names: true } );
	} );
} );

describe( 'usage dates (#2602)', () => {
	const stored = formFromAsset( {
		label: 'Post',
		text: 'Hi',
		use_from: '2035-10-01',
		use_to: '2035-10-03',
	} );

	it( 'hydrates saved days and blanks', () => {
		expect( stored ).toMatchObject( {
			useFrom: '2035-10-01',
			useTo: '2035-10-03',
		} );
		expect( formFromAsset( { label: 'x' } ) ).toMatchObject( {
			useFrom: '',
			useTo: '',
		} );
		expect( emptyForm() ).toMatchObject( { useFrom: '', useTo: '' } );
	} );

	it( 'sends only the edited or cleared day, null to clear', () => {
		expect( toPayload( stored, stored ) ).toEqual( {} );
		expect( toPayload( { ...stored, useFrom: '' }, stored ) ).toEqual( {
			use_from: null,
		} );
		expect(
			toPayload( { ...stored, useTo: '2035-10-05' }, stored )
		).toEqual( { use_to: '2035-10-05' } );
		expect( isFormDirty( { ...stored, useTo: '' }, stored ) ).toBe( true );
		expect( toPayload( emptyForm() ) ).toMatchObject( {
			use_from: null,
			use_to: null,
		} );
	} );

	it( 'accepts equal days and blocks a range that ends first', () => {
		const form = { ...stored, useFrom: '2035-10-03' };
		expect( saveBlocker( form, { ...messages, range: 'range' } ) ).toBe(
			''
		);
		expect(
			saveBlocker(
				{ ...form, useTo: '2035-10-02' },
				{ ...messages, range: 'range' }
			)
		).toBe( 'range' );
		expect(
			saveBlocker(
				{ ...form, useFrom: '' },
				{ ...messages, range: 'range' }
			)
		).toBe( '' );
	} );
} );
