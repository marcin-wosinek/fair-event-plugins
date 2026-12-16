/**
 * Validates campaign-facts responses against the published OpenAPI contract,
 * fair-events/docs/campaign-facts/openapi.v1.json (#2760), so the API specs
 * of Fair Events and Fair Events Experimental check the same document that
 * integrators read.
 *
 * Usage in an API spec:
 *
 *   import { contractErrors } from '…/e2e/support/campaign-facts-contract';
 *
 *   const response = await api.get( … );
 *   expect(
 *       contractErrors( 'getCampaignFacts', response.status(), await response.json() )
 *   ).toEqual( [] );
 *
 * An empty list means the status is documented for the operation and the
 * body matches its schema. Otherwise each entry names the failing location,
 * which keeps Playwright's diff readable.
 */

import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const SPEC_ID =
	'https://fair-event-plugins.local/campaign-facts/openapi.v1.json';

const spec = JSON.parse(
	readFileSync(
		new URL(
			'../../fair-events/docs/campaign-facts/openapi.v1.json',
			import.meta.url
		),
		'utf8'
	)
);

// OpenAPI 3.1 schemas are JSON Schema 2020-12. The whole document is added
// as one schema resource so `#/components/...` references resolve; strict
// mode is off because the document's non-schema keys (paths, info) and
// OpenAPI annotations are not JSON Schema keywords.
const ajv = new Ajv2020( { strict: false, allErrors: true } );
addFormats( ajv );
ajv.addSchema( spec, SPEC_ID );

const validators = new Map();

/**
 * Escape a JSON Pointer segment.
 *
 * @param {string} segment Segment.
 * @return {string} Escaped segment.
 */
const pointer = ( segment ) =>
	String( segment ).replace( /~/g, '~0' ).replace( /\//g, '~1' );

/**
 * Find an operation by its operationId.
 *
 * @param {string} operationId Operation ID.
 * @return {{path: string, method: string, operation: Object}} Operation.
 */
function findOperation( operationId ) {
	for ( const [ path, item ] of Object.entries( spec.paths ) ) {
		for ( const [ method, operation ] of Object.entries( item ) ) {
			if ( operation?.operationId === operationId ) {
				return { path, method, operation };
			}
		}
	}
	throw new Error( `Unknown campaign-facts operation: ${ operationId }` );
}

/**
 * JSON Pointer of the JSON schema of an operation's response, following
 * one `$ref` to `#/components/responses/...`.
 *
 * @param {string} operationId Operation ID.
 * @param {number} status      HTTP status.
 * @return {string|null} Pointer, or null when the status isn't documented.
 */
function responseSchemaPointer( operationId, status ) {
	const { path, method, operation } = findOperation( operationId );
	const response = operation.responses[ String( status ) ];
	if ( ! response ) {
		return null;
	}

	const base = response.$ref
		? response.$ref
		: `#/paths/${ pointer( path ) }/${ method }/responses/${ status }`;

	return `${ base }/content/${ pointer( 'application/json' ) }/schema`;
}

/**
 * Compiled validator for one operation and status.
 *
 * @param {string} operationId Operation ID.
 * @param {number} status      HTTP status.
 * @return {Function|null} Validator, or null when the status isn't documented.
 */
function validatorFor( operationId, status ) {
	const key = `${ operationId } ${ status }`;
	if ( ! validators.has( key ) ) {
		const schemaPointer = responseSchemaPointer( operationId, status );
		validators.set(
			key,
			schemaPointer
				? ajv.compile( { $ref: `${ SPEC_ID }${ schemaPointer }` } )
				: null
		);
	}
	return validators.get( key );
}

/**
 * Contract violations of one response.
 *
 * @param {string} operationId Operation ID from the OpenAPI document.
 * @param {number} status      Response status.
 * @param {*}      body        Parsed response body.
 * @return {string[]} Violations; empty when the response matches.
 */
export function contractErrors( operationId, status, body ) {
	const validate = validatorFor( operationId, status );
	if ( ! validate ) {
		return [ `${ operationId } does not document status ${ status }` ];
	}

	if ( validate( body ) ) {
		return [];
	}

	return validate.errors.map(
		( error ) =>
			`${ error.instancePath || '(body)' } ${ error.message }${
				error.params && Object.keys( error.params ).length
					? ` ${ JSON.stringify( error.params ) }`
					: ''
			}`
	);
}

/**
 * Every example in the OpenAPI document checked against its own schema,
 * for a self-test that needs no WordPress.
 *
 * @return {string[]} Violations, prefixed with the example's location.
 */
export function exampleErrors() {
	const errors = [];

	for ( const { operation } of Object.values( spec.paths ).flatMap(
		( item ) =>
			Object.values( item ).map( ( operation ) => ( { operation } ) )
	) ) {
		for ( const status of Object.keys( operation.responses ) ) {
			let response = operation.responses[ status ];
			if ( response.$ref ) {
				response =
					spec.components.responses[
						response.$ref.split( '/' ).pop()
					];
			}
			const media = response.content?.[ 'application/json' ];
			if ( ! media ) {
				continue;
			}

			const examples = Object.entries( media.examples || {} ).map(
				( [ name, example ] ) => [
					name,
					example.$ref
						? spec.components.examples[
								example.$ref.split( '/' ).pop()
							].value
						: example.value,
				]
			);
			if ( 'example' in media ) {
				examples.push( [ 'example', media.example ] );
			}

			for ( const [ name, value ] of examples ) {
				for ( const error of contractErrors(
					operation.operationId,
					Number( status ),
					value
				) ) {
					errors.push(
						`${ operation.operationId } ${ status } ${ name }: ${ error }`
					);
				}
			}
		}
	}

	return errors;
}
