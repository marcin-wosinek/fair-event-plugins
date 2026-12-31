/**
 * The disposable WordPress site of one `npm run test:upgrade` run: a Compose
 * project of its own, created and removed by that run.
 */

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

import { isLocalDockerHost } from '../reset-demo.mjs';
import { PLUGIN } from './archives.mjs';
import { UpgradeTestError, lastLines, must, refusal } from './errors.mjs';

const WORDPRESS_ROOT = '/var/www/html';
const PLUGINS_DIRECTORY = `${ WORDPRESS_ROOT }/wp-content/plugins`;
const MU_PLUGINS_DIRECTORY = `${ WORDPRESS_ROOT }/wp-content/mu-plugins`;
const SITE_URL = 'http://wordpress';
const RESULT_PREFIX = 'UPGRADE_RESULT:';
const START_TIMEOUT_SECONDS = '300';
// Apache's own notices and the health check's requests.
const LOG_NOISE = /\bAH\d{5}: |"GET \/license\.txt /;
const PROJECT_LABEL = 'com.docker.compose.project';

export function createProjectName() {
	return `fair-upgrade-${ randomBytes( 6 ).toString( 'hex' ) }`;
}

/**
 * Checks that the resolved Compose file can't reach, or be reached from,
 * anything outside the run.
 *
 * @param {Object}   config      `docker compose config --format json`.
 * @param {string}   projectName Compose project of the run.
 * @param {string[]} mounts      Host directories the run may mount.
 */
export function validateComposeConfig( config, projectName, mounts ) {
	const problems = [];
	for ( const [ name, service ] of Object.entries( config.services ?? {} ) ) {
		problems.push( ...serviceProblems( name, service, mounts ) );
	}
	for ( const [ key, network ] of Object.entries( config.networks ?? {} ) ) {
		if ( ! network.internal || network.external ) {
			problems.push( `network "${ key }" is not internal to the run` );
		}
	}
	for ( const [ key, volume ] of Object.entries( config.volumes ?? {} ) ) {
		if (
			volume.external ||
			volume.name !== `${ projectName }_${ key }` ||
			Object.keys( volume.driver_opts ?? {} ).length
		) {
			problems.push( `volume "${ key }" does not belong to the run` );
		}
	}
	if ( config.name !== projectName ) {
		problems.push( `project name is "${ config.name }"` );
	}
	if ( problems.length ) {
		throw refusal(
			'The Compose file is not an isolated disposable site.',
			problems.join( '\n' )
		);
	}
}

function serviceProblems( name, service, mounts ) {
	const problems = [];
	if ( service.ports?.length ) {
		problems.push( `service "${ name }" publishes ports` );
	}
	if ( service.network_mode ) {
		problems.push( `service "${ name }" sets a network mode` );
	}
	for ( const mount of service.volumes ?? [] ) {
		if (
			mount.type === 'bind' &&
			! ( mount.read_only && mounts.includes( mount.source ) )
		) {
			problems.push( `service "${ name }" mounts ${ mount.source }` );
		}
	}
	return problems;
}

/**
 * @param {string} stdout Output of support/harness.php.
 * @return {Object|null} { checks, data, error }, or null without a result line.
 */
export function parseResult( stdout ) {
	const line = stdout
		.split( '\n' )
		.findLast( ( text ) => text.startsWith( RESULT_PREFIX ) );
	return line ? JSON.parse( line.slice( RESULT_PREFIX.length ) ) : null;
}

/**
 * @param {string} headers Response headers from curl.
 * @return {{status: number, loadedVersion: string|null}} What the request reports.
 */
export function parseResponse( headers ) {
	return {
		status: Number( /^HTTP\/\S+ (\d+)/.exec( headers )?.[ 1 ] ?? 0 ),
		loadedVersion:
			/^x-fair-events-loaded: *(\S+)/im.exec( headers )?.[ 1 ] ?? null,
	};
}

/**
 * @param {Object} options
 * @param {string} options.projectName      Compose project of the run.
 * @param {string} options.supportDirectory tests/upgrade.
 * @param {string} options.runDirectory     Temporary directory of the run.
 * @param {string} options.dataset          Dataset directory.
 * @param {Object} options.executor         Stops when the run is interrupted.
 * @param {Object} options.cleanupExecutor  Keeps working after an interruption.
 * @param {Object} options.env              Process environment.
 * @return {Object} Operations on the site.
 */
export function createSite( {
	projectName,
	supportDirectory,
	runDirectory,
	dataset,
	executor,
	cleanupExecutor,
	env,
} ) {
	const mounts = {
		UPGRADE_RUN_DIR: runDirectory,
		UPGRADE_DATASET_DIR: dataset,
		UPGRADE_SUPPORT_DIR: join( supportDirectory, 'support' ),
	};
	const composeWith = ( runner, args ) =>
		runner.run(
			'docker',
			[
				'compose',
				'-f',
				join( supportDirectory, 'compose.yml' ),
				'-p',
				projectName,
				...args,
			],
			{ env: mounts }
		);
	const compose = ( ...args ) => composeWith( executor, args );
	const inCli = ( ...args ) => compose( 'exec', '-T', 'wpcli', ...args );
	const wp = ( ...args ) => inCli( 'wp', ...args );

	const ownedBy = async ( runner, args ) => {
		const found = await must(
			'Could not list Docker resources.',
			runner.run( 'docker', [
				...args,
				'--filter',
				`label=${ PROJECT_LABEL }=${ projectName }`,
				'--quiet',
			] )
		);
		return found.stdout.split( '\n' ).filter( Boolean );
	};
	const resources = async ( runner ) => {
		const containers = await ownedBy( runner, [ 'ps', '--all' ] );
		const volumes = await ownedBy( runner, [ 'volume', 'ls' ] );
		const networks = await ownedBy( runner, [ 'network', 'ls' ] );
		return [
			...containers.map( ( id ) => `container ${ id }` ),
			...volumes.map( ( id ) => `volume ${ id }` ),
			...networks.map( ( id ) => `network ${ id }` ),
		];
	};

	return {
		async assertLocalEngine() {
			if ( env.DOCKER_HOST && ! isLocalDockerHost( env.DOCKER_HOST ) ) {
				throw refusal(
					`DOCKER_HOST points to a remote engine (${ env.DOCKER_HOST }). Unset it.`
				);
			}
			const context = await executor.run( 'docker', [
				'context',
				'inspect',
				'--format',
				'{{.Endpoints.docker.Host}}',
			] );
			const host = context.stdout.trim();
			if ( context.code !== 0 || ! isLocalDockerHost( host ) ) {
				throw refusal(
					`Docker is not available as a local engine (${ host || 'unknown' }).`,
					lastLines( context.stderr )
				);
			}
		},

		async assertIsolated() {
			const config = await must(
				'The Compose file could not be resolved.',
				compose( 'config', '--format', 'json' )
			);
			validateComposeConfig(
				JSON.parse( config.stdout ),
				projectName,
				Object.values( mounts )
			);
		},

		async assertUnused() {
			const existing = await resources( executor );
			if ( existing.length ) {
				throw refusal(
					`The Compose project ${ projectName } already exists. Nothing was changed.`,
					existing.join( '\n' )
				);
			}
		},

		async start() {
			await must(
				'The containers did not start.',
				compose(
					'up',
					'--detach',
					'--wait',
					'--wait-timeout',
					START_TIMEOUT_SECONDS
				)
			);
			await must(
				'Could not install the mail and HTTP guard.',
				inCli(
					'sh',
					'-c',
					`mkdir -p ${ MU_PLUGINS_DIRECTORY } && cp /upgrade-support/fair-upgrade-guard.php ${ MU_PLUGINS_DIRECTORY }/`
				)
			);
			await must(
				'Could not install WordPress.',
				wp(
					'core',
					'install',
					`--url=${ SITE_URL }`,
					'--title=Upgrade test',
					'--admin_user=upgrade',
					`--admin_password=${ randomBytes( 12 ).toString( 'hex' ) }`,
					'--admin_email=admin@example.test',
					'--skip-email'
				)
			);
		},

		/**
		 * Replaces the plugin directory with the one unpacked in
		 * `<run directory>/<name>`, leaving no file of the previous one.
		 *
		 * @param {string} name `starting` or `candidate`.
		 */
		async installFiles( name ) {
			const target = `${ PLUGINS_DIRECTORY }/${ PLUGIN }`;
			await must(
				`Could not copy the ${ name } plugin files.`,
				inCli(
					'sh',
					'-c',
					`rm -rf ${ target } && cp -R /upgrade-run/${ name }/${ PLUGIN } ${ target }`
				)
			);
			// Apache would keep serving the previous files from its opcode
			// cache for a moment, and could mix them with the new ones.
			await must(
				'WordPress did not come back after the plugin files changed.',
				compose( 'restart', '--timeout', '2', 'wordpress' )
			);
			await must(
				'WordPress did not come back after the plugin files changed.',
				compose(
					'up',
					'--detach',
					'--wait',
					'--no-recreate',
					'wordpress'
				)
			);
		},

		async activate() {
			await must(
				'Could not activate Fair Events.',
				wp( 'plugin', 'activate', PLUGIN )
			);
		},

		/**
		 * One request through the web server: a normal plugin startup.
		 *
		 * @return {Promise<Object>} { status, loadedVersion }.
		 */
		async request() {
			const response = await must(
				'WordPress did not answer.',
				compose(
					'exec',
					'-T',
					'wordpress',
					'curl',
					'-sS',
					'--max-time',
					'180',
					'-D',
					'-',
					'-o',
					'/dev/null',
					`${ SITE_URL }/`
				)
			);
			return parseResponse( response.stdout );
		},

		/**
		 * Runs one step of support/harness.php.
		 *
		 * @param {string}   step              Step name.
		 * @param {Object}   options
		 * @param {string[]} options.args      Step arguments.
		 * @param {boolean}  options.noPlugins Don't load Fair Events.
		 * @return {Promise<Object>} { checks, data }.
		 */
		async runStep( step, { args = [], noPlugins = false } = {} ) {
			const run = await wp(
				'eval-file',
				'/upgrade-support/harness.php',
				step,
				...args,
				...( noPlugins ? [ '--skip-plugins', '--skip-themes' ] : [] )
			);
			const result = parseResult( run.stdout );
			if ( ! result || result.error ) {
				throw new UpgradeTestError(
					result?.error ??
						`The "${ step }" step ended without a result.`,
					{ details: lastLines( `${ run.stdout }\n${ run.stderr }` ) }
				);
			}
			return result;
		},

		// What WordPress and PHP logged, without Apache's noise.
		async logs() {
			const logs = await composeWith( cleanupExecutor, [
				'logs',
				'--no-color',
				'--no-log-prefix',
				'wordpress',
			] );
			return lastLines(
				logs.stdout
					.split( '\n' )
					.filter( ( line ) => ! LOG_NOISE.test( line ) )
					.join( '\n' )
			);
		},

		/**
		 * Removes the run's containers, volumes and network.
		 *
		 * @return {Promise<string[]>} What is still there; empty when clean.
		 */
		async remove() {
			// An interrupted `up` can finish creating a container just after
			// the first pass.
			for ( let attempt = 1; attempt <= 2; attempt++ ) {
				await composeWith( cleanupExecutor, [
					'down',
					'--volumes',
					'--remove-orphans',
					'--timeout',
					'2',
				] );
				const left = await resources( cleanupExecutor );
				if ( ! left.length || attempt === 2 ) {
					return left;
				}
			}
			return [];
		},
	};
}
