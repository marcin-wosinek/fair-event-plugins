/**
 * Reading and checking block markup for the shared signup blocks (#2874).
 *
 * WordPress' parser repairs or drops what it can't read (an unclosed block,
 * broken attributes, an unknown block), so markup typed or pasted here is
 * checked first and refused with a reason instead of losing content. The
 * nesting rules mirror FairEvents\Services\SharedSignupBlocks, which checks
 * again on save.
 *
 * @package FairEvents
 */

/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { getBlockType, parse } from '@wordpress/blocks';

/**
 * Internal dependencies
 */
import {
	CONDITIONAL_BLOCK,
	PARENT_BLOCK_NAME,
	QUESTION_BLOCKS,
	TEXT_BLOCKS,
} from './parent-block.js';

const CHOICE_BLOCKS = [
	'fair-form/fair-form-select-one',
	'fair-form/fair-form-radio',
	'fair-form/fair-form-multiselect',
];
const OPTION_BLOCK = 'fair-form/fair-form-option';

// WordPress' placeholder for a block whose type isn't registered; it keeps
// the original markup.
const MISSING_BLOCK = 'core/missing';

const ROOT_BLOCKS = [ ...TEXT_BLOCKS, ...QUESTION_BLOCKS ];

const BLOCK_NAME = /^[a-z][a-z0-9_-]*(\/[a-z][a-z0-9_-]*)?$/;

/**
 * A block found in markup.
 *
 * @typedef {Object} MarkupNode
 * @property {string}       name     Canonical block name.
 * @property {string}       rawName  Block name as written.
 * @property {Object}       attrs    Attributes from its delimiter.
 * @property {MarkupNode[]} children Nested blocks.
 * @property {number}       line     Line of its opening delimiter, from 1.
 */

/**
 * Why markup was refused.
 *
 * @typedef {Object} MarkupError
 * @property {string} message Translated explanation.
 * @property {number} line    Line it refers to, from 1.
 */

/**
 * Whether text holds block delimiters, well-formed or not.
 *
 * @param {string} text Text.
 * @return {boolean} True when it looks like block markup.
 */
export function hasBlockMarkup( text ) {
	return /<!--\s*\/?wp:/.test( text );
}

/**
 * Full, current name of a block: WordPress leaves "core/" out of markup, and
 * Fair Form's questions were once named fair-audience/fair-form-* (#1161).
 *
 * @param {string} name Block name as written.
 * @return {string} Canonical name.
 */
function canonicalName( name ) {
	const full = name.includes( '/' ) ? name : `core/${ name }`;
	return full.replace( /^fair-audience\/fair-form-/, 'fair-form/fair-form-' );
}

/**
 * Question key as the server stores it (sanitize_key()).
 *
 * @param {*} key Question key.
 * @return {string} Normalized key.
 */
function normalizeKey( key ) {
	return String( key ?? '' )
		.toLowerCase()
		.replace( /[^a-z0-9_-]/g, '' );
}

/**
 * Read the inside of one block delimiter comment.
 *
 * @param {string} body Text between "<!--" and "-->".
 * @return {{name: string, attrs: Object, closes: boolean, isVoid: boolean}|null} The delimiter, or null when WordPress would not recognize it.
 */
function readDelimiter( body ) {
	// WordPress requires whitespace on both sides ("/" may end the comment).
	const isVoid = body.endsWith( '/' );
	const inner = isVoid ? body.slice( 0, -1 ) : body;
	if ( inner.trimStart() === inner || inner.trimEnd() === inner ) {
		return null;
	}

	const text = inner.trim();
	const closes = text.startsWith( '/' );
	const declaration = text.slice( closes ? '/wp:'.length : 'wp:'.length );
	const nameEnd = declaration.search( /\s/ );
	const name = nameEnd < 0 ? declaration : declaration.slice( 0, nameEnd );
	const json = nameEnd < 0 ? '' : declaration.slice( nameEnd ).trim();
	if ( ! BLOCK_NAME.test( name ) || ( closes && ( isVoid || json ) ) ) {
		return null;
	}

	let attrs = {};
	if ( json ) {
		try {
			attrs = JSON.parse( json );
		} catch {
			return null;
		}
		if ( ! json.startsWith( '{' ) ) {
			return null;
		}
	}
	return { name, attrs, closes, isVoid };
}

/**
 * Read markup into a tree of blocks, refusing what WordPress' parser would
 * silently repair or drop.
 *
 * @param {string} markup Block markup.
 * @return {{nodes: MarkupNode[], error: MarkupError|null}} Top-level blocks, or the first problem.
 */
export function readMarkup( markup ) {
	const nodes = [];
	const open = [];
	const delimiter = /<!--\s*\/?wp:/g;
	const lineAt = ( index ) => markup.slice( 0, index ).split( '\n' ).length;
	const fail = ( index, message ) => ( {
		nodes: [],
		error: { message, line: lineAt( index ) },
	} );
	const looseText = ( from, to ) => {
		const text = markup.slice( from, to );
		return open.length === 0 && text.trim() !== ''
			? from + text.search( /\S/ )
			: -1;
	};
	const looseTextMessage = __(
		'There is content outside of a block. Put it inside a block, such as a paragraph, or remove it.',
		'fair-events'
	);

	let position = 0;
	let match;
	while ( ( match = delimiter.exec( markup ) ) ) {
		const loose = looseText( position, match.index );
		if ( loose >= 0 ) {
			return fail( loose, looseTextMessage );
		}

		const end = markup.indexOf( '-->', match.index );
		const token =
			end < 0
				? null
				: readDelimiter(
						markup.slice( match.index + '<!--'.length, end )
					);
		if ( ! token ) {
			return fail(
				match.index,
				__(
					'A block comment can’t be read. Check its spaces, block name and attributes, which must be valid JSON.',
					'fair-events'
				)
			);
		}
		position = end + '-->'.length;
		delimiter.lastIndex = position;

		if ( token.closes ) {
			const last = open.pop();
			if ( ! last || last.name !== canonicalName( token.name ) ) {
				return fail(
					match.index,
					sprintf(
						/* translators: %s: block name, e.g. core/list */
						__(
							'The closing comment of the "%s" block doesn’t match an open block. Close each block in the order it was opened.',
							'fair-events'
						),
						canonicalName( token.name )
					)
				);
			}
			continue;
		}

		const node = {
			name: canonicalName( token.name ),
			rawName: token.name.includes( '/' )
				? token.name
				: `core/${ token.name }`,
			attrs: token.attrs,
			children: [],
			line: lineAt( match.index ),
		};
		const siblings =
			open.length > 0 ? open[ open.length - 1 ].children : nodes;
		siblings.push( node );
		if ( ! token.isVoid ) {
			open.push( node );
		}
	}

	if ( open.length > 0 ) {
		const { name, line } = open[ open.length - 1 ];
		return {
			nodes: [],
			error: {
				message: sprintf(
					/* translators: %s: block name, e.g. core/list */
					__(
						'The "%s" block is never closed. Add its closing comment.',
						'fair-events'
					),
					name
				),
				line,
			},
		};
	}
	const loose = looseText( position, markup.length );
	return loose >= 0
		? fail( loose, looseTextMessage )
		: { nodes, error: null };
}

/**
 * Blocks allowed directly inside a block.
 *
 * @param {string|null} parentName Canonical parent name; null for the top level.
 * @return {string[]} Canonical block names.
 */
function allowedChildren( parentName ) {
	if (
		! parentName ||
		parentName === PARENT_BLOCK_NAME ||
		parentName === CONDITIONAL_BLOCK
	) {
		return ROOT_BLOCKS;
	}
	if ( parentName === 'core/list' ) {
		return [ 'core/list-item' ];
	}
	if ( parentName === 'core/list-item' ) {
		return [ 'core/list' ];
	}
	return CHOICE_BLOCKS.includes( parentName ) ? [ OPTION_BLOCK ] : [];
}

/**
 * Every block of a tree, parents before their children.
 *
 * @param {MarkupNode[]} nodes Blocks.
 * @return {MarkupNode[]} Flat list.
 */
function flatten( nodes ) {
	return nodes.flatMap( ( node ) => [ node, ...flatten( node.children ) ] );
}

/**
 * What identifies a question or conditional section across edits of its
 * text: its type and key.
 *
 * @param {MarkupNode} node Block.
 * @return {string} Identity.
 */
function questionIdentity( node ) {
	const key =
		node.name === CONDITIONAL_BLOCK
			? node.attrs.conditionQuestionKey
			: node.attrs.questionKey;
	return `${ node.name }|${ normalizeKey( key ) }`;
}

/**
 * Questions and conditional sections already in some markup, which may stay
 * while Fair Form is inactive.
 *
 * @param {string[]} contents Block markup.
 * @return {Set<string>} Their identities.
 */
export function knownQuestions( contents ) {
	return new Set(
		contents.flatMap( ( content ) =>
			flatten( readMarkup( content ).nodes )
				.filter( ( node ) => QUESTION_BLOCKS.includes( node.name ) )
				.map( questionIdentity )
		)
	);
}

/**
 * Find a block that isn't supported where it is.
 *
 * @param {MarkupNode[]} nodes      Sibling blocks.
 * @param {string|null}  parentName Canonical parent name; null for the top level.
 * @param {Set<string>}  known      Questions kept while Fair Form is inactive.
 * @return {MarkupError|null} The first problem.
 */
function findUnsupported( nodes, parentName, known ) {
	const allowed = allowedChildren( parentName );
	for ( const node of nodes ) {
		const { name, line } = node;
		let message = null;
		if ( ! allowed.includes( name ) ) {
			message =
				parentName && ROOT_BLOCKS.includes( name )
					? sprintf(
							/* translators: 1: block name, e.g. core/heading, 2: name of the block around it */
							__(
								'The "%1$s" block can’t be used inside the "%2$s" block.',
								'fair-events'
							),
							name,
							parentName
						)
					: sprintf(
							/* translators: %s: block name, e.g. core/image */
							__(
								'The "%s" block can\'t be used in shared signup blocks. Use text blocks and Fair Form questions only.',
								'fair-events'
							),
							name
						);
		} else if (
			QUESTION_BLOCKS.includes( name ) &&
			! getBlockType( node.rawName ) &&
			! known.has( questionIdentity( node ) )
		) {
			message = sprintf(
				/* translators: %s: block name, e.g. fair-form/fair-form-phone */
				__(
					'The "%s" block can’t be added while Fair Form is inactive. Activate Fair Form first. Questions saved earlier are kept.',
					'fair-events'
				),
				name
			);
		} else if (
			name === CONDITIONAL_BLOCK &&
			( node.attrs.conditionSource ?? 'question' ) !== 'question'
		) {
			message = __(
				'Shared conditional sections can only depend on another shared question.',
				'fair-events'
			);
		}
		if ( message ) {
			return { message, line };
		}

		const nested = findUnsupported( node.children, name, known );
		if ( nested ) {
			return nested;
		}
	}
	return null;
}

/**
 * Find a block whose HTML WordPress doesn't accept for its attributes.
 *
 * @param {Array}        blocks Parsed blocks.
 * @param {MarkupNode[]} nodes  The same blocks as read from the markup.
 * @return {MarkupError|null} The first problem.
 */
function findInvalid( blocks, nodes ) {
	for ( const [ index, node ] of nodes.entries() ) {
		const block = blocks[ index ];
		if ( block?.name === MISSING_BLOCK ) {
			continue;
		}
		if ( ! block || block.isValid === false ) {
			return {
				message: sprintf(
					/* translators: %s: block name, e.g. core/heading */
					__(
						'The content of the "%s" block doesn’t match its type or attributes. Correct its HTML.',
						'fair-events'
					),
					node.name
				),
				line: node.line,
			};
		}
		const nested = findInvalid( block.innerBlocks, node.children );
		if ( nested ) {
			return nested;
		}
	}
	return null;
}

/**
 * Take blocks out of the Settings-only parent, which is never shared.
 *
 * @param {Array}  items       Blocks or markup nodes.
 * @param {string} childrenKey Property holding the nested ones.
 * @return {Array} The blocks without that parent.
 */
function unwrapParent( items, childrenKey ) {
	return items.flatMap( ( item ) =>
		item.name === PARENT_BLOCK_NAME ? item[ childrenKey ] : [ item ]
	);
}

/**
 * Check markup and turn it into editor blocks.
 *
 * @param {string}      markup               Block markup.
 * @param {Object}      [options]
 * @param {Set<string>} [options.known]      Questions kept while Fair Form is inactive.
 * @param {string|null} [options.parentName] Block the markup goes into, when it may also hold that block's own children (a list's items, a question's options).
 * @return {{blocks: Array, error: MarkupError|null}} Blocks, or why the markup was refused.
 */
export function parseMarkup(
	markup,
	{ known = new Set(), parentName = null } = {}
) {
	const read = readMarkup( markup );
	if ( read.error ) {
		return { blocks: [], error: read.error };
	}

	const nodes = unwrapParent( read.nodes, 'children' );
	const parent = parentName ? canonicalName( parentName ) : null;
	const fitsParent =
		parent &&
		nodes.every( ( { name } ) =>
			allowedChildren( parent ).includes( name )
		);
	const unsupported = findUnsupported(
		nodes,
		fitsParent ? parent : null,
		known
	);
	if ( unsupported ) {
		return { blocks: [], error: unsupported };
	}

	const blocks = unwrapParent( parse( markup ), 'innerBlocks' );
	const invalid = findInvalid( blocks, nodes );
	return invalid ? { blocks: [], error: invalid } : { blocks, error: null };
}

/**
 * Find question keys the server would refuse. They don't stop editing: a
 * pasted question keeps its key, so conditions on it keep their meaning.
 *
 * @param {string} markup Block markup.
 * @return {MarkupError[]} Repeated keys, and conditions on a missing question.
 */
export function findKeyProblems( markup ) {
	const nodes = flatten( readMarkup( markup ).nodes );
	const problems = [];
	const seen = new Set();
	const repeated = new Set();

	nodes.forEach( ( { name, attrs, line } ) => {
		if (
			! QUESTION_BLOCKS.includes( name ) ||
			name === CONDITIONAL_BLOCK
		) {
			return;
		}
		const key = normalizeKey( attrs.questionKey );
		if ( key && seen.has( key ) && ! repeated.has( key ) ) {
			repeated.add( key );
			problems.push( {
				message: sprintf(
					/* translators: %s: question key */
					__(
						'Two shared questions use the key "%s". Give each question its own key.',
						'fair-events'
					),
					key
				),
				line,
			} );
		}
		seen.add( key );
	} );

	nodes.forEach( ( { name, attrs, line } ) => {
		const key = normalizeKey( attrs.conditionQuestionKey );
		if ( name === CONDITIONAL_BLOCK && key && ! seen.has( key ) ) {
			problems.push( {
				message: sprintf(
					/* translators: %s: question key */
					__(
						'A shared conditional section depends on "%s", which is not a shared question. Choose a shared question for it.',
						'fair-events'
					),
					key
				),
				line,
			} );
		}
	} );
	return problems;
}

/**
 * Find the first question without a key, which the server refuses.
 *
 * @param {string} markup Block markup.
 * @return {MarkupError|null} The problem.
 */
export function findMissingKey( markup ) {
	const node = flatten( readMarkup( markup ).nodes ).find(
		( { name, attrs } ) =>
			QUESTION_BLOCKS.includes( name ) &&
			name !== CONDITIONAL_BLOCK &&
			! normalizeKey( attrs.questionKey )
	);
	return node
		? {
				message: __(
					'Every shared question needs a question key.',
					'fair-events'
				),
				line: node.line,
			}
		: null;
}
