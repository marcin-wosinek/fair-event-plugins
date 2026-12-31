/**
 * Scenario manifests and release descriptors of `npm run test:upgrade`.
 * TESTING.md § Upgrade tests documents the fields.
 */

import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { refusal } from './errors.mjs';

const MANIFEST_FIELDS = [
	'name',
	'startingRelease',
	'dataset',
	'observeOptions',
	'options',
];
const RELEASE_FIELDS = [ 'version', 'url', 'sha256' ];
const REQUIRED_SCRIPTS = [ 'seed.php', 'baseline.php', 'verify.php' ];
const CHANGE_SCRIPT = 'before-upgrade.php';

async function readJson( path, what ) {
	let text;
	try {
		text = await readFile( path, 'utf8' );
	} catch {
		throw refusal( `The ${ what } can't be read: ${ path }` );
	}
	let value;
	try {
		value = JSON.parse( text );
	} catch ( error ) {
		throw refusal(
			`The ${ what } isn't valid JSON: ${ path }`,
			error.message
		);
	}
	if ( ! isObject( value ) ) {
		throw refusal( `The ${ what } must be a JSON object: ${ path }` );
	}
	return value;
}

function isObject( value ) {
	return (
		value !== null && typeof value === 'object' && ! Array.isArray( value )
	);
}

function isText( value ) {
	return typeof value === 'string' && value.trim() !== '';
}

// Unknown fields are refused, not ignored: a manifest naming a site URL, a
// database or a volume must not look as if the runner had accepted it.
function rejectUnknownFields( value, known, what ) {
	const unknown = Object.keys( value ).filter(
		( field ) => ! known.includes( field )
	);
	if ( unknown.length ) {
		throw refusal(
			`Unknown field in the ${ what }: ${ unknown.join( ', ' ) }. ` +
				`Allowed: ${ known.join( ', ' ) }. Scenarios always run in their own disposable site.`
		);
	}
}

function assertFields( problems, what ) {
	const messages = Object.entries( problems )
		.filter( ( [ , valid ] ) => ! valid )
		.map( ( [ message ] ) => message );
	if ( messages.length ) {
		throw refusal( `Invalid ${ what }: ${ messages.join( '; ' ) }.` );
	}
}

function isHttpsUrl( value ) {
	return isText( value ) && URL.parse( value )?.protocol === 'https:';
}

export async function loadRelease( path ) {
	const what = 'release descriptor';
	const release = await readJson( path, what );
	rejectUnknownFields( release, RELEASE_FIELDS, what );
	assertFields(
		{
			'"version" must be a version number': /^\d+\.\d+\.\d+(?:-\S+)?$/.test(
				release.version
			),
			'"url" must be an https URL': isHttpsUrl( release.url ),
			'"sha256" must be 64 lowercase hexadecimal digits':
				/^[0-9a-f]{64}$/.test( release.sha256 ),
		},
		what
	);
	return release;
}

async function exists( path ) {
	try {
		await access( path );
		return true;
	} catch {
		return false;
	}
}

/**
 * @param {string} manifestPath Absolute path of the scenario manifest.
 * @return {Promise<Object>} The scenario, with paths resolved and the release descriptor loaded.
 */
export async function loadScenario( manifestPath ) {
	const what = 'scenario manifest';
	const manifest = await readJson( manifestPath, what );
	rejectUnknownFields( manifest, MANIFEST_FIELDS, what );
	const { observeOptions = [], options = {} } = manifest;
	assertFields(
		{
			'"name" is required': isText( manifest.name ),
			'"startingRelease" must be the path of a release descriptor':
				isText( manifest.startingRelease ),
			'"dataset" must be the path of a dataset directory': isText(
				manifest.dataset
			),
			'"observeOptions" must be a list of option names':
				Array.isArray( observeOptions ) &&
				observeOptions.every( ( name ) => /^\w+$/.test( name ) ),
			'"options" must be an object': isObject( options ),
		},
		what
	);

	const directory = dirname( manifestPath );
	const dataset = resolve( directory, manifest.dataset );
	for ( const script of REQUIRED_SCRIPTS ) {
		if ( ! ( await exists( resolve( dataset, script ) ) ) ) {
			throw refusal( `The dataset has no ${ script }: ${ dataset }` );
		}
	}

	return {
		name: manifest.name,
		dataset,
		observeOptions,
		options,
		changesBaseline: await exists( resolve( dataset, CHANGE_SCRIPT ) ),
		startingRelease: await loadRelease(
			resolve( directory, manifest.startingRelease )
		),
	};
}
