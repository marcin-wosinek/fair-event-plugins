import assert from 'node:assert/strict';
import {
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { validateAgentWorkflows } from '../validate-agent-workflows.mjs';

function fixture() {
	const root = mkdtempSync( path.join( tmpdir(), 'agent-workflows-' ) );
	for ( const relative of [
		'.agents',
		'.claude',
		'.codex',
		'scripts',
		'AGENTS.md',
		'BUSINESS_DATA_OWNERSHIP.md',
		'COMMIT_GUIDE.md',
		'TICKETS.md',
		'TESTING.md',
	] ) {
		cpSync( relative, path.join( root, relative ), { recursive: true } );
	}
	return root;
}

function withFixture( callback ) {
	const root = fixture();
	try {
		callback( root );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
}

test( 'accepts all valid workflow pairs and hook configurations', () => {
	withFixture( ( root ) =>
		assert.deepEqual( validateAgentWorkflows( root ), [] )
	);
} );

test( 'detects a missing canonical skill', () => {
	withFixture( ( root ) => {
		rmSync( path.join( root, '.agents/skills/pr/SKILL.md' ) );
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/Missing canonical skill/
		);
	} );
} );

test( 'detects a missing adapter', () => {
	withFixture( ( root ) => {
		rmSync( path.join( root, '.claude/commands/pr.md' ) );
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/Missing Claude adapter/
		);
	} );
} );

test( 'detects a broken canonical reference', () => {
	withFixture( ( root ) => {
		const file = path.join( root, '.claude/commands/pr.md' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace(
				'/pr/SKILL.md',
				'/release/SKILL.md'
			)
		);
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/must reference/
		);
	} );
} );

test( 'detects duplicated adapter instructions', () => {
	withFixture( ( root ) => {
		const file = path.join( root, '.claude/commands/pr.md' );
		writeFileSync(
			file,
			`${ readFileSync( file, 'utf8' ) }\n- Also stage every file.\n`
		);
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/substantive workflow instructions/
		);
	} );
} );

test( 'detects mismatched skill frontmatter', () => {
	withFixture( ( root ) => {
		const file = path.join( root, '.agents/skills/pr/SKILL.md' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace( 'name: pr', 'name: release' )
		);
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/frontmatter name must be pr/
		);
	} );
} );

test( 'detects a missing iteration configuration safety guard', () => {
	withFixture( ( root ) => {
		const file = path.join( root, '.agents/skills/write-ticket/SKILL.md' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace(
				'Never call `updateProjectV2Field`',
				'Do not change the iteration configuration'
			)
		);
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/Missing iteration configuration safety guard/
		);
	} );
} );

test( 'detects a missing status transition in each ticket workflow', () => {
	for ( const [ workflow, status ] of [
		[ 'plan-ticket', 'Ready' ],
		[ 'reopen-ticket', 'Ready' ],
		[ 'make-pr', 'Implementation' ],
	] ) {
		withFixture( ( root ) => {
			const file = path.join(
				root,
				`.agents/skills/${ workflow }/SKILL.md`
			);
			writeFileSync(
				file,
				readFileSync( file, 'utf8' ).replace(
					`project status to ${ status }`,
					'project status'
				)
			);
			assert.match(
				validateAgentWorkflows( root ).join( '\n' ),
				new RegExp( `Missing verified ${ status } status transition` )
			);
		} );
	}
} );

test( 'detects a missing status transition procedure', () => {
	withFixture( ( root ) => {
		const file = path.join( root, 'TICKETS.md' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace(
				'## Project status transitions',
				'## Project status'
			)
		);
		assert.match(
			validateAgentWorkflows( root ).join( '\n' ),
			/Missing project status transition procedure/
		);
	} );
} );

test( 'detects a missing SonarQube review step or procedure', () => {
	for ( const [ relative, from, message ] of [
		[
			'.agents/skills/make-pr/SKILL.md',
			'`TESTING.md` § SonarQube review',
			/Missing SonarQube review step/,
		],
		[
			'TESTING.md',
			'### SonarQube review',
			/Missing SonarQube review procedure/,
		],
	] ) {
		withFixture( ( root ) => {
			const file = path.join( root, relative );
			writeFileSync(
				file,
				readFileSync( file, 'utf8' ).replace( from, 'Sonar' )
			);
			assert.match(
				validateAgentWorkflows( root ).join( '\n' ),
				message
			);
		} );
	}
} );

test( 'detects a missing cross-plugin ownership procedure', () => {
	withFixture( ( root ) => {
		const file = path.join( root, 'TESTING.md' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace(
				'### Cross-plugin ownership check',
				'### Ownership'
			)
		);
		assert.deepEqual( validateAgentWorkflows( root ), [
			'Missing cross-plugin ownership procedure: TESTING.md',
		] );
	} );
} );

test( 'detects a missing cross-plugin ownership rule', () => {
	for ( const link of [
		'./TESTING.md#cross-plugin-ownership-check',
		'./BUSINESS_DATA_OWNERSHIP.md',
	] ) {
		withFixture( ( root ) => {
			const file = path.join( root, 'AGENTS.md' );
			// The first occurrence is in the rule; the reference table
			// further down also links the ownership document.
			writeFileSync(
				file,
				readFileSync( file, 'utf8' ).replace( link, './OTHER.md' )
			);
			assert.deepEqual( validateAgentWorkflows( root ), [
				'Missing cross-plugin ownership rule: AGENTS.md',
			] );
		} );
	}
} );

test( 'detects a missing business data ownership reference', () => {
	withFixture( ( root ) => {
		rmSync( path.join( root, 'BUSINESS_DATA_OWNERSHIP.md' ) );
		assert.deepEqual( validateAgentWorkflows( root ), [
			'Missing business data ownership reference: BUSINESS_DATA_OWNERSHIP.md',
		] );
	} );
} );

test( 'detects a missing ownership check in each ticket workflow', () => {
	for ( const workflow of [ 'plan-ticket', 'reopen-ticket', 'make-pr' ] ) {
		withFixture( ( root ) => {
			const relative = `.agents/skills/${ workflow }/SKILL.md`;
			const file = path.join( root, relative );
			writeFileSync(
				file,
				readFileSync( file, 'utf8' ).replaceAll(
					'`TESTING.md` § Cross-plugin ownership check',
					'the ownership check'
				)
			);
			assert.deepEqual( validateAgentWorkflows( root ), [
				`Missing cross-plugin ownership check: ${ relative }`,
			] );
		} );
	}
} );

test( 'detects a missing rework rule in each document', () => {
	for ( const [ relative, rule ] of [
		[ 'TICKETS.md', '### Correction record' ],
		[ 'TICKETS.md', '| `integration-gap`' ],
		[ 'TICKETS.md', '- Confirmed interventions: ' ],
		[ 'COMMIT_GUIDE.md', '`Corrects: …`' ],
		[ '.agents/skills/reopen-ticket/SKILL.md', 'by its round ID' ],
		[ '.agents/skills/make-pr/SKILL.md', '`Primary ticket: #N`' ],
	] ) {
		withFixture( ( root ) => {
			const file = path.join( root, relative );
			writeFileSync(
				file,
				readFileSync( file, 'utf8' ).replaceAll( rule, '' )
			);
			assert.ok(
				validateAgentWorkflows( root ).includes(
					`Missing rework rule "${ rule }": ${ relative }`
				)
			);
		} );
	}
} );

test( 'detects a wrong hook platform or unsupported action', () => {
	withFixture( ( root ) => {
		const file = path.join( root, '.codex/hooks.json' );
		writeFileSync(
			file,
			readFileSync( file, 'utf8' ).replace(
				'codex guard',
				'claude rewrite'
			)
		);
		const errors = validateAgentWorkflows( root ).join( '\n' );
		assert.match(
			errors,
			/must invoke scripts\/agent-hook\.mjs codex guard/
		);
		assert.match( errors, /Unsupported shared hook invocation/ );
	} );
} );
