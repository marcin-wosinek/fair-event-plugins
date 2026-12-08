/**
 * Teardown helpers for specs that build their own events through the admin
 * REST API (the Manage Event specs).
 *
 * Those specs share one tests site with every spec of their shard, so their
 * fixtures must not outlive them. The REST routes they create records with
 * delete less than they create: removing a signup keeps its tickets,
 * participant and transaction, and removing an event date keeps its ticket
 * types. `eventFixtures()` records each post, event date, term and
 * participant address as setup creates it, and `remove()` deletes all of it
 * with `cleanup-event-fixtures.php`, then fails if anything is left. Because
 * ids are recorded one by one, a setup that failed half-way is cleaned up
 * too, and running the cleanup again is harmless.
 *
 * Site-wide state goes back through WP-CLI, which needs no browser:
 * `restorePluginStatuses()` for plugins a spec switched, `restoreOptions()`
 * for options it changed. Both read the state back and fail on a mismatch.
 *
 * Usage:
 *   const fixtures = eventFixtures();
 *   test.beforeAll(async () => {
 *     fixtures.participantEmail(`%-${stamp}@example.test`);
 *     const { eventDate } = await createLinkedEvent(page, fixtures, {...});
 *   });
 *   test.afterAll(() =>
 *     runTeardown([
 *       ['remove fixtures', () => fixtures.remove()],
 *       ['close admin context', () => adminContext?.close()],
 *     ])
 *   );
 */

import { runScript, wpCli } from './wp-cli.js';
import { apiFetch, openAdminApi } from './wp-admin.js';
import {
	TICKET_TYPE_DEFAULTS,
	createEventDate as createSharedEventDate,
	createEventPost as createSharedEventPost,
	linkEventDate,
	pageSender,
	saveTickets as saveSharedTickets,
} from './ticketed-event.js';

/** Ticket type fields these specs send: the shared ones but `minimum_instances`. */
const TYPE_DEFAULTS = { ...TICKET_TYPE_DEFAULTS, minimum_instances: undefined };

/**
 * Delete fixtures and everything that hangs off them, and fail when the
 * readback still finds any of them.
 *
 * @param {Object}                   ids
 * @param {number[]}                 [ids.postIds]           Posts of any type.
 * @param {number[]}                 [ids.eventDateIds]      Event dates (occurrences included).
 * @param {string[]}                 [ids.participantEmails] Participant addresses, `%` allowed.
 * @param {Object<string, number[]>} [ids.terms]             Term ids by taxonomy.
 * @return {Object|null} The script's report, or null when nothing was tracked.
 */
export function cleanupEventFixtures( {
	postIds = [],
	eventDateIds = [],
	participantEmails = [],
	terms = {},
} ) {
	const tracked = { postIds, eventDateIds, participantEmails, terms };
	if (
		! postIds.length &&
		! eventDateIds.length &&
		! participantEmails.length &&
		! Object.keys( terms ).length
	) {
		return null;
	}
	const report = runScript(
		'cleanup-event-fixtures.php',
		'E2E_FIXTURE_CLEANUP',
		Buffer.from( JSON.stringify( tracked ) ).toString( 'base64' )
	);
	if ( Object.keys( report.remaining ).length ) {
		throw new Error(
			`Fixture cleanup left records behind: ${ JSON.stringify( report.remaining ) }`
		);
	}
	return report;
}

/**
 * Record the fixtures a spec creates, as it creates them.
 *
 * @return {Object} Tracker with `post`, `eventDate`, `term`,
 *                  `participantEmail`, `ids` and `remove`.
 */
export function eventFixtures() {
	const ids = {
		postIds: [],
		eventDateIds: [],
		participantEmails: [],
		terms: {},
	};
	return {
		ids,
		/** @param {number} id Post id of any type. */
		post: ( id ) => ids.postIds.push( id ),
		/** @param {number} id Event date id. */
		eventDate: ( id ) => ids.eventDateIds.push( id ),
		/**
		 * @param {string} taxonomy Taxonomy.
		 * @param {number} id       Term id.
		 */
		term: ( taxonomy, id ) => ( ids.terms[ taxonomy ] ||= [] ).push( id ),
		/** @param {string} email Participant address, `%` allowed. */
		participantEmail: ( email ) => ids.participantEmails.push( email ),
		remove: () => cleanupEventFixtures( ids ),
	};
}

/**
 * Create an event date and record it.
 *
 * @param {import('@playwright/test').Page} page     Admin page with `wp.apiFetch`.
 * @param {Object}                          fixtures Tracker from `eventFixtures()`.
 * @param {Object}                          data     Event date fields.
 * @return {Promise<Object>} The created event date.
 */
export function createEventDate( page, fixtures, data ) {
	return createSharedEventDate(
		pageSender( page, apiFetch ),
		data,
		fixtures
	);
}

/**
 * Create a `fair_event` post and record it with the undated placeholder
 * date WordPress adds for it. Linking another date to the post detaches the
 * placeholder, so the post's own cleanup would no longer find it.
 *
 * @param {import('@playwright/test').Page} page     Admin page with `wp.apiFetch`.
 * @param {Object}                          fixtures Tracker from `eventFixtures()`.
 * @param {Object}                          data     Post fields.
 * @return {Promise<Object>} The created post.
 */
export async function createEventPost( page, fixtures, data ) {
	const post = await createSharedEventPost(
		pageSender( page, apiFetch ),
		data,
		fixtures
	);
	const placeholder = await apiFetch( page, {
		path: '/fair-events/v1/event-dates/ensure-for-post',
		method: 'POST',
		data: { post_id: post.id },
	} );
	fixtures.eventDate( placeholder.id );
	return post;
}

/**
 * Create a `fair_event` post and an event date linked to it.
 *
 * @param {import('@playwright/test').Page} page              Admin page with `wp.apiFetch`.
 * @param {Object}                          fixtures          Tracker from `eventFixtures()`.
 * @param {Object}                          options
 * @param {string}                          options.title     Post title.
 * @param {string}                          [options.status]  Post status.
 * @param {string}                          [options.content] Post content.
 * @param {Object}                          options.date      Event date fields; `title` defaults to the post's.
 * @return {Promise<{post: Object, eventDate: Object}>} Created records.
 */
export async function createLinkedEvent(
	page,
	fixtures,
	{ title, status = 'publish', content, date }
) {
	const post = await createEventPost( page, fixtures, {
		title,
		status,
		...( content === undefined ? {} : { content } ),
	} );
	const eventDate = await createEventDate( page, fixtures, {
		title,
		link_type: 'post',
		...date,
	} );
	await linkEventDate( pageSender( page, apiFetch ), eventDate.id, post.id );
	return { post, eventDate };
}

/**
 * Open a logged-in admin page in a new context, on a page with
 * `wp.apiFetch`.
 *
 * @param {import('@playwright/test').Browser} browser          Browser.
 * @param {Object}                             [contextOptions] Context options.
 * @return {Promise<{context: Object, page: Object}>} Context and page.
 */
export async function openAdminPage( browser, contextOptions = {} ) {
	const context = await browser.newContext( contextOptions );
	const page = await context.newPage();
	await openAdminApi( page );
	return { context, page };
}

/**
 * Save tickets on an event date: the given ticket types, each priced in one
 * sale period that is always open unless `salePeriods` and `priceRows` say
 * otherwise. Built by `ticketsPayload` in ticketed-event.js.
 *
 * @param {import('@playwright/test').Page} page                    Admin page.
 * @param {number}                          eventDateId             Event date.
 * @param {Object}                          config
 * @param {Object[]}                        config.types            Ticket type fields; defaults fill the rest.
 * @param {number[]}                        [config.prices]         Price of each type; 0 when missing.
 * @param {Object[]}                        [config.options]        Add-ons; `undefined` sends none.
 * @param {string}                          [config.salePeriodName] Sale period name.
 * @param {Object[]}                        [config.salePeriods]    Sale periods, replacing the always-open one.
 * @param {Object[]}                        [config.priceRows]      Price rows, replacing `prices`.
 * @param {Object}                          [config.settings]       Ticket settings.
 * @param {Object}                          [config.extra]          Other request fields, e.g. `capacity`.
 * @return {Promise<Object>} The saved ticket configuration.
 */
export function saveTickets( page, eventDateId, config ) {
	const {
		types,
		prices = [],
		salePeriodName = 'Always available',
		salePeriods,
		priceRows,
		settings = {},
		extra = {},
	} = config;
	return saveSharedTickets( pageSender( page, apiFetch ), eventDateId, {
		capacity: undefined,
		...( salePeriods ? { salePeriods } : {} ),
		...( priceRows ? { prices: priceRows } : {} ),
		typeDefaults: TYPE_DEFAULTS,
		types: types.map( ( type, index ) => ( {
			...type,
			price: prices[ index ] ?? 0,
		} ) ),
		salePeriodName,
		// An `options: undefined` leaves add-ons out of the request.
		activities: 'options' in config ? config.options : [],
		activityDefaults: {},
		settings,
		extra,
	} );
}

/**
 * Save free tickets on an event date: `saveTickets` with every price 0.
 *
 * @param {import('@playwright/test').Page} page        Admin page.
 * @param {number}                          eventDateId Event date.
 * @param {Object}                          config      As for `saveTickets`, without `prices`.
 * @return {Promise<Object>} The saved ticket configuration.
 */
export function saveFreeTickets( page, eventDateId, config ) {
	return saveTickets( page, eventDateId, { ...config, prices: [] } );
}

/**
 * Publish a page with the event signup block for an event date.
 *
 * @param {import('@playwright/test').Page} page        Admin page.
 * @param {Object}                          fixtures    Tracker from `eventFixtures()`.
 * @param {string}                          title       Page title.
 * @param {number}                          eventDateId Event date.
 * @return {Promise<Object>} The created page.
 */
export async function createSignupPage( page, fixtures, title, eventDateId ) {
	const signupPage = await apiFetch( page, {
		path: '/wp/v2/pages',
		method: 'POST',
		data: {
			title,
			status: 'publish',
			content: `<!-- wp:fair-events/event-signup {"eventDateId":${ eventDateId }} /-->`,
		},
	} );
	fixtures.post( signupPage.id );
	return signupPage;
}

/**
 * Read every installed plugin's status with WP-CLI.
 *
 * @return {Object<string, string>} Status by plugin slug.
 */
export function pluginStatusSnapshot() {
	const plugins = JSON.parse(
		wpCli( 'plugin list --fields=name,status --format=json' )
	);
	return Object.fromEntries(
		plugins.map( ( { name, status } ) => [ name, status ] )
	);
}

/**
 * Put the given plugins back to their snapshot status, then check that
 * every plugin matches the snapshot.
 *
 * @param {Object<string, string>} snapshot From `pluginStatusSnapshot()`.
 * @param {string[]}               plugins  Slugs the spec changed, dependencies first.
 */
export function restorePluginStatuses( snapshot, plugins ) {
	for ( const plugin of plugins ) {
		const active = snapshot[ plugin ] === 'active';
		wpCli( `plugin ${ active ? 'activate' : 'deactivate' } ${ plugin }` );
	}
	const current = pluginStatusSnapshot();
	const changed = Object.keys( snapshot ).filter(
		( plugin ) => current[ plugin ] !== snapshot[ plugin ]
	);
	if ( changed.length ) {
		throw new Error(
			`Plugin status not restored: ${ changed
				.map(
					( plugin ) =>
						`${ plugin } is ${ current[ plugin ] }, was ${ snapshot[ plugin ] }`
				)
				.join( '; ' ) }`
		);
	}
}

/**
 * Which options have a row in the options table. `get_option()` can't say:
 * an option with a registered default reads as that default when its row is
 * missing, so an option that never existed looks like one saved as empty.
 *
 * @param {string[]} names Option names.
 * @return {Object<string, boolean>} Whether the row exists, by option name.
 */
function storedOptions( names ) {
	const json = Buffer.from( JSON.stringify( names ) ).toString( 'base64' );
	const out = wpCli(
		`eval 'global $wpdb; $found = array(); foreach ( json_decode( base64_decode( "${ json }" ), true ) as $name ) { $found[ $name ] = (bool) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE option_name = %s", $wpdb->options, $name ) ); } echo "E2E_OPTION_ROWS:" . wp_json_encode( $found );'`
	);
	const match = out.match( /E2E_OPTION_ROWS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error( `Could not read option rows, got:\n${ out }` );
	}
	return JSON.parse( match[ 1 ] );
}

/**
 * Read options as JSON with WP-CLI; an option with no row reads as
 * `undefined`, whatever default it registers.
 *
 * @param {string[]} names Option names.
 * @return {Object<string, unknown>} Value by option name.
 */
export function optionSnapshot( names ) {
	const stored = storedOptions( names );
	return Object.fromEntries(
		names.map( ( name ) => {
			if ( ! stored[ name ] ) {
				return [ name, undefined ];
			}
			const out = wpCli( `option get ${ name } --format=json`, {
				allowFailure: true,
			} ).trim();
			return [ name, out === '' ? undefined : JSON.parse( out ) ];
		} )
	);
}

/**
 * Put options back to their snapshot values (deleting those that did not
 * exist), then read them back and fail on a mismatch in value or presence.
 *
 * @param {Object<string, unknown>} snapshot From `optionSnapshot()`.
 */
export function restoreOptions( snapshot ) {
	for ( const [ name, value ] of Object.entries( snapshot ) ) {
		if ( value === undefined ) {
			wpCli( `option delete ${ name }`, { allowFailure: true } );
		} else {
			// Store the snapshot as is: sanitizing can rewrite it (core
			// drops an uninstalled WPLANG locale; fair_events_features keeps
			// stored flags the snapshot lacks). A last filter returns the
			// original value, as translation-delivery.php does for WPLANG.
			// Delete first: update_option() writes nothing when the value
			// equals the option's registered default, so an option that
			// was saved as an empty list would stay without a row.
			const json = Buffer.from( JSON.stringify( value ) ).toString(
				'base64'
			);
			wpCli(
				`eval 'add_filter( "sanitize_option_${ name }", function ( $value, $option, $original ) { return $original; }, PHP_INT_MAX, 3 ); delete_option( "${ name }" ); add_option( "${ name }", json_decode( base64_decode( "${ json }" ), true ) );'`
			);
		}
	}
	const current = optionSnapshot( Object.keys( snapshot ) );
	const changed = Object.keys( snapshot ).filter(
		( name ) =>
			JSON.stringify( current[ name ] ) !==
			JSON.stringify( snapshot[ name ] )
	);
	if ( changed.length ) {
		throw new Error(
			`Options not restored: ${ changed
				.map(
					( name ) =>
						`${ name } is ${ JSON.stringify( current[ name ] ) }, was ${ JSON.stringify( snapshot[ name ] ) }`
				)
				.join( '; ' ) }`
		);
	}
}

/**
 * Close browser contexts, skipping those already closed: after a test
 * timeout Playwright may have closed the browser before the teardown runs.
 *
 * @param {import('@playwright/test').BrowserContext[]} contexts Contexts.
 */
export async function closeContexts( contexts ) {
	for ( const context of contexts ) {
		try {
			await context.close();
		} catch ( err ) {
			if ( ! /has been closed/.test( err.message ) ) {
				throw err;
			}
		}
	}
}

/**
 * Run every teardown step, even after one fails, and then fail with all
 * errors together.
 *
 * @param {Array<[string, function(): unknown]>} steps Label and step, in order.
 */
export async function runTeardown( steps ) {
	const errors = [];
	for ( const [ label, step ] of steps ) {
		try {
			await step();
		} catch ( err ) {
			errors.push( new Error( `${ label }: ${ err.message }` ) );
		}
	}
	if ( errors.length ) {
		throw new AggregateError(
			errors,
			errors.map( ( { message } ) => message ).join( '\n' )
		);
	}
}
