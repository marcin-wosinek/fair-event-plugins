/**
 * Shared plumbing of the team member notification API specs (#2608):
 * e2e/mu-plugins/scripts/member-notifications-fixture.php runs a list of
 * steps in one WP-CLI process, and the site state the specs change is
 * restored afterwards.
 */

import { request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const FIXTURE =
	'wp-content/mu-plugins/scripts/member-notifications-fixture.php';
const MARKER = 'E2E_MEMBER_NOTIFICATIONS:';

export const FEATURES = 'fair_events_experimental_features';

const TOUCHED = [
	FEATURES,
	'timezone_string',
	'fair_events_experimental_whatsapp_waba_id',
	'fair_events_experimental_whatsapp_phone_number_id',
	'fair_events_experimental_whatsapp_validation',
	'fair_e2e_whatsapp_extra_templates',
];
const SECRETS = [
	'fair_events_experimental_whatsapp_access_token',
	'fair_events_experimental_telegram_bot_token',
	'fair_events_experimental_telegram_webhook_secret',
	'fair_events_experimental_telegram_bot',
	'fair_events_experimental_telegram_webhook',
	'fair_e2e_telegram_webhook',
	'fair_e2e_telegram_response',
	'fair_e2e_telegram_plain_http',
	'fair_e2e_whatsapp_response',
	'fair_e2e_fail_mail_to',
];

async function wp( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{
			cwd: new URL( '../../../../', import.meta.url ),
			encoding: 'utf8',
		}
	);
	return stdout;
}

/**
 * Run fixture steps in one process.
 *
 * @param {...Array} list Steps, each `[ name, ...arguments ]`.
 * @return {Promise<Array>} One result per step, or null when the process
 *     ended early (the `crash` step).
 */
export async function steps( ...list ) {
	const out = await wp( 'eval-file', FIXTURE, JSON.stringify( list ) );
	const line = out
		.split( '\n' )
		.find( ( entry ) => entry.startsWith( MARKER ) );
	return line ? JSON.parse( line.slice( MARKER.length ) ).results : null;
}

/**
 * Remember the options the specs change, and start without a bot or a
 * simulated failure left by an interrupted run.
 */
export async function snapshot() {
	await steps( ...SECRETS.map( ( name ) => [ 'option', name, null ] ) );
	const out = await wp(
		'eval',
		`echo "OPTIONS:" . wp_json_encode( array_map( "get_option", array_combine( $o = json_decode( ${ JSON.stringify(
			JSON.stringify( TOUCHED )
		) }, true ), $o ) ) );`
	);
	return JSON.parse( out.slice( out.indexOf( 'OPTIONS:' ) + 8 ).trim() );
}

/** Put the options back and drop the secrets the specs stored. */
export async function restore( options ) {
	await steps(
		...Object.entries( options ).map( ( [ name, value ] ) => [
			'option',
			name,
			false === value ? null : value,
		] ),
		...SECRETS.map( ( name ) => [ 'option', name, null ] )
	);
}

/** Contexts of an administrator and of a visitor without an account. */
export async function contexts() {
	return {
		admin: await request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: {
				Authorization:
					'Basic ' +
					Buffer.from(
						`${ ADMIN_USER }:${ ADMIN_PASSWORD }`
					).toString( 'base64' ),
			},
		} ),
		visitor: await request.newContext( { baseURL: BASE_URL } ),
	};
}
