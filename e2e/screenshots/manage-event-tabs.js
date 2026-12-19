/**
 * Manage Event screenshot manifest (#2043, #2816).
 *
 * MANAGE_EVENT_TABS has one entry per Manage Event tab, in tab order, and
 * MANAGE_EVENT_IMAGES one entry per screenshot: Overview has two. The tab
 * names come from the descriptors that plugins register on the
 * `fairEvents.manageEvent.tabs` filter.
 *
 * scripts/__tests__/manage-event-screenshots.test.mjs finds those in every
 * workspace and fails when a tab is registered but missing here, or listed
 * here but no longer registered. `ready` lists the demo data a tab must show
 * before it counts as loaded; see
 * e2e/mu-plugins/scripts/manage-event-demo.php for the data.
 */

export const SCENARIO = 'standalone-event';
export const LOCALE = 'en_US';
export const VIEWPORT = { name: 'desktop', width: 1280, height: 900 };

/**
 * @typedef {object} OverviewSection
 * @property {string}   name    Section name, as reported when it is wrong.
 * @property {boolean}  shown   Whether the image must show the section.
 * @property {Function} locator ( panel, demo ) => locators of its demo data,
 *                              or of the section itself when not shown.
 */

/**
 * @typedef {object} ManageEventImage
 * @property {string}            id               Names the file and the record.
 * @property {string}            tab              Tab name.
 * @property {string}            [variant]        Which version of the tab this is.
 * @property {boolean}           optionalFeatures Whether the features behind
 *                                                Marketing and the optional
 *                                                Overview sections are on.
 * @property {OverviewSection[]} sections         Optional sections to check.
 */

/**
 * @typedef {object} ManageEventTab
 * @property {string}   name          Canonical `tab` URL parameter.
 * @property {string}   title         Tab label in English.
 * @property {string}   plugin        Plugin that registers the tab.
 * @property {string[]} prerequisites What must hold for the tab to be offered.
 * @property {Function} ready         ( panel, demo ) => locators that must be visible.
 */

/** The card with the given heading, which holds optional Overview sections. */
const overviewCard = ( panel, title ) =>
	panel.locator( '.components-card, .fair-events-section-card' ).filter( {
		has: panel.page().getByRole( 'heading', { name: title, exact: true } ),
	} );

const ORGANIZER_AND_TEAM = 'Organizer and team';
const EVENT_PHOTOS = 'Event photos';

/** @type {OverviewSection[]} The optional sections, filled with demo data. */
const FILLED_OVERVIEW_SECTIONS = [
	{
		name: 'Organizer',
		shown: true,
		locator: ( panel, demo ) => [
			// The closed select shows its chosen option.
			overviewCard( panel, ORGANIZER_AND_TEAM )
				.getByRole( 'combobox', { name: 'Organizer', exact: true } )
				.filter( {
					has: panel.page().getByRole( 'option', {
						name: demo.organizer,
						exact: true,
						selected: true,
					} ),
				} ),
		],
	},
	{
		name: 'Team',
		shown: true,
		locator: ( panel, demo ) =>
			demo.teamMembers.map( ( name ) =>
				overviewCard( panel, ORGANIZER_AND_TEAM ).getByText( name, {
					exact: true,
				} )
			),
	},
	{
		name: 'Event images',
		shown: true,
		locator: ( panel, demo ) =>
			demo.photos.map( ( title, index ) =>
				overviewCard( panel, EVENT_PHOTOS ).getByRole( 'heading', {
					name: `${ index + 1 }. ${ title }`,
				} )
			),
	},
];

/** @type {OverviewSection[]} The same sections, switched off. */
const ABSENT_OVERVIEW_SECTIONS = [
	{
		name: 'Organizer',
		shown: false,
		locator: ( panel ) => [
			panel.getByRole( 'combobox', { name: 'Organizer', exact: true } ),
			panel.getByRole( 'button', { name: 'Save organizer' } ),
		],
	},
	{
		name: 'Team',
		shown: false,
		locator: ( panel ) => [
			panel.getByRole( 'heading', { name: ORGANIZER_AND_TEAM } ),
			panel.getByRole( 'link', { name: 'Manage team members' } ),
		],
	},
	{
		name: 'Event images',
		shown: false,
		locator: ( panel ) => [
			panel.getByRole( 'heading', { name: EVENT_PHOTOS } ),
		],
	},
];

/** @type {ManageEventTab[]} */
export const MANAGE_EVENT_TABS = [
	{
		name: 'event-details',
		title: 'Overview',
		plugin: 'fair-events',
		prerequisites: [ 'Always offered.' ],
		ready: ( panel ) => [
			panel.getByRole( 'heading', { name: 'Details' } ),
			panel.getByRole( 'button', { name: 'Save event details' } ),
		],
	},
	{
		name: 'prices',
		title: 'Prices',
		plugin: 'fair-events',
		prerequisites: [
			'Fair Events Ticketing feature on.',
			'Not a generated series occurrence or a link-only event.',
		],
		// Period headers carry their sale dates too (#2634): match by name.
		ready: ( panel ) => [
			panel.getByRole( 'columnheader', { name: /^Early bird\b/ } ),
			panel.getByRole( 'columnheader', { name: /^Regular\b/ } ),
		],
	},
	{
		name: 'schedule',
		title: 'Schedule',
		plugin: 'fair-events-experimental',
		prerequisites: [
			'Fair Events Experimental active.',
			'Schedule switched on for the event (Schedule tab).',
		],
		ready: ( panel, demo ) => [
			panel.getByText( demo.workshop, { exact: true } ).first(),
			panel.getByText( 'Evening social with live band' ).first(),
		],
	},
	{
		name: 'list',
		title: 'List',
		plugin: 'fair-events',
		prerequisites: [
			'Fair Events Ticketing feature on.',
			'Not a link-only event.',
		],
		ready: ( panel, demo ) => [
			panel.getByRole( 'cell', { name: demo.firstParticipant } ),
		],
	},
	{
		// Shares List's order, so it follows the built-in tab.
		name: 'marketing-assets',
		title: 'Marketing',
		plugin: 'fair-events-experimental',
		prerequisites: [
			'Fair Events and Fair Events Experimental active.',
			'Fair Events Experimental Marketing assets feature on.',
			'Viewed by an administrator (manage_options).',
		],
		ready: ( panel, demo ) => [
			...demo.marketing.production.map( ( label ) =>
				panel
					.getByRole( 'region', { name: 'Production', exact: true } )
					.getByRole( 'heading', { name: label, level: 3 } )
			),
			...demo.marketing.ready.map( ( label ) =>
				panel
					.getByRole( 'region', {
						name: 'Ready to publish',
						exact: true,
					} )
					.getByRole( 'heading', { name: label, level: 3 } )
			),
			// The counts also rule out "Nothing in production".
			panel.getByText(
				`${ demo.marketing.production.length } in Production · ${ demo.marketing.ready.length } ready to publish`
			),
		],
	},
	{
		name: 'messages',
		title: 'Messages',
		plugin: 'fair-events',
		prerequisites: [
			'Fair Events Ticketing feature on.',
			'Not a generated series occurrence or a link-only event (otherwise the tab only explains why).',
		],
		ready: ( panel ) => [
			panel.getByRole( 'heading', {
				name: 'Booking confirmation message',
			} ),
			panel.getByRole( 'button', { name: 'Save message' } ),
		],
	},
	{
		name: 'groups',
		title: 'Groups',
		plugin: 'fair-audience-experimental',
		prerequisites: [
			'Fair Events Experimental and Fair Audience Experimental active.',
			'Fair Events Ticketing and Experimental Ticketing extensions on.',
			'Fair Audience Experimental Groups and Manage Event extensions on.',
		],
		ready: ( panel, demo ) => [
			panel.getByRole( 'heading', { name: demo.groupName } ),
			panel.getByText( 'Discount: 50%' ),
		],
	},
	{
		name: 'audience',
		title: 'Audience',
		plugin: 'fair-audience',
		prerequisites: [ 'Fair Audience active.', 'Not a link-only event.' ],
		ready: ( panel, demo ) => [
			panel.getByText( demo.firstParticipant, { exact: true } ).first(),
		],
	},
	{
		name: 'mailings',
		title: 'Mailings',
		plugin: 'fair-audience-experimental',
		prerequisites: [
			'Fair Audience and Fair Audience Experimental active.',
			'Fair Events Experimental Mailings feature on.',
			'Fair Audience Experimental Manage Event extensions on.',
		],
		ready: ( panel, demo ) => [
			panel.getByText( demo.mailingSubject, { exact: true } ).first(),
			panel.getByText(
				`${ demo.paidTickets } recipient(s) match right now.`
			),
		],
	},
	{
		name: 'statistics',
		title: 'Statistics',
		plugin: 'fair-events',
		prerequisites: [
			'Fair Audience active (it provides ticket and payment data).',
			'Viewed by an administrator (manage_options).',
		],
		ready: ( panel, demo ) => [
			panel.getByText( `${ demo.paidTickets } tickets`, { exact: true } ),
			// Both cumulative charts have drawn their area, the bar charts a bar.
			panel.locator( '.recharts-area-area' ).nth( 1 ),
			panel.locator( '.recharts-bar-rectangle' ).first(),
			panel.getByRole( 'heading', { name: 'Tickets per activity' } ),
		],
	},
	{
		name: 'finance',
		title: 'Finance',
		plugin: 'fair-events',
		prerequisites: [ 'Fair Finance active.', 'Not a link-only event.' ],
		// Details are collapsed on arrival (#2398): the event result is
		// what the tab shows first.
		ready: ( panel ) => [
			panel.getByTestId( 'finance-headline' ),
			panel.getByRole( 'button', { name: /^Expenses \(/ } ),
		],
	},
	{
		name: 'admin',
		title: 'Admin',
		plugin: 'fair-events',
		prerequisites: [ 'Always offered.' ],
		ready: ( panel ) => [
			panel.getByRole( 'link', { name: 'Copy event' } ),
			panel.getByRole( 'button', { name: 'Delete Event' } ),
		],
	},
];

/** Versions of a tab shown in more than one image, by tab name. */
const IMAGE_VARIANTS = {
	'event-details': [
		{
			id: 'event-details-basic',
			variant: 'basic',
			optionalFeatures: false,
			sections: ABSENT_OVERVIEW_SECTIONS,
		},
		{
			id: 'event-details',
			variant: 'full',
			optionalFeatures: true,
			sections: FILLED_OVERVIEW_SECTIONS,
		},
	],
};

/** @type {ManageEventImage[]} Every screenshot of the set, in file order. */
export const MANAGE_EVENT_IMAGES = MANAGE_EVENT_TABS.flatMap( ( { name } ) =>
	(
		IMAGE_VARIANTS[ name ] ?? [
			{ id: name, optionalFeatures: true, sections: [] },
		]
	).map( ( image ) => ( { ...image, tab: name } ) )
);

/**
 * The manifest entry of the tab an image shows.
 *
 * @param {ManageEventImage} image Image entry.
 * @return {ManageEventTab} Tab entry.
 */
export function tabOf( image ) {
	return MANAGE_EVENT_TABS.find( ( tab ) => tab.name === image.tab );
}

/**
 * Title of an image, e.g. `Overview (basic)`.
 *
 * @param {ManageEventImage} image Image entry.
 * @return {string} Title.
 */
export function imageTitle( image ) {
	const { title } = tabOf( image );
	return image.variant ? `${ title } (${ image.variant })` : title;
}

/**
 * Stable screenshot filename, e.g. `04-schedule.png`.
 *
 * @param {ManageEventImage} image Image entry.
 * @return {string} Filename.
 */
export function screenshotFilename( image ) {
	const position = MANAGE_EVENT_IMAGES.indexOf( image ) + 1;
	return `${ String( position ).padStart( 2, '0' ) }-${ image.id }.png`;
}

/**
 * Compare the tabs Manage Event offers with the manifest.
 *
 * @param {Array<{name: string, title: string}>} manifest Expected tabs.
 * @param {Array<{name: string, disabled: boolean}>} offered Tabs on the page.
 * @return {{missing: string[], unexpected: string[], disabled: string[], ok: boolean}}
 */
export function checkTabCoverage( manifest, offered ) {
	const offeredNames = new Set( offered.map( ( tab ) => tab.name ) );
	const expectedNames = new Set( manifest.map( ( tab ) => tab.name ) );
	const missing = manifest
		.map( ( tab ) => tab.name )
		.filter( ( name ) => ! offeredNames.has( name ) );
	const unexpected = offered
		.map( ( tab ) => tab.name )
		.filter( ( name ) => ! expectedNames.has( name ) );
	const disabled = offered
		.filter( ( tab ) => tab.disabled && expectedNames.has( tab.name ) )
		.map( ( tab ) => tab.name );

	return {
		missing,
		unexpected,
		disabled,
		ok: ! missing.length && ! unexpected.length && ! disabled.length,
	};
}

/**
 * Human-readable explanation of a failed coverage check.
 *
 * @param {ReturnType<typeof checkTabCoverage>} coverage Coverage result.
 * @return {string} Message naming every affected tab.
 */
export function describeCoverage( coverage ) {
	const parts = [];
	if ( coverage.missing.length ) {
		parts.push( `missing tabs: ${ coverage.missing.join( ', ' ) }` );
	}
	if ( coverage.disabled.length ) {
		parts.push( `disabled tabs: ${ coverage.disabled.join( ', ' ) }` );
	}
	if ( coverage.unexpected.length ) {
		parts.push(
			`tabs not in the manifest: ${ coverage.unexpected.join(
				', '
			) } (add them to e2e/screenshots/manage-event-tabs.js)`
		);
	}
	return parts.join( '; ' );
}
