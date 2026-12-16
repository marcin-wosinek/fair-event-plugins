/**
 * Self-test of the campaign-facts OpenAPI contract (#2760) without
 * WordPress: every documented example matches its own schema, and the
 * validator the API specs use rejects what the contract forbids.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	contractErrors,
	exampleErrors,
} from '../../e2e/support/campaign-facts-contract.js';

const spec = JSON.parse(
	readFileSync(
		new URL(
			'../../fair-events/docs/campaign-facts/openapi.v1.json',
			import.meta.url
		),
		'utf8'
	)
);

const example = ( name ) =>
	structuredClone( spec.components.examples[ name ].value );

test( 'every documented example matches its schema', () => {
	assert.deepEqual( exampleErrors(), [] );
} );

test( 'an undocumented status is a violation', () => {
	assert.deepEqual( contractErrors( 'getPublicCampaignFacts', 401, {} ), [
		'getPublicCampaignFacts does not document status 401',
	] );
} );

test( 'unknown operations throw', () => {
	assert.throws(
		() => contractErrors( 'getNothing', 200, {} ),
		/Unknown campaign-facts operation/
	);
} );

test( 'the public read rejects fields only authenticated reads carry', () => {
	const body = example( 'PublicCampaignFacts' );
	body.event.publicationStatus = 'publish';
	body.venues = [];

	const errors = contractErrors( 'getPublicCampaignFacts', 200, body );
	assert.ok(
		errors.some( ( error ) => error.includes( 'publicationStatus' ) ),
		errors.join( '\n' )
	);
	assert.ok(
		errors.some( ( error ) => error.includes( 'venues' ) ),
		errors.join( '\n' )
	);
} );

test( 'the base read rejects the complete read’s private image brief', () => {
	const body = example( 'CampaignFacts' );
	body.event.imageBrief = 'Private';

	const errors = contractErrors( 'getCampaignFacts', 200, body );
	assert.ok(
		errors.some( ( error ) => error.includes( 'imageBrief' ) ),
		errors.join( '\n' )
	);
} );

test( 'a missing nullable field is a violation, not an implicit null', () => {
	const body = example( 'CampaignFacts' );
	delete body.event.urls.booking;

	assert.notDeepEqual( contractErrors( 'getCampaignFacts', 200, body ), [] );
} );

test( 'timing values follow the local date and time formats', () => {
	const body = example( 'CampaignFacts' );
	body.event.timing.startTime = '18:00';

	assert.notDeepEqual( contractErrors( 'getCampaignFacts', 200, body ), [] );
} );

test( 'the complete read accepts both documented 409 errors', () => {
	for ( const name of [ 'featuresUnavailable', 'inconsistent' ] ) {
		const value =
			spec.components.responses.CompleteConflict.content[
				'application/json'
			].examples[ name ].value;
		assert.deepEqual(
			contractErrors( 'getCompleteCampaignFacts', 409, value ),
			[],
			name
		);
	}
} );
