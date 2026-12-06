/**
 * WhatsApp feeds of Event notifications (#2579): each event feed's weekly
 * summary and sharing reminder, added to the Fair Events page through its
 * `fairEvents.eventNotifications.whatsapp` filter.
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
import '../whatsapp-reminders/style.css';
import './style.css';

addFilter(
	'fairEvents.eventNotifications.whatsapp',
	'fair-events-experimental/whatsapp-feeds',
	() => ( { List: FeedList, Feed: FeedView, History: HistoryView } )
);
