/**
 * A fake `gh` executable for release lookup tests (#2505). It answers the two
 * calls scripts/release-asset.mjs makes, from a JSON scenario file named by
 * FAKE_GH_SCENARIO, and appends each call to FAKE_GH_LOG. It never contacts
 * GitHub.
 *
 * Scenario shape:
 *   {
 *     "release": { "status": 200, "headers": {...}, "body": <json|string> }
 *              | { "network": "message" },
 *     "assets": { "<id>": { "file": "<path>", "bytes": <n>, "exit": <code> } }
 *   }
 *
 * An asset's `bytes` writes only the first n bytes of `file`, simulating an
 * interrupted transfer; `exit` sets the exit status after writing.
 */
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\\n');
const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_GH_SCENARIO, 'utf8'));
const path = args[args.length - 1];
const reasons = { 200: 'OK', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway' };
if (args[0] !== 'api') {
	process.stderr.write('fake gh: unsupported command\\n');
	process.exit(2);
}
if (/^repos\\/[^/]+\\/[^/]+\\/releases\\/tags\\//.test(path)) {
	const release = scenario.release;
	if (release.network) {
		process.stderr.write(release.network + '\\n');
		process.exit(1);
	}
	const body = typeof release.body === 'string' ? release.body : JSON.stringify(release.body);
	if (args.includes('--include')) {
		let head = 'HTTP/2.0 ' + release.status + ' ' + (reasons[release.status] || 'Status') + '\\r\\n';
		head += 'Content-Type: application/json; charset=utf-8\\r\\n';
		for (const [name, value] of Object.entries(release.headers || {})) {
			head += name + ': ' + value + '\\r\\n';
		}
		process.stdout.write(head + '\\r\\n');
	}
	process.stdout.write(body);
	if (release.status >= 400) {
		process.stderr.write('gh: ' + (reasons[release.status] || 'Error') + ' (HTTP ' + release.status + ')\\n');
		process.exit(1);
	}
	process.exit(0);
}
const asset = path.match(/^repos\\/[^/]+\\/[^/]+\\/releases\\/assets\\/(\\d+)$/);
if (asset && scenario.assets && scenario.assets[asset[1]]) {
	const spec = scenario.assets[asset[1]];
	const data = fs.readFileSync(spec.file);
	fs.writeSync(1, spec.bytes === undefined ? data : data.subarray(0, spec.bytes));
	if (spec.exit) {
		process.stderr.write('error: stream error: unexpected EOF\\n');
	}
	process.exit(spec.exit || 0);
}
process.stderr.write('gh: Not Found (HTTP 404)\\n');
process.exit(1);
`;

/** Writes the fake `gh` into `binDir`. */
export function installFakeGh( binDir ) {
	const file = join( binDir, 'gh' );
	writeFileSync( file, SCRIPT );
	chmodSync( file, 0o755 );
	return file;
}

/** A release metadata body listing `assets` (`{id, name, size}`). */
export function releaseBody( assets, { id = 7 } = {} ) {
	return {
		id,
		tag_name: 'build',
		assets: assets.map( ( asset ) => ( { state: 'uploaded', ...asset } ) ),
	};
}

/**
 * Writes `file`, a stand-in for scripts/release-asset.mjs that runs the real
 * module at `modulePath` with `gh` set to the fake. The real command only
 * runs gh from fixed system locations (S4036), so tests reach the fake
 * through this wrapper rather than PATH.
 */
export function writeReleaseAssetWrapper( file, { modulePath, gh } ) {
	writeFileSync(
		file,
		`import { main } from ${ JSON.stringify( pathToFileURL( modulePath ).href ) };\nmain(process.argv.slice(2), { gh: ${ JSON.stringify( gh ) } });\n`
	);
	return file;
}
