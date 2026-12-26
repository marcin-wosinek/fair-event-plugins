/**
 * @jest-environment jsdom
 */
// The real parser and serializer, with small stand-ins for the block types:
// mocking them would hide lost attributes and children.
import {
	createBlock,
	getBlockTypes,
	registerBlockType,
	serialize,
	setUnregisteredTypeHandlerName,
	unregisterBlockType,
} from '@wordpress/blocks';
import { InnerBlocks } from '@wordpress/block-editor';
import { RawHTML } from '@wordpress/element';
import {
	findKeyProblems,
	findMissingKey,
	hasBlockMarkup,
	knownQuestions,
	parseMarkup,
	readMarkup,
} from '../markup.js';
import { registerParentBlock } from '../parent-block.js';

// The editor package is only needed for what a block saves inside itself.
jest.mock( '@wordpress/block-editor', () => ( {
	InnerBlocks: {
		Content: () =>
			jest
				.requireActual( '@wordpress/blocks' )
				.__unstableGetInnerBlocksProps().children,
	},
} ) );

const html = ( selector ) => ( {
	content: { type: 'string', source: 'html', selector },
} );
const string = { type: 'string', default: '' };

function register( name, settings ) {
	registerBlockType( name, {
		apiVersion: 3,
		title: name,
		category: 'widgets',
		edit: () => null,
		save: () => null,
		...settings,
	} );
}

function registerQuestions() {
	[ 'phone', 'short-text', 'radio' ].forEach( ( type ) =>
		register( `fair-form/fair-form-${ type }`, {
			attributes: {
				questionText: string,
				questionKey: string,
				required: { type: 'boolean', default: false },
			},
			save: () => <InnerBlocks.Content />,
		} )
	);
	register( 'fair-form/fair-form-option', { attributes: { value: string } } );
	register( 'fair-form/fair-form-conditional', {
		attributes: {
			conditionSource: { type: 'string', default: 'question' },
			conditionQuestionKey: string,
			conditionOperator: { type: 'string', default: 'equals' },
			conditionValue: string,
		},
		save: () => <InnerBlocks.Content />,
	} );
}

beforeEach( () => {
	register( 'core/paragraph', {
		attributes: html( 'p' ),
		supports: { className: false },
		save: ( { attributes } ) => (
			<p dangerouslySetInnerHTML={ { __html: attributes.content } } />
		),
	} );
	register( 'core/list', {
		save: () => (
			<ul>
				<InnerBlocks.Content />
			</ul>
		),
	} );
	register( 'core/list-item', {
		attributes: html( 'li' ),
		supports: { className: false },
		save: ( { attributes } ) => (
			<li>
				<RawHTML>{ attributes.content }</RawHTML>
				<InnerBlocks.Content />
			</li>
		),
	} );
	register( 'core/image' );
	register( 'core/missing', {
		attributes: {
			originalName: { type: 'string' },
			originalUndelimitedContent: { type: 'string' },
			originalContent: { type: 'string', source: 'raw' },
		},
		save: ( { attributes } ) => (
			<RawHTML>{ attributes.originalContent }</RawHTML>
		),
	} );
	setUnregisteredTypeHandlerName( 'core/missing' );
	registerParentBlock();
} );

afterEach( () => {
	getBlockTypes().forEach( ( { name } ) => unregisterBlockType( name ) );
} );

const PARAGRAPH = '<!-- wp:paragraph -->\n<p>Hello</p>\n<!-- /wp:paragraph -->';
const IMAGE = '<!-- wp:image {"id":3} /-->';
const PHONE =
	'<!-- wp:fair-form/fair-form-phone {"questionText":"Your mobile","questionKey":"mobile","required":true} /-->';
const RADIO = `<!-- wp:fair-form/fair-form-radio {"questionText":"Meal","questionKey":"meal"} -->
<!-- wp:fair-form/fair-form-option {"value":"Soup"} /-->

<!-- wp:fair-form/fair-form-option {"value":"Salad"} /-->
<!-- /wp:fair-form/fair-form-radio -->`;
const conditional = ( key, inner = PARAGRAPH ) =>
	`<!-- wp:fair-form/fair-form-conditional {"conditionQuestionKey":"${ key }","conditionValue":"Soup"} -->
${ inner }
<!-- /wp:fair-form/fair-form-conditional -->`;

const messageOf = ( markup, options ) =>
	parseMarkup( markup, options ).error?.message;

describe( 'with Fair Form active', () => {
	beforeEach( registerQuestions );

	test( 'keeps order, attributes, options, conditions and nested lists', () => {
		const list = serialize(
			createBlock( 'core/list', {}, [
				createBlock( 'core/list-item', { content: 'One' }, [
					createBlock( 'core/list', {}, [
						createBlock( 'core/list-item', {
							content: 'Nested',
						} ),
					] ),
				] ),
			] )
		);
		const markup = [ RADIO, conditional( 'meal' ), list, PHONE ].join(
			'\n\n'
		);

		const { blocks, error } = parseMarkup( markup );

		expect( error ).toBeNull();
		expect( serialize( blocks ) ).toBe( markup );
	} );

	test.each( [
		[
			'bad JSON',
			'<!-- wp:paragraph {"a":} -->\n<p>x</p>\n<!-- /wp:paragraph -->',
			/can’t be read/,
		],
		[
			'attributes that are no object',
			'<!-- wp:paragraph [1] -->\n<p>x</p>\n<!-- /wp:paragraph -->',
			/can’t be read/,
		],
		[
			'a delimiter without spaces',
			'<!--wp:paragraph-->\n<p>x</p>\n<!--/wp:paragraph-->',
			/can’t be read/,
		],
		[ 'an unfinished comment', '<!-- wp:paragraph', /can’t be read/ ],
		[
			'an unclosed block',
			'<!-- wp:paragraph -->\n<p>x</p>',
			/"core\/paragraph" block is never closed/,
		],
		[
			'a closing comment of another block',
			'<!-- wp:paragraph -->\n<p>x</p>\n<!-- /wp:list -->',
			/closing comment of the "core\/list"/,
		],
		[ 'text outside of blocks', 'Loose', /outside of a block/ ],
		[
			'HTML that does not match the block',
			'<!-- wp:paragraph -->\n<div>x</div>\n<!-- /wp:paragraph -->',
			/content of the "core\/paragraph" block/,
		],
		[ 'an unsupported block', IMAGE, /"core\/image" block can't be used/ ],
		[
			'an option without its question',
			'<!-- wp:fair-form/fair-form-option {"value":"A"} /-->',
			/fair-form-option" block can't be used/,
		],
		[
			'an unsupported nested block',
			conditional( 'meal', IMAGE ),
			/"core\/image" block can't be used/,
		],
		[
			'a condition on an event option',
			conditional( 'meal' ).replace(
				'{',
				'{"conditionSource":"eventOption",'
			),
			/only depend on another shared question/,
		],
	] )(
		'refuses %s after a valid block, naming its line',
		( _, bad, message ) => {
			const { blocks, error } = parseMarkup(
				`${ PARAGRAPH }\n\n${ bad }`
			);

			expect( blocks ).toEqual( [] );
			expect( error.message ).toMatch( message );
			expect( error.line ).toBeGreaterThanOrEqual( 5 );
			if ( bad.startsWith( '<!-- wp:paragraph -->\n<div>' ) ) {
				// WordPress logs why the block is invalid.
				expect( console ).toHaveWarned();
				expect( console ).toHaveErrored();
			}
		}
	);

	test( 'accepts options only where a question takes them', () => {
		const option = '<!-- wp:fair-form/fair-form-option {"value":"A"} /-->';
		expect(
			parseMarkup( option, { parentName: 'fair-form/fair-form-radio' } )
				.blocks
		).toHaveLength( 1 );
		expect( messageOf( option, { parentName: 'core/list' } ) ).toBeTruthy();
	} );

	test( 'leaves out the settings parent', () => {
		const markup = `<!-- wp:fair-events/shared-signup-blocks -->\n${ PHONE }\n<!-- /wp:fair-events/shared-signup-blocks -->`;
		expect( serialize( parseMarkup( markup ).blocks ) ).toBe( PHONE );
	} );
} );

describe( 'with Fair Form inactive', () => {
	test( 'keeps known questions unchanged and refuses new ones', () => {
		const saved = [ RADIO, conditional( 'meal' ), PHONE ].join( '\n\n' );
		const edited = `${ PARAGRAPH }\n\n${ saved }`;
		const known = knownQuestions( [ saved ] );

		const { blocks, error } = parseMarkup( edited, { known } );
		expect( error ).toBeNull();
		// WordPress' placeholder only drops blank lines between children.
		const lines = ( text ) => text.split( /\n+/ );
		expect( lines( serialize( blocks ) ) ).toEqual( lines( edited ) );

		expect( messageOf( PHONE ) ).toMatch( /while Fair Form is inactive/ );
		expect(
			messageOf( PHONE.replace( '"mobile"', '"other"' ), { known } )
		).toMatch( /while Fair Form is inactive/ );
	} );
} );

test( 'finds repeated, missing and unknown question keys', () => {
	expect(
		findKeyProblems( [ RADIO, conditional( 'meal' ), PHONE ].join( '\n' ) )
	).toEqual( [] );
	expect(
		findKeyProblems(
			[ PHONE, PHONE.replace( '"mobile"', '"Mobile"' ), PHONE ].join(
				'\n'
			)
		)
	).toEqual( [ { message: expect.stringMatching( /"mobile"/ ), line: 2 } ] );
	expect( findKeyProblems( conditional( 'gone' ) )[ 0 ].message ).toMatch(
		/depends on "gone"/
	);

	expect( findMissingKey( PHONE ) ).toBeNull();
	expect(
		findMissingKey( PHONE.replace( '"mobile"', '""' ) ).message
	).toMatch( /needs a question key/ );
} );

test( 'reads legacy question names as the current ones', () => {
	const { nodes } = readMarkup(
		PHONE.replace( 'fair-form/', 'fair-audience/' )
	);
	expect( nodes[ 0 ].name ).toBe( 'fair-form/fair-form-phone' );
	expect( hasBlockMarkup( 'plain text' ) ).toBe( false );
} );
