#!/usr/bin/env node

/**
 * Website screenshot helper.
 *
 * Logs into the running WordPress instance and saves a screenshot of any
 * admin (or public) page at a named viewport. Reuses the E2E conventions:
 * the base URL and credentials come from `WP_SCREENSHOT_BASE_URL`,
 * `WP_SCREENSHOT_USER`, and `WP_SCREENSHOT_PASSWORD` (defaults: the regular
 * Docker development site on :8080, admin / password). The shared WP_BASE_URL
 * and WP_ADMIN_* names remain backward-compatible fallbacks.
 *
 * Runs headless. The screenshot is written relative to the current working
 * directory, so it lands in whatever folder you invoke the script from.
 *
 * Usage:
 *   node scripts/screenshot.js <path> <dimensions> <filename> [options]
 *   npm run screenshot -- <path> <dimensions> <filename> [options]
 *
 *   <path>        Page to capture, e.g.
 *                 "/wp-admin/admin.php?page=fair-events-manage-event&tab=mailings"
 *   <dimensions>  Preset (desktop | tablet | mobile) or "WIDTHxHEIGHT" (e.g. 414x900)
 *   <filename>    Output file, e.g. mailings-mobile.png (saved in the current dir)
 *
 * Options:
 *   --viewport          Capture only the viewport instead of the full page
 *   --wait <ms>         Extra settle time after load (default 600)
 *   --wait-for <sel>    Wait for a CSS selector before capturing
 *   --no-login          Skip the wp-login step (for public pages)
 *   --upload <target>   After saving, upload the PNG and print a public URL +
 *                       markdown snippet. Supports `imgbb` (needs
 *                       IMGBB_API_KEY in .env) and `github` (a GitHub
 *                       attachment via the already-authenticated `gh` CLI —
 *                       no new key needed). With `github`, the PNG is
 *                       attached to the implementation PR when one is open
 *                       for the branch (or `--pr` names it); otherwise to a
 *                       marked comment on `--issue`. Opt-in: the local file
 *                       is always written; upload is in addition to it. Both
 *                       targets are PUBLIC — synthetic/demo data only.
 *   --issue <number>    Ticket the screenshot belongs to. With
 *                       `--upload github`, receives the attachment while the
 *                       branch has no open PR.
 *   --pr <number>       Implementation PR to attach to with `--upload github`.
 *   --branch <name>     Implementation branch recorded with an issue
 *                       attachment (default: the checked-out branch).
 *   --expiry <seconds>  Upload TTL for hosts that support it (default 2592000
 *                       = 30 days; 0 keeps it indefinitely). imgbb accepts
 *                       60–15552000. Ignored by `github`, which keeps files
 *                       indefinitely.
 *
 * Examples:
 *   node scripts/screenshot.js "/wp-admin/admin.php?page=fair-finance-budgets" mobile budgets-mobile.png
 *   WP_SCREENSHOT_BASE_URL=http://localhost:8889 node scripts/screenshot.js "/" desktop home.png --no-login
 *   node scripts/screenshot.js "/" desktop home.png --no-login --upload imgbb
 *   node scripts/screenshot.js "/wp-admin/" desktop before-desktop.png --upload github --issue 1554
 *   node scripts/screenshot.js "/wp-admin/" desktop after-desktop.png --upload github --pr 1600
 */

import { execFileSync } from 'node:child_process';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from '@playwright/test';
import dotenv from 'dotenv';
import {
	attachPrScreenshots,
	findPullRequestForBranch,
	resolveRepo,
	uploadIssueScreenshot,
} from './pr-assets.mjs';

const __dirname = path.dirname( fileURLToPath( import.meta.url ) );

export function resolveScreenshotConfig( env ) {
	return {
		baseUrl:
			env.WP_SCREENSHOT_BASE_URL ||
			env.WP_BASE_URL ||
			'http://localhost:8080',
		adminUser: env.WP_SCREENSHOT_USER || env.WP_ADMIN_USER || 'admin',
		adminPassword:
			env.WP_SCREENSHOT_PASSWORD || env.WP_ADMIN_PASSWORD || 'password',
	};
}

/** Named viewport presets. deviceScaleFactor keeps small viewports crisp. */
const PRESETS = {
	desktop: { width: 1280, height: 900, deviceScaleFactor: 1 },
	tablet: { width: 768, height: 1024, deviceScaleFactor: 2 },
	table: { width: 768, height: 1024, deviceScaleFactor: 2 }, // alias
	mobile: { width: 375, height: 812, deviceScaleFactor: 2 },
};

/** Default upload TTL: 30 days, so stale PR screenshots self-clean. */
const DEFAULT_EXPIRY = 2592000;

/**
 * Upload a PNG buffer to imgbb and return the public link.
 *
 * Mirrors the shape of InstagramPostsController::upload_image() — POST the
 * image to a host, read the public URL back, surface the API error body on
 * failure. imgbb takes the API key (and optional expiration) as query params
 * and the image as a base64 form field. Unlike imgur it still issues free API
 * keys, which is why this replaces the imgur design from #653.
 *
 * @param {object} options
 * @param {string} options.outFile Local PNG path.
 * @param {object} options.opts Parsed CLI options; `expiry` is the seconds
 *                              until imgbb deletes it (0 = keep forever).
 * @returns {Promise<string>} The public `i.ibb.co` link.
 */
async function uploadToImgbb( { outFile, opts } ) {
	const buffer = await readFile( outFile );
	const { expiry } = opts;
	const apiKey = process.env.IMGBB_API_KEY;
	if ( ! apiKey ) {
		throw new Error(
			'IMGBB_API_KEY is not set. Add it to the repo .env as ' +
				'`IMGBB_API_KEY=<your key>` (get a free key at ' +
				'https://api.imgbb.com/). Never commit the key.'
		);
	}

	const params = new URLSearchParams( { key: apiKey } );
	if ( expiry > 0 ) {
		params.set( 'expiration', String( expiry ) );
	}

	const form = new FormData();
	form.append( 'image', buffer.toString( 'base64' ) );

	const response = await fetch(
		`https://api.imgbb.com/1/upload?${ params }`,
		{
			method: 'POST',
			body: form,
		}
	);

	const text = await response.text();
	let data;
	try {
		data = JSON.parse( text );
	} catch {
		data = null;
	}

	if ( ! response.ok || ! data?.data?.url ) {
		throw new Error(
			`imgbb upload failed (HTTP ${ response.status }).\n${ text }`
		);
	}

	return data.data.url;
}

/**
 * Pick where a `--upload github` screenshot goes: the PR named by `--pr`,
 * else the open PR for the branch, else a marked comment on `--issue`.
 * Screenshots belong to one implementation branch, so the default branch is
 * rejected.
 *
 * @param {object} opts Parsed CLI options.
 * @param {object} deps
 * @param {string} deps.currentBranch Checked-out branch.
 * @param {Function} deps.findPr Returns the open PR number for a branch, or null.
 * @returns {{kind: 'pr', pr: string} | {kind: 'issue', issue: string, branch: string}}
 */
export function resolveGithubTarget( opts, { currentBranch, findPr } ) {
	if ( opts.pr ) {
		return { kind: 'pr', pr: String( opts.pr ) };
	}

	const branch = opts.branch || currentBranch;
	if ( ! branch || branch === 'HEAD' || branch === 'main' ) {
		throw new Error(
			'--upload github needs an implementation branch: check one out, or pass --branch <name> or --pr <number>.'
		);
	}

	const pr = findPr( branch );
	if ( pr ) {
		return { kind: 'pr', pr: String( pr ) };
	}
	if ( ! opts.issue ) {
		throw new Error(
			`Branch ${ branch } has no open PR yet; pass --issue <number> to attach the screenshot to the ticket.`
		);
	}
	return { kind: 'issue', issue: String( opts.issue ), branch };
}

/**
 * Attach the PNG through GitHub and return its attachment URL. A PR target
 * also updates the matching `![<filename>](...)` reference in the PR
 * description; an issue target posts a marked comment that supersedes this
 * branch's earlier upload of the same filename.
 *
 * @param {object} options
 * @param {string} options.outFile Local PNG, left in place whatever happens.
 * @param {object} options.opts Parsed CLI options.
 * @returns {Promise<string>} The `github.com/user-attachments` link.
 */
async function uploadToGithub( { outFile, opts } ) {
	const repo = resolveRepo();
	const currentBranch = execFileSync(
		'git',
		[ 'rev-parse', '--abbrev-ref', 'HEAD' ],
		{ encoding: 'utf8' }
	).trim();
	const target = resolveGithubTarget( opts, {
		currentBranch,
		findPr: ( branch ) => findPullRequestForBranch( { repo, branch } ),
	} );

	if ( target.kind === 'pr' ) {
		const attached = await attachPrScreenshots( {
			repo,
			pr: target.pr,
			files: [ outFile ],
			log: ( message ) => console.error( message ),
		} );
		console.log( `Attached to PR #${ target.pr }.` );
		return attached[ path.basename( outFile ) ];
	}

	const result = await uploadIssueScreenshot( {
		repo,
		issue: target.issue,
		branch: target.branch,
		file: outFile,
	} );
	console.log(
		`Attached to ${ result.commentUrl } for branch ${ target.branch }` +
			( result.superseded
				? ` (superseded ${ result.superseded } earlier upload).`
				: '.' )
	);
	return result.url;
}

/**
 * Swappable upload targets. A future durable/private host (S3, Cloudinary)
 * slots in here behind `--upload <target>` without touching the CLI. `public`
 * gates the exposure warning.
 */
const UPLOADERS = {
	imgbb: { label: 'imgbb', public: true, upload: uploadToImgbb },
	github: {
		label: 'GitHub attachments',
		public: true,
		upload: uploadToGithub,
	},
};

/**
 * Validate a parsed `--upload`/`--issue` combination before any capture
 * happens, so a typo or a missing `--issue` fails fast instead of after a
 * full screenshot. Returns an error message, or `null` when valid.
 */
export function validateUploadOptions( opts ) {
	if ( opts.upload && ! UPLOADERS[ opts.upload ] ) {
		return `unknown --upload target "${
			opts.upload
		}". Supported: ${ Object.keys( UPLOADERS ).join( ', ' ) }`;
	}

	if ( opts.upload === 'github' && ! opts.issue && ! opts.pr ) {
		return '--upload github requires --issue <number> (before the PR exists) or --pr <number>.';
	}

	return null;
}

/**
 * Read the just-written PNG, hand it to the selected uploader, and print the
 * public URL plus a paste-ready markdown snippet. Throws on an unknown target
 * or upload failure — the caller turns that into a non-zero exit, but the
 * local PNG is already on disk by then.
 */
async function uploadScreenshot( target, outFile, opts ) {
	const uploader = UPLOADERS[ target ];
	if ( ! uploader ) {
		throw new Error(
			`unknown --upload target "${ target }". Supported: ${ Object.keys(
				UPLOADERS
			).join( ', ' ) }`
		);
	}

	if ( uploader.public ) {
		console.error(
			`\n⚠️  Uploading to ${ uploader.label }, a PUBLIC host: anyone with the ` +
				'link can view it and GitHub caches it. Upload synthetic/demo data ' +
				'only — admin captures can leak participant names, emails, or finance ' +
				'figures.\n'
		);
	}

	const link = await uploader.upload( { outFile, opts } );
	// The filename is the alt text, which is how PR tooling finds each image.
	const alt = path.basename( outFile );

	console.log( `Uploaded: ${ link }` );
	console.log( `Markdown:  ![${ alt }](${ link })` );
}

export function parseArgs( argv ) {
	const positional = [];
	const opts = {
		fullPage: true,
		wait: 600,
		waitFor: null,
		login: true,
		upload: null,
		expiry: DEFAULT_EXPIRY,
		issue: null,
		pr: null,
		branch: null,
	};

	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[ i ];
		switch ( arg ) {
			case '--viewport':
				opts.fullPage = false;
				break;
			case '--no-login':
				opts.login = false;
				break;
			case '--wait':
				opts.wait = Number( argv[ ++i ] );
				break;
			case '--wait-for':
				opts.waitFor = argv[ ++i ];
				break;
			case '--upload':
				opts.upload = argv[ ++i ];
				break;
			case '--expiry':
				opts.expiry = Number( argv[ ++i ] );
				break;
			case '--issue':
				opts.issue = argv[ ++i ];
				break;
			case '--pr':
				opts.pr = argv[ ++i ];
				break;
			case '--branch':
				opts.branch = argv[ ++i ];
				break;
			default:
				positional.push( arg );
		}
	}

	return { positional, opts };
}

/** Resolve a dimensions argument to a viewport descriptor. */
function resolveViewport( dimensions ) {
	const preset = PRESETS[ dimensions ];
	if ( preset ) {
		return preset;
	}

	const match = /^(\d+)x(\d+)$/.exec( dimensions );
	if ( match ) {
		return {
			width: Number( match[ 1 ] ),
			height: Number( match[ 2 ] ),
			deviceScaleFactor: 2,
		};
	}

	return null;
}

function usage( message ) {
	if ( message ) {
		console.error( `Error: ${ message }\n` );
	}
	console.error(
		'Usage: node scripts/screenshot.js <path> <dimensions> <filename> [options]\n' +
			`  <dimensions>: ${ Object.keys( PRESETS ).join(
				' | '
			) } | WIDTHxHEIGHT\n` +
			'  options: --viewport, --wait <ms>, --wait-for <selector>, --no-login,\n' +
			`           --upload <${ Object.keys( UPLOADERS ).join(
				' | '
			) }>, --issue <number>, --pr <number>,\n` +
			'           --branch <name>, --expiry <seconds>'
	);
	process.exit( 1 );
}

async function login( page, config ) {
	await page.goto( `${ config.baseUrl }/wp-login.php`, {
		waitUntil: 'load',
	} );

	// Already authenticated — wp-login redirects straight to the dashboard.
	if ( ! ( await page.locator( '#user_login' ).count() ) ) {
		return;
	}

	await page.fill( '#user_login', config.adminUser );
	await page.fill( '#user_pass', config.adminPassword );
	await page.click( '#wp-submit' );
	await page.waitForURL( /\/wp-admin\/?/, { timeout: 30000 } );
}

async function main() {
	// Load screenshot-only configuration from the repository .env regardless
	// of the caller's working directory. Imports used by unit tests stay pure.
	dotenv.config( {
		path: path.resolve( __dirname, '..', '.env' ),
		quiet: true,
	} );
	const config = resolveScreenshotConfig( process.env );
	const { positional, opts } = parseArgs( process.argv.slice( 2 ) );
	const [ pagePath, dimensions, filename ] = positional;

	if ( ! pagePath || ! dimensions || ! filename ) {
		usage( 'expected <path> <dimensions> <filename>' );
	}

	const viewport = resolveViewport( dimensions );
	if ( ! viewport ) {
		usage( `unknown dimensions "${ dimensions }"` );
	}

	// Validate the upload target (and, for github, --issue) before launching
	// the browser so a typo or missing flag fails fast instead of after a
	// full capture.
	const uploadError = validateUploadOptions( opts );
	if ( uploadError ) {
		usage( uploadError );
	}

	const outFile = path.resolve( process.cwd(), filename );
	const url = pagePath.startsWith( 'http' )
		? pagePath
		: `${ config.baseUrl }${ pagePath.startsWith( '/' ) ? '' : '/' }${ pagePath }`;

	const browser = await chromium.launch( { headless: true } );
	try {
		const context = await browser.newContext( {
			viewport: { width: viewport.width, height: viewport.height },
			deviceScaleFactor: viewport.deviceScaleFactor,
		} );
		const page = await context.newPage();

		if ( opts.login ) {
			await login( page, config );
		}

		await page
			.goto( url, { waitUntil: 'networkidle' } )
			.catch( async () => {
				// networkidle can stall on long-polling admin pages; fall back.
				await page.goto( url, { waitUntil: 'load' } );
			} );

		if ( opts.waitFor ) {
			await page.waitForSelector( opts.waitFor, { timeout: 30000 } );
		}
		if ( opts.wait ) {
			await page.waitForTimeout( opts.wait );
		}

		await page.screenshot( { path: outFile, fullPage: opts.fullPage } );
		console.log(
			`Saved ${ dimensions } (${ viewport.width }x${ viewport.height }) screenshot of ${ url }\n  → ${ outFile }`
		);
	} finally {
		await browser.close();
	}

	// Upload last, with the browser already closed and the PNG on disk: an
	// upload failure exits non-zero but never costs the local file.
	if ( opts.upload ) {
		await uploadScreenshot( opts.upload, outFile, opts );
	}
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	main().catch( ( err ) => {
		console.error( err );
		process.exit( 1 );
	} );
}
