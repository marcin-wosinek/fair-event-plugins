#!/usr/bin/env node

/**
 * Sync Changelog to readme.txt
 *
 * This script reads CHANGELOG.md from each plugin workspace
 * and syncs the content to the == Changelog == section in readme.txt
 */

import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { pathToFileURL } from 'url';

const __filename = fileURLToPath( import.meta.url );
const __dirname = dirname( __filename );
const rootDir = join( __dirname, '..' );

// Plugin configurations. Every plugin workspace must be listed here or in
// CHANGELOG_EXCLUSIONS; validate:plugin-coverage enforces it.
export const plugins = [
	{
		name: 'fair-audience',
		changelogPath: 'fair-audience/CHANGELOG.md',
		readmeFiles: [ 'fair-audience/readme.txt' ],
	},
	{
		name: 'fair-finance',
		changelogPath: 'fair-finance/CHANGELOG.md',
		readmeFiles: [ 'fair-finance/readme.txt' ],
	},
	{
		name: 'fair-payments-connector-experimental',
		changelogPath: 'fair-payments-connector-experimental/CHANGELOG.md',
		readmeFiles: [ 'fair-payments-connector-experimental/readme.txt' ],
	},
	{
		name: 'fair-form',
		changelogPath: 'fair-form/CHANGELOG.md',
		readmeFiles: [ 'fair-form/readme.txt' ],
	},
	{
		name: 'fair-audience-experimental',
		changelogPath: 'fair-audience-experimental/CHANGELOG.md',
		readmeFiles: [ 'fair-audience-experimental/readme.txt' ],
	},
	{
		name: 'fair-calendar-button',
		changelogPath: 'fair-calendar-button/CHANGELOG.md',
		readmeFiles: [ 'fair-calendar-button/readme.txt' ],
	},
];

const LINKED =
	'readme.txt links to CHANGELOG.md on GitHub instead of inlining the changelog';
const MANUAL = 'readme.txt changelog is maintained by hand';

/**
 * Plugin workspaces whose readme.txt changelog this script must not touch,
 * with the reason.
 */
export const CHANGELOG_EXCLUSIONS = {
	'fair-events': LINKED,
	'fair-payments-connector': LINKED,
	'fair-timetable': LINKED,
	'fair-platform': MANUAL,
	'fair-events-experimental': MANUAL,
};

/**
 * Extract changelog content from CHANGELOG.md
 * Gets everything from the first ## version header onwards
 *
 * @param {string} content - CHANGELOG.md content
 * @returns {string} Extracted changelog entries
 */
function extractChangelogContent( content ) {
	// Find the first version header (## followed by version number)
	const versionHeaderRegex = /^## \d+\.\d+\.\d+/m;
	const match = content.match( versionHeaderRegex );

	if ( ! match ) {
		return '';
	}

	// Get everything from the first version header onwards
	const startIndex = content.indexOf( match[ 0 ] );
	let changelogContent = content.substring( startIndex );

	// Remove the "# package-name" header if it exists at the beginning
	changelogContent = changelogContent.replace( /^# [^\n]+\n\n/, '' );

	return changelogContent.trim();
}

/**
 * Update readme.txt with changelog content
 *
 * @param {string} readmeContent - readme.txt content
 * @param {string} changelogContent - Changelog content to insert
 * @returns {string} Updated readme.txt content
 */
function updateReadmeChangelog( readmeContent, changelogContent ) {
	// Find the == Changelog == section
	const changelogSectionRegex = /== Changelog ==/i;
	const match = readmeContent.match( changelogSectionRegex );

	if ( ! match ) {
		console.log( '   ⚠️  No == Changelog == section found in readme.txt' );
		return readmeContent;
	}

	const changelogStartIndex = readmeContent.indexOf( match[ 0 ] );

	// Find the next section (== something ==) or end of file
	const nextSectionRegex = /\n== [^=]+ ==/;
	const afterChangelog = readmeContent.substring(
		changelogStartIndex + match[ 0 ].length
	);
	const nextSectionMatch = afterChangelog.match( nextSectionRegex );

	let beforeChangelog = readmeContent.substring( 0, changelogStartIndex );
	let afterChangelogSection = '';

	if ( nextSectionMatch ) {
		const nextSectionIndex =
			changelogStartIndex +
			match[ 0 ].length +
			afterChangelog.indexOf( nextSectionMatch[ 0 ] );
		afterChangelogSection = readmeContent.substring( nextSectionIndex );
	}

	// Construct new content
	return (
		beforeChangelog +
		'== Changelog ==\n\n' +
		changelogContent +
		'\n' +
		afterChangelogSection
	);
}

/**
 * Main sync function
 */
function syncChangelogs() {
	console.log( '📋 Syncing changelogs to readme.txt files...\n' );

	let updatedCount = 0;

	for ( const plugin of plugins ) {
		try {
			console.log( `📦 ${ plugin.name }` );

			// Read CHANGELOG.md
			const changelogPath = join( rootDir, plugin.changelogPath );
			let changelogContent;

			try {
				const fullChangelogContent = readFileSync(
					changelogPath,
					'utf8'
				);
				changelogContent =
					extractChangelogContent( fullChangelogContent );

				if ( ! changelogContent ) {
					console.log(
						'   ⚠️  No version entries found in CHANGELOG.md'
					);
					console.log( '' );
					continue;
				}
			} catch ( error ) {
				console.log(
					`   ⏭️  CHANGELOG.md not found, skipping: ${ error.message }`
				);
				console.log( '' );
				continue;
			}

			// Update each readme file
			for ( const readmeFile of plugin.readmeFiles ) {
				const readmeFilePath = join( rootDir, readmeFile );

				try {
					// Read current content
					const originalContent = readFileSync(
						readmeFilePath,
						'utf8'
					);

					// Update changelog section
					const updatedContent = updateReadmeChangelog(
						originalContent,
						changelogContent
					);

					// Only write if content changed
					if ( originalContent !== updatedContent ) {
						writeFileSync( readmeFilePath, updatedContent, 'utf8' );
						console.log( `   ✅ Updated ${ readmeFile }` );
						updatedCount++;
					} else {
						console.log(
							`   ⏭️  ${ readmeFile } already up to date`
						);
					}
				} catch ( error ) {
					console.error(
						`   ❌ Error updating ${ readmeFile }:`,
						error.message
					);
				}
			}
		} catch ( error ) {
			console.error(
				`❌ Error processing ${ plugin.name }:`,
				error.message
			);
		}

		console.log( '' ); // Empty line for readability
	}

	console.log( `🎉 Sync complete! Updated ${ updatedCount } file(s).` );
}

// Run the sync when executed directly (the config is also imported by
// scripts/validate-plugin-coverage.mjs).
if (
	process.argv[ 1 ] &&
	import.meta.url === pathToFileURL( process.argv[ 1 ] ).href
) {
	syncChangelogs();
}
