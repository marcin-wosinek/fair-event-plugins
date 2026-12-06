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
 * receive the context built by `whatsappContext()`:
 *
 * - `List` takes the place of the WhatsApp section in the notification
 *   list, with a link to each feed.
 * - `Feed`, with `feedId`, is one feed's view.
 * - `History` is the history of every feed's reminder.
 *
 * The page keeps the view in the URL; the components build links with
 * `links` and keep unsaved edits in `drafts`, which the page guards
 * against leaving.
 */
export const WHATSAPP_FILTER = 'fairEvents.eventNotifications.whatsapp';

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
 *     `history()`, each the props of an `<a>`) and `open` (`list()`,
 *     `feed( feedId )`), which change the view from code.
 */
export function whatsappContext( { store, dirty, navigate } ) {
	const views = {
		list: () => ( { view: 'list' } ),
		feed: ( feedId ) => ( { view: 'whatsapp', whatsappFeed: feedId } ),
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
					context={ context }
				/>
			) }
		</>
	);
}
