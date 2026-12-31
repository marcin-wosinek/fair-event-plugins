#!/usr/bin/env node
/* eslint-disable no-console */

/**
 * Upgrades a populated, disposable WordPress site from a pinned Fair Events
 * release to a candidate and checks that its data survived (#2917).
 *
 * TESTING.md § Upgrade tests documents the command, the scenario inputs and
 * what the smoke scenario leaves out.
 */

import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { constants, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { childEnvironment } from './reset-demo.mjs';
import {
	PLUGIN,
	describeCheckout,
	downloadRelease,
	extractPlugin,
	packageCheckout,
	verifyCandidate,
} from './upgrade-test/archives.mjs';
import { UpgradeTestError, refusal } from './upgrade-test/errors.mjs';
import { loadScenario } from './upgrade-test/scenario.mjs';
import { createProjectName, createSite } from './upgrade-test/site.mjs';

export const SUPPORT_DIRECTORY = 'tests/upgrade';
export const DEFAULT_SCENARIO = `${ SUPPORT_DIRECTORY }/scenarios/smoke.json`;
const ACTIVE_PLUGIN = `${ PLUGIN }/${ PLUGIN }.php`;
const UNREAD_VERSION = 'unknown (not read yet)';

export const USAGE = `Usage: npm run test:upgrade -- [--scenario <manifest>] [--candidate <zip>]

Upgrades a populated site from a pinned Fair Events release to a candidate, in
a disposable WordPress that is always removed afterwards.

  --scenario <manifest>  Scenario to run. Default: ${ DEFAULT_SCENARIO }
  --candidate <zip>      Fair Events archive to upgrade to. Default: this
                         checkout, packaged like a release.

It never runs against an existing site, database or volume.`;

export function parseArguments( args ) {
	const options = { scenario: null, candidate: null, help: false };
	const queue = args.filter( ( argument ) => argument !== '--' );
	while ( queue.length ) {
		const [ name, inlineValue ] = queue.shift().split( /=(.*)/s );
		if ( name === '--help' || name === '-h' ) {
			options.help = true;
			continue;
		}
		if ( name !== '--scenario' && name !== '--candidate' ) {
			throw refusal(
				`Unknown argument "${ name }". The runner only uses its own disposable site and accepts no site, database or volume.\n\n${ USAGE }`
			);
		}
		const value = inlineValue ?? queue.shift();
		if ( ! value || value.startsWith( '--' ) ) {
			throw refusal( `${ name } needs a value.\n\n${ USAGE }` );
		}
		options[ name.slice( 2 ) ] = value;
	}
	return options;
}

/**
 * Runs commands without a shell. Children get their own process group, so
 * Ctrl-C reaches only this process, which then stops them and cleans up.
 *
 * @param {Object}      options
 * @param {string}      options.cwd    Working directory.
 * @param {Object}      options.env    Environment.
 * @param {AbortSignal} options.signal Stops the running command.
 * @return {Object} { run( command, args, { env } ) }.
 */
export function createExecutor( { cwd, env, signal = null } ) {
	return {
		run( command, args, { env: extra = {} } = {} ) {
			return new Promise( ( done ) => {
				if ( signal?.aborted ) {
					done( { code: 1, stdout: '', stderr: 'Interrupted.' } );
					return;
				}
				const child = spawn( command, args, {
					cwd,
					env: { ...env, ...extra },
					stdio: [ 'ignore', 'pipe', 'pipe' ],
					detached: true,
				} );
				let stdout = '';
				let stderr = '';
				child.stdout.setEncoding( 'utf8' );
				child.stderr.setEncoding( 'utf8' );
				child.stdout.on( 'data', ( chunk ) => ( stdout += chunk ) );
				child.stderr.on( 'data', ( chunk ) => ( stderr += chunk ) );
				const stop = () => {
					try {
						process.kill( -child.pid, 'SIGTERM' );
					} catch {
						// Already gone.
					}
				};
				const finish = ( result ) => {
					signal?.removeEventListener( 'abort', stop );
					done( { stdout, ...result } );
				};
				signal?.addEventListener( 'abort', stop, { once: true } );
				child.on( 'error', ( error ) =>
					finish( { code: 127, stderr: error.message } )
				);
				child.on( 'close', ( code ) =>
					finish( { code: code ?? 1, stderr } )
				);
			} );
		},
	};
}

// Which assertions held, and an error naming the ones that didn't.
function reportChecks( checks, logger, message ) {
	for ( const { label, passed } of checks ) {
		logger( `  ${ passed ? '✓' : '✗' } ${ label }` );
	}
	if ( ! checks.length ) {
		throw new UpgradeTestError( `${ message } It recorded no assertions.` );
	}
	const failures = checks
		.filter( ( { passed } ) => ! passed )
		.map( ( { label, detail } ) =>
			detail ? `${ label }\n    ${ detail }` : label
		);
	if ( failures.length ) {
		throw new UpgradeTestError( message, { failures } );
	}
}

// A web request that has to load the given version, with only Fair Events
// active. Returns the options the scenario observes, read without loading
// the plugin again.
async function confirmStartup( site, expectedVersion, observeOptions, logger ) {
	const { status, loadedVersion } = await site.request();
	const { data } = await site.runStep( 'observe', {
		args: observeOptions,
		noPlugins: true,
	} );
	reportChecks(
		[
			{
				label: 'WordPress answers normally',
				passed: status === 200,
				detail: `HTTP ${ status }`,
			},
			{
				label: `Fair Events ${ expectedVersion } is loaded`,
				passed: loadedVersion === expectedVersion,
				detail: `Loaded: ${ loadedVersion ?? 'none' }`,
			},
			{
				label: 'Fair Events is the only active plugin',
				passed:
					data.activePlugins.length === 1 &&
					data.activePlugins[ 0 ] === ACTIVE_PLUGIN,
				detail: `Active: ${ data.activePlugins.join( ', ' ) || 'none' }`,
			},
		],
		logger,
		'Fair Events did not start as expected.'
	);
	return data.options;
}

/**
 * Prepares both archives. The candidate comes first, so a failed download
 * can already name its version.
 */
async function prepareArchives( run ) {
	const { stage, executor, rootDirectory, runDirectory, scenario } = run;
	const release = scenario.startingRelease;

	const candidate = await stage( 'Candidate archive', async () => {
		let zip = run.options.candidate;
		if ( zip ) {
			zip = resolve( run.cwd, zip );
			run.logger( `  Archive: ${ zip }` );
		} else {
			const checkout = await describeCheckout( rootDirectory, executor );
			run.versions.candidate = checkout.version;
			run.logger( `  Packaging commit ${ checkout.commit }` );
			zip = await packageCheckout( {
				rootDirectory,
				directory: await run.temporary( 'packaging' ),
				version: checkout.version,
				executor,
			} );
		}
		const versions = await extractPlugin( {
			zip,
			destination: join( runDirectory, 'candidate' ),
			executor,
		} );
		run.versions.candidate = versions.version;
		await verifyCandidate( { rootDirectory, zip, executor } );
		run.logger( `  Version: ${ versions.version }` );
		return versions;
	} );

	const starting = await stage( 'Starting release', async () => {
		const zip = join( await run.temporary( 'download' ), 'starting.zip' );
		await downloadRelease( {
			release,
			target: zip,
			fetchImpl: run.fetchImpl,
			signal: run.signal,
		} );
		const versions = await extractPlugin( {
			zip,
			destination: join( runDirectory, 'starting' ),
			executor,
		} );
		if ( versions.version !== release.version ) {
			throw new UpgradeTestError(
				`The archive holds version ${ versions.version }, not ${ release.version }.`
			);
		}
		run.logger( `  Version: ${ versions.version }, checksum verified` );
		return versions;
	} );

	return { candidate, starting };
}

async function upgradeSite( run, { candidate, starting } ) {
	const { stage, site, scenario, logger } = run;
	const { observeOptions } = scenario;
	const context = { options: scenario.options };
	const runStep = async ( step ) => {
		await writeFile(
			join( run.runDirectory, 'context.json' ),
			JSON.stringify( context )
		);
		return site.runStep( step );
	};

	await stage( 'WordPress start', () => site.start() );
	await stage( 'Isolation check', async () => {
		const { checks } = await site.runStep( 'isolation', {
			noPlugins: true,
		} );
		reportChecks( checks, logger, 'The site is not isolated.' );
	} );
	await stage( 'Starting release activation', async () => {
		await site.installFiles( 'starting' );
		await site.activate();
		await confirmStartup(
			site,
			starting.loadedVersion,
			observeOptions,
			logger
		);
	} );
	await stage( 'Dataset', async () => {
		context.seed = ( await runStep( 'seed' ) ).data;
	} );
	await stage( 'Baseline check', async () => {
		const { checks, data } = await runStep( 'baseline' );
		reportChecks(
			checks,
			logger,
			'The baseline is invalid. The candidate was not installed.'
		);
		context.baseline = data;
	} );
	if ( scenario.changesBaseline ) {
		await stage( 'Change before the upgrade', async () => {
			context.change = ( await runStep( 'before-upgrade' ) ).data;
			logger(
				`  ${ context.change ? JSON.stringify( context.change ) : 'None in this scenario' }`
			);
		} );
	}
	await stage( 'Candidate startup', async () => {
		await site.installFiles( 'candidate' );
		context.observed = await confirmStartup(
			site,
			candidate.loadedVersion,
			observeOptions,
			logger
		);
	} );
	await stage( 'Upgrade check', async () => {
		const { checks } = await runStep( 'verify' );
		reportChecks(
			checks,
			logger,
			'The upgraded site differs from what the scenario expects.'
		);
	} );
}

// Removes everything the run created. Returns what couldn't be removed.
async function cleanUp( { site, siteOwned, directories } ) {
	const left = [];
	if ( siteOwned ) {
		try {
			left.push( ...( await site.remove() ) );
		} catch ( error ) {
			left.push( `Docker resources not checked: ${ error.message }` );
		}
	}
	for ( const directory of directories ) {
		try {
			await rm( directory, { recursive: true, force: true } );
		} catch ( error ) {
			left.push( `${ directory }: ${ error.message }` );
		}
	}
	return left;
}

function reportFailure( error, { scenario, versions }, errorLogger ) {
	const lines = [
		'',
		'UPGRADE TEST FAILED',
		`Scenario:          ${ scenario?.name ?? 'not loaded' }`,
		`Stage:             ${ error.stage }`,
		`Starting version:  ${ versions.starting }`,
		`Candidate version: ${ versions.candidate }`,
		`Problem:           ${ error.message }`,
		...error.failures.map( ( failure ) => `  ✗ ${ failure }` ),
	];
	if ( error.details ) {
		lines.push( '', error.details );
	}
	errorLogger( lines.join( '\n' ) );
}

function asStageError( error, stage, signal ) {
	if ( error instanceof UpgradeTestError && error.stage ) {
		return error;
	}
	if ( signal.aborted ) {
		const name = signal.reason;
		return new UpgradeTestError( `Interrupted by ${ name }.`, {
			stage,
			exitCode: 128 + ( constants.signals[ name ] ?? 0 ),
		} );
	}
	const failure =
		error instanceof UpgradeTestError
			? error
			: new UpgradeTestError( error.message, { details: error.stack } );
	failure.stage ??= stage;
	return failure;
}

/**
 * Runs one scenario.
 *
 * @param {Object}      input
 * @param {Object}      input.options         From parseArguments().
 * @param {string}      input.rootDirectory   Repository root.
 * @param {string}      input.cwd             Base of relative argument paths.
 * @param {Object}      input.env             Process environment.
 * @param {AbortSignal} input.signal          Interrupts the run; its reason is the signal name.
 * @param {Object}      input.executor        Stops with `signal`.
 * @param {Object}      input.cleanupExecutor Doesn't.
 * @param {Function}    input.fetchImpl       fetch().
 * @param {Function}    input.siteFactory     createSite().
 * @param {string}      input.projectName     Compose project.
 * @param {Function}    input.logger          Progress.
 * @param {Function}    input.errorLogger     Failures.
 * @return {Promise<number>} Exit code.
 */
export async function runUpgradeTest( {
	options,
	rootDirectory,
	cwd = rootDirectory,
	env = process.env,
	signal = new AbortController().signal,
	executor,
	cleanupExecutor = executor,
	fetchImpl = fetch,
	siteFactory = createSite,
	projectName = createProjectName(),
	logger = console.log,
	errorLogger = console.error,
} ) {
	const supportDirectory = join( rootDirectory, SUPPORT_DIRECTORY );
	const run = {
		options,
		rootDirectory,
		cwd,
		signal,
		executor,
		fetchImpl,
		logger,
		scenario: null,
		site: null,
		siteOwned: false,
		directories: [],
		versions: { starting: UNREAD_VERSION, candidate: UNREAD_VERSION },
		async temporary( name ) {
			const directory = await mkdtemp(
				join( tmpdir(), `${ projectName }-${ name }-` )
			);
			run.directories.push( directory );
			return directory;
		},
		async stage( name, callback ) {
			try {
				signal.throwIfAborted();
				logger( `\n==> ${ name }` );
				const result = await callback();
				signal.throwIfAborted();
				return result;
			} catch ( error ) {
				throw asStageError( error, name, signal );
			}
		},
	};

	let failure = null;
	try {
		run.scenario = await run.stage( 'Scenario', async () => {
			const scenario = await loadScenario(
				options.scenario
					? resolve( cwd, options.scenario )
					: join( rootDirectory, DEFAULT_SCENARIO )
			);
			logger( `  ${ scenario.name }` );
			return scenario;
		} );
		run.versions.starting = run.scenario.startingRelease.version;
		// Readable by the containers' user, unlike mkdtemp's default.
		run.runDirectory = await run.temporary( 'run' );
		await chmod( run.runDirectory, 0o755 );
		run.site = siteFactory( {
			projectName,
			supportDirectory,
			runDirectory: run.runDirectory,
			dataset: run.scenario.dataset,
			executor,
			cleanupExecutor,
			env,
		} );
		await run.stage( 'Disposable site', async () => {
			await run.site.assertLocalEngine();
			await run.site.assertIsolated();
			await run.site.assertUnused();
			logger( `  Compose project: ${ projectName }` );
		} );
		const archives = await prepareArchives( run );
		run.siteOwned = true;
		await upgradeSite( run, archives );
	} catch ( error ) {
		failure = asStageError( error, 'Preparation', signal );
	}

	if ( failure ) {
		reportFailure( failure, run, errorLogger );
		const logs = run.siteOwned ? await run.site.logs() : '';
		if ( logs ) {
			errorLogger( `\nLast WordPress log lines:\n${ logs }` );
		}
	}

	logger( '\n==> Cleanup' );
	const left = await cleanUp( run );
	if ( left.length ) {
		reportFailure(
			new UpgradeTestError( 'Not everything could be removed.', {
				stage: 'Cleanup',
				failures: left,
			} ),
			run,
			errorLogger
		);
		return failure?.exitCode ?? 1;
	}
	logger( '  Containers, volumes, network and temporary files removed.' );
	if ( failure ) {
		return failure.exitCode;
	}

	logger(
		`\nUPGRADE TEST PASSED: ${ run.scenario.name }, ${ run.versions.starting } → ${ run.versions.candidate }`
	);
	return 0;
}

async function main() {
	let options;
	try {
		options = parseArguments( process.argv.slice( 2 ) );
	} catch ( error ) {
		console.error( error.message );
		return error.exitCode ?? 1;
	}
	if ( options.help ) {
		console.log( USAGE );
		return 0;
	}

	const controller = new AbortController();
	for ( const name of [ 'SIGINT', 'SIGTERM', 'SIGHUP' ] ) {
		process.on( name, () => {
			if ( ! controller.signal.aborted ) {
				console.error( `\n${ name } received, cleaning up…` );
				controller.abort( name );
			}
		} );
	}

	const rootDirectory = fileURLToPath( new URL( '..', import.meta.url ) );
	const env = childEnvironment( process.env );
	return runUpgradeTest( {
		options,
		rootDirectory: resolve( rootDirectory ),
		cwd: process.env.INIT_CWD ?? process.cwd(),
		env,
		signal: controller.signal,
		executor: createExecutor( {
			cwd: rootDirectory,
			env,
			signal: controller.signal,
		} ),
		cleanupExecutor: createExecutor( { cwd: rootDirectory, env } ),
	} );
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	process.exitCode = await main();
}
