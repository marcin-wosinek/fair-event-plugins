#!/usr/bin/env node

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	CORRECTION_HEADING,
	COVERAGE_HEADING,
	INTERVENTION_HEADING,
	REASONS,
	UNCLASSIFIED,
} from './rework-report/records.mjs';

export const WORKFLOWS = [
	'write-epic',
	'refine-epic',
	'refine-sprint',
	'write-ticket',
	'plan-ticket',
	'reopen-ticket',
	'make-pr',
	'pr',
	'release',
	'translate',
	'new-plugin',
	'rebase',
];

const LEGACY_HOOKS = [
	'.claude/hooks/guard-generated-files.sh',
	'.claude/hooks/format-edited-file.sh',
	'.codex/hooks/guard-generated-files.sh',
	'.codex/hooks/format-edited-file.sh',
];

const ITERATION_CONFIGURATION_GUARD = 'Never call `updateProjectV2Field`';

const STATUS_TRANSITION_PROCEDURE = '## Project status transitions';

const SONAR_REVIEW_PROCEDURE = '### SonarQube review';

const SONAR_REVIEW_REFERENCE = '`TESTING.md` § SonarQube review';

const OWNERSHIP_CHECK_PROCEDURE = '### Cross-plugin ownership check';

const OWNERSHIP_CHECK_REFERENCE = '`TESTING.md` § Cross-plugin ownership check';

const OWNERSHIP_CHECK_RULE_LINKS = [
	'./TESTING.md#cross-plugin-ownership-check',
	'./BUSINESS_DATA_OWNERSHIP.md',
];

const OWNERSHIP_CHECK_WORKFLOWS = [ 'plan-ticket', 'reopen-ticket', 'make-pr' ];

const STATUS_TRANSITIONS = {
	'plan-ticket': 'Ready',
	'reopen-ticket': 'Ready',
	'make-pr': 'Implementation',
};

/** What the weekly rework report relies on (REWORK_PILOT.md). */
const REWORK_RULES = {
	'TICKETS.md': [
		'## Correction records',
		'## Intervention records',
		CORRECTION_HEADING,
		INTERVENTION_HEADING,
		COVERAGE_HEADING,
		'- Round: ',
		'- Reason: ',
		'- Original PR: ',
		'- ID: ',
		'- Type: ',
		'- Confirmed interventions: ',
		...[ ...REASONS, UNCLASSIFIED ].map(
			( reason ) => `| \`${ reason }\``
		),
	],
	'COMMIT_GUIDE.md': [
		'## Linking tickets and corrections',
		'`Primary ticket: #NNN`',
		'`Corrects: …`',
	],
	'.agents/skills/reopen-ticket/SKILL.md': [
		'`TICKETS.md` § Correction records',
		CORRECTION_HEADING,
		'one primary correction reason',
		'Keep every earlier reason label',
		'by its round ID',
	],
	'.agents/skills/make-pr/SKILL.md': [
		'`Primary ticket: #N`',
		'`Corrects:`',
		'`COMMIT_GUIDE.md` § Linking tickets and corrections',
		'`TICKETS.md` § Intervention records',
	],
};

function validateReworkRules( root ) {
	return Object.entries( REWORK_RULES )
		.filter( ( [ file ] ) => existsSync( path.join( root, file ) ) )
		.flatMap( ( [ file, rules ] ) => {
			const text = read( root, file );
			return rules
				.filter( ( rule ) => ! text.includes( rule ) )
				.map(
					( rule ) => `Missing rework rule "${ rule }": ${ file }`
				);
		} );
}

function read( root, relative ) {
	return readFileSync( path.join( root, relative ), 'utf8' );
}

function hookCommands( value ) {
	if ( Array.isArray( value ) ) {
		return value.flatMap( hookCommands );
	}
	if ( value && typeof value === 'object' ) {
		return Object.entries( value ).flatMap( ( [ key, child ] ) =>
			key === 'command' && typeof child === 'string'
				? [ child ]
				: hookCommands( child )
		);
	}
	return [];
}

export function validateAgentWorkflows( root ) {
	const errors = [];

	for ( const workflow of WORKFLOWS ) {
		const skillPath = `.agents/skills/${ workflow }/SKILL.md`;
		const adapterPath = `.claude/commands/${ workflow }.md`;
		if ( ! existsSync( path.join( root, skillPath ) ) ) {
			errors.push( `Missing canonical skill: ${ skillPath }` );
			continue;
		}
		const skill = read( root, skillPath );
		const frontmatter = skill.match( /^---\n([\s\S]*?)\n---/ );
		if (
			! frontmatter ||
			! new RegExp( `^name: ${ workflow }$`, 'm' ).test(
				frontmatter[ 1 ]
			)
		) {
			errors.push(
				`Canonical skill frontmatter name must be ${ workflow }: ${ skillPath }`
			);
		}

		if ( ! existsSync( path.join( root, adapterPath ) ) ) {
			errors.push( `Missing Claude adapter: ${ adapterPath }` );
			continue;
		}
		const adapter = read( root, adapterPath );
		const reference = `.agents/skills/${ workflow }/SKILL.md`;
		if ( ! adapter.includes( reference ) ) {
			errors.push(
				`Claude adapter must reference ${ reference }: ${ adapterPath }`
			);
		}
		if ( ! adapter.includes( '$ARGUMENTS' ) ) {
			errors.push(
				`Claude adapter must pass $ARGUMENTS: ${ adapterPath }`
			);
		}
		const body = adapter.replace( /^---\n[\s\S]*?\n---\n?/, '' ).trim();
		const bodyLines = body.split( '\n' ).filter( ( line ) => line.trim() );
		if ( bodyLines.length > 3 || /^(?:#|[-*]|\d+\.)\s/m.test( body ) ) {
			errors.push(
				`Claude adapter contains substantive workflow instructions: ${ adapterPath }`
			);
		}
	}

	for ( const legacyHook of LEGACY_HOOKS ) {
		if ( existsSync( path.join( root, legacyHook ) ) ) {
			errors.push(
				`Legacy hook implementation remains: ${ legacyHook }`
			);
		}
	}

	for ( const documentationPath of [
		'.agents/skills/write-ticket/SKILL.md',
		'TICKETS.md',
	] ) {
		if (
			! read( root, documentationPath ).includes(
				ITERATION_CONFIGURATION_GUARD
			)
		) {
			errors.push(
				`Missing iteration configuration safety guard: ${ documentationPath }`
			);
		}
	}

	if (
		! read( root, 'TICKETS.md' ).includes( STATUS_TRANSITION_PROCEDURE )
	) {
		errors.push(
			'Missing project status transition procedure: TICKETS.md'
		);
	}

	for ( const [ workflow, status ] of Object.entries( STATUS_TRANSITIONS ) ) {
		const skillPath = `.agents/skills/${ workflow }/SKILL.md`;
		if ( ! existsSync( path.join( root, skillPath ) ) ) {
			continue;
		}
		const skill = read( root, skillPath );
		if (
			! skill.includes( `project status to ${ status }` ) ||
			! skill.includes( '§ Project status transitions' ) ||
			! skill.includes( 'read the item back to verify' )
		) {
			errors.push(
				`Missing verified ${ status } status transition: ${ skillPath }`
			);
		}
	}

	if ( ! read( root, 'TESTING.md' ).includes( SONAR_REVIEW_PROCEDURE ) ) {
		errors.push( 'Missing SonarQube review procedure: TESTING.md' );
	}
	const makePrPath = '.agents/skills/make-pr/SKILL.md';
	if (
		existsSync( path.join( root, makePrPath ) ) &&
		! read( root, makePrPath ).includes( SONAR_REVIEW_REFERENCE )
	) {
		errors.push( `Missing SonarQube review step: ${ makePrPath }` );
	}
	if ( ! existsSync( path.join( root, 'scripts/sonar-review.mjs' ) ) ) {
		errors.push(
			'Missing SonarQube review helper: scripts/sonar-review.mjs'
		);
	}

	if ( ! read( root, 'TESTING.md' ).includes( OWNERSHIP_CHECK_PROCEDURE ) ) {
		errors.push( 'Missing cross-plugin ownership procedure: TESTING.md' );
	}
	if ( ! existsSync( path.join( root, 'BUSINESS_DATA_OWNERSHIP.md' ) ) ) {
		errors.push(
			'Missing business data ownership reference: BUSINESS_DATA_OWNERSHIP.md'
		);
	}
	const ownershipRule =
		read( root, 'AGENTS.md' )
			.split( /^(?=#{2,3} )/m )
			.find( ( section ) =>
				section.startsWith( OWNERSHIP_CHECK_PROCEDURE )
			) ?? '';
	if (
		! OWNERSHIP_CHECK_RULE_LINKS.every( ( link ) =>
			ownershipRule.includes( link )
		)
	) {
		errors.push( 'Missing cross-plugin ownership rule: AGENTS.md' );
	}
	for ( const workflow of OWNERSHIP_CHECK_WORKFLOWS ) {
		const skillPath = `.agents/skills/${ workflow }/SKILL.md`;
		if (
			existsSync( path.join( root, skillPath ) ) &&
			! read( root, skillPath ).includes( OWNERSHIP_CHECK_REFERENCE )
		) {
			errors.push(
				`Missing cross-plugin ownership check: ${ skillPath }`
			);
		}
	}

	errors.push( ...validateReworkRules( root ) );

	const runnerPath = 'scripts/agent-hook.mjs';
	if ( ! existsSync( path.join( root, runnerPath ) ) ) {
		errors.push( `Missing shared hook runner: ${ runnerPath }` );
	} else {
		for ( const [ configPath, platform ] of [
			[ '.claude/settings.json', 'claude' ],
			[ '.codex/hooks.json', 'codex' ],
		] ) {
			const config = read( root, configPath );
			const commands = hookCommands( JSON.parse( config ) ).filter(
				( command ) => command.includes( 'agent-hook.mjs' )
			);
			for ( const action of [ 'guard', 'format' ] ) {
				if (
					! commands.some( ( command ) =>
						command.endsWith( ` ${ platform } ${ action }` )
					)
				) {
					errors.push(
						`${ configPath } must invoke ${ runnerPath } ${ platform } ${ action }`
					);
				}
			}
			for ( const command of commands ) {
				if (
					! [ 'guard', 'format' ].some( ( action ) =>
						command.endsWith( ` ${ platform } ${ action }` )
					)
				) {
					errors.push(
						`Unsupported shared hook invocation in ${ configPath }: ${ command }`
					);
				}
			}
		}
	}

	for ( const configPath of [
		'.claude/settings.json',
		'.codex/hooks.json',
		'.codex/config.toml',
	] ) {
		const config = read( root, configPath );
		if ( /\/(?:Users|home)\/[^/\s"']+\//.test( config ) ) {
			errors.push( `Personal absolute path in ${ configPath }` );
		}
		if (
			/(?:api[_-]?key|token|password)\s*[=:]\s*["'][^"']+["']/i.test(
				config
			)
		) {
			errors.push( `Embedded credential in ${ configPath }` );
		}
	}

	return errors;
}

function main() {
	const root = process.argv[ 2 ]
		? path.resolve( process.argv[ 2 ] )
		: process.cwd();
	const errors = validateAgentWorkflows( root );
	if ( errors.length > 0 ) {
		process.stderr.write( `${ errors.join( '\n' ) }\n` );
		process.exitCode = 1;
		return;
	}
	process.stdout.write( 'Agent workflow validation passed.\n' );
}

if (
	process.argv[ 1 ] &&
	path.resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	main();
}
