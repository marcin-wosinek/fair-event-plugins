/**
 * WhatsApp feeds of Event notifications (#2579): each event feed's weekly
 * summary and sharing reminder, added to the Fair Events page through its
 * `fairEvents.eventNotifications.whatsapp` filter. A current Fair Events
 * lists each feed as a row of its notification list (`useRows`); an older
 * one shows the feeds in their own section (`List`).
 *
 * @package FairEventsExperimental
 */

/**
 * WordPress dependencies
 */
import { addFilter } from '@wordpress/hooks';

/**
 * Internal dependencies
 */
import FeedList from './FeedList.js';
import FeedView from './FeedView.js';
import HistoryView from './HistoryView.js';
import useFeedRows from './rows.js';
// The query gives this entry its own copy; webpack drops it otherwise.
import '../whatsapp-reminders/style.css?event-notifications';
import './style.css';

addFilter(
	'fairEvents.eventNotifications.whatsapp',
	'fair-events-experimental/whatsapp-feeds',
	() => ( {
		List: FeedList,
		Feed: FeedView,
		History: HistoryView,
		useRows: useFeedRows,
	} )
);
