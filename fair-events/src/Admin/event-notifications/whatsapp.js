/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { applyFilters } from '@wordpress/hooks';
import { useMemo } from '@wordpress/element';
import { Notice } from '@wordpress/components';

/**
 * Internal dependencies
 */
import { linkTo } from './navigation.js';

/**
 * Filter through which a companion plugin (Fair Events Experimental) adds
 * each event feed's WhatsApp summary and sharing reminder to the page.
 *
 * A callback returns `{ List, Feed, History }`, three components that
 * receive the context built by `whatsappContext()`, and optionally
 * `useRows`, a hook that receives the same context:
 *
 * - `useRows( context )` lists each feed as a row of the notification
 *   list, so WhatsApp is searched, filtered by event feed and paged with
 *   the other channels. It returns `{ rows, error, reload,
 *   historyAvailable }`: `rows` is null until the first read, `error` the
 *   last read's failure, `reload()` reads again and `historyAvailable`
 *   says whether reminders run, so their history is worth a link. Each row
 *   is described by:
 *   - `key`: unique among the rows;
 *   - `feed`: the event feed's slug, for the feed filter;
 *   - `name`: the feed's name ('' for an untitled one);
 *   - `audience`: who the reminder goes to;
 *   - `status`: `{ tone, label }`, the reminder's state;
 *   - `problem`: what keeps it from sending or the summary from opening,
 *     or null;
 *   - `nextSend`: the next send's local time, or null;
 *   - `latest`: the newest run, `{ text, tone, label, link }`, or null;
 *   - `isDirty`: whether the feed has unsaved changes;
 *   - `primary`: `{ label, accessibleLabel, link }`, the row's main action;
 *   - `history`: link to the feed's reminder history, or null.
 *   Links are the props of an `<a>` from `context.links`.
 * - `List` takes the place of the WhatsApp section in the notification
 *   list, with a link to each feed. It is shown only when there is no
 *   `useRows`, i.e. for a companion plugin older than the shared rows.
 * - `Feed`, with `feedId` and `section` (`history` to bring the
 *   reminder's history into view), is one feed's view.
 * - `History` is the history of every feed's reminder.
 *
 * The page keeps the view in the URL; the components build links with
 * `links` and keep unsaved edits in `drafts`, which the page guards
 * against leaving.
 */
export const WHATSAPP_FILTER = 'fairEvents.eventNotifications.whatsapp';

/**
 * The channel's name in the notification list.
 */
export const WHATSAPP_LABEL = __( 'WhatsApp', 'fair-events' );

/**
 * Whether a WhatsApp row matches a search, by its feed's name, the
 * channel's name or its collaborator.
 *
 * @param {Object} row    Row from the companion plugin's `useRows`.
 * @param {string} search Typed search.
 * @return {boolean} Whether it matches.
 */
export function rowMatchesSearch( row, search ) {
	const needle = search.trim().toLowerCase();
	if ( ! needle ) {
		return true;
	}
	return [ row.name, WHATSAPP_LABEL, row.audience ].some( ( text ) =>
		( text || '' ).toLowerCase().includes( needle )
	);
}

/**
 * The WhatsApp section a companion plugin added, if any.
 *
 * @return {Object|null} `{ List, Feed, History }`, or null.
 */
export function useWhatsAppExtension() {
	return useMemo( () => {
		const extension = applyFilters( WHATSAPP_FILTER, null );
		return extension &&
			'function' === typeof extension.List &&
			'function' === typeof extension.Feed &&
			'function' === typeof extension.History
			? extension
			: null;
	}, [] );
}

/**
 * Rows of a companion plugin without `useRows`: none.
 *
 * @return {null} No rows.
 */
function useNoRows() {
	return null;
}

/**
 * The WhatsApp feeds as rows of the notification list, when the companion
 * plugin offers them (see WHATSAPP_FILTER).
 *
 * The extension never changes while the page is open, so the same hook
 * runs on every render.
 *
 * @param {Object|null} extension From useWhatsAppExtension().
 * @param {Object}      context   From whatsappContext().
 * @return {Object|null} `{ rows, error, reload, historyAvailable }`, or
 *     null when the feeds are not offered as rows.
 */
export function useWhatsAppRows( extension, context ) {
	const useRows =
		'function' === typeof extension?.useRows
			? extension.useRows
			: useNoRows;
	return useRows( context ) || null;
}

/**
 * Prefix of the WhatsApp feeds' keys in the page's draft store, so they
 * never meet a notification's ID.
 */
const DRAFT_PREFIX = 'whatsapp:';

/**
 * What the page gives the WhatsApp components.
 *
 * @param {Object}   options
 * @param {Object}   options.store    Draft store from useDraftStore().
 * @param {Array}    options.dirty    Keys of every unsaved draft on the page.
 * @param {Function} options.navigate Changes the view.
 * @return {Object} `drafts` (`get( feedId )`, `set( feedId, draft, isDirty )`,
 *     `isDirty( feedId )`), `links` (`list()`, `feed( feedId )`,
 *     `feedHistory( feedId )`, `history()`, each the props of an `<a>`)
 *     and `open` (`list()`, `feed( feedId )`), which change the view from
 *     code.
 */
export function whatsappContext( { store, dirty, navigate } ) {
	const views = {
		list: () => ( { view: 'list' } ),
		feed: ( feedId ) => ( { view: 'whatsapp', whatsappFeed: feedId } ),
		feedHistory: ( feedId ) => ( {
			view: 'whatsapp',
			whatsappFeed: feedId,
			tab: 'history',
		} ),
		history: () => ( { view: 'whatsapp-history' } ),
	};
	return {
		drafts: {
			get: ( feedId ) => store.get( DRAFT_PREFIX + feedId ),
			set: ( feedId, draft, isDirty ) =>
				store.set( DRAFT_PREFIX + feedId, draft, isDirty ),
			isDirty: ( feedId ) => dirty.includes( DRAFT_PREFIX + feedId ),
		},
		links: {
			list: () => linkTo( navigate, views.list() ),
			feed: ( feedId ) => linkTo( navigate, views.feed( feedId ) ),
			feedHistory: ( feedId ) =>
				linkTo( navigate, views.feedHistory( feedId ) ),
			history: () => linkTo( navigate, views.history() ),
		},
		open: {
			list: () => navigate( views.list() ),
			feed: ( feedId ) => navigate( views.feed( feedId ) ),
		},
	};
}

/**
 * A WhatsApp view: one feed or the reminders' history, or a note when no
 * plugin adds them any more, e.g. after a bookmark outlived it.
 *
 * @param {Object}      props
 * @param {Object|null} props.extension From useWhatsAppExtension().
 * @param {Object}      props.location  View state.
 * @param {Function}    props.navigate  Changes the view.
 * @param {Object}      props.context   From whatsappContext().
 * @return {JSX.Element} The view.
 */
export function WhatsAppView( { extension, location, navigate, context } ) {
	const back = (
		<p className="fair-events-notifications__breadcrumbs">
			<a { ...linkTo( navigate, { view: 'list' } ) }>
				{ __( '← All notifications', 'fair-events' ) }
			</a>
		</p>
	);

	if ( ! extension ) {
		return (
			<>
				{ back }
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'WhatsApp feeds are added by the Fair Events Experimental plugin, which is not active.',
						'fair-events'
					) }
				</Notice>
			</>
		);
	}

	const { Feed, History } = extension;
	return (
		<>
			{ back }
			{ 'whatsapp-history' === location.view ? (
				<History context={ context } />
			) : (
				<Feed
					key={ location.whatsappFeed }
					feedId={ location.whatsappFeed }
					section={ location.tab }
					context={ context }
				/>
			) }
		</>
	);
}
