/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import { runStatus } from '../whatsapp-reminders/RunHistory.js';
import {
	feedStatus,
	runTone,
	summaryProblem,
} from '../whatsapp-reminders/model.js';
import { datedStatus } from './dated.js';
import useReminders from './useReminders.js';

/**
 * Name of a feed, or its fallback when it has none.
 *
 * @param {Object} feed Feed from the API.
 * @return {string} Name.
 */
export function feedName( feed ) {
	return feed.name || __( '(untitled feed)', 'fair-events-experimental' );
}

/**
 * Who a feed's reminder goes to.
 *
 * @param {Object}  feed        Feed from the API.
 * @param {boolean} remindersOn Whether the `whatsapp` bundle is on.
 * @return {string} Summary.
 */
export function feedAudience( feed, remindersOn ) {
	if ( feed.dated?.pending ) {
		return feed.dated.pending.member_name;
	}
	if ( ! remindersOn ) {
		return __(
			'Nobody: copy and share the weekly summary yourself',
			'fair-events-experimental'
		);
	}
	return (
		feed.reminder?.recipient?.name ||
		__( 'No collaborator yet', 'fair-events-experimental' )
	);
}

/**
 * One event feed's WhatsApp reminder as a row of Fair Events' notification
 * list (see its `fairEvents.eventNotifications.whatsapp` filter).
 *
 * A reminder waiting for a date comes before the weekly one, which is off
 * then, and needs no WhatsApp. With reminders off, the row still opens the feed's weekly summary and
 * says that reminders are disabled. A reminder that is on but cannot send
 * says why; otherwise an unavailable weekly summary is explained.
 *
 * @param {Object}  feed                Feed from the API, with `latest_run`.
 * @param {Object}  options
 * @param {boolean} options.remindersOn Whether the `whatsapp` bundle is on.
 * @param {boolean} options.ready       Whether the connection is validated.
 * @param {Object}  options.context     From Fair Events' whatsappContext().
 * @return {Object} Row description.
 */
export function feedRow( feed, { remindersOn, ready, context } ) {
	const name = feedName( feed );
	const link = context.links.feed( feed.source_id );
	const dated = feed.dated?.pending || null;
	const lastDated = feed.dated?.history?.[ 0 ] || null;
	const editable = remindersOn || !! feed.dated;
	const history =
		editable && context.links.feedHistory
			? context.links.feedHistory( feed.source_id )
			: null;

	let status = {
		tone: 'neutral',
		label: __( 'Reminders disabled', 'fair-events-experimental' ),
	};
	let problem = null;
	if ( dated ) {
		const planned = datedStatus( dated );
		status = { tone: planned.tone, label: planned.label };
		problem = 'warning' === planned.tone ? planned.detail : null;
	} else if ( remindersOn ) {
		const reminder = feedStatus( feed, ready );
		status = { tone: reminder.tone, label: reminder.label };
		problem = reminder.detail;
	}
	if ( ! problem && feed.summary && ! feed.summary.available ) {
		problem = summaryProblem( feed );
	}

	const run = remindersOn ? feed.latest_run : null;
	let latest = run
		? {
				text: run.created_at_local,
				tone: runTone( run ),
				label: runStatus( run ).label,
				link: history || link,
			}
		: null;
	// Once the weekly reminder is off, the reminders on a date are newer.
	if ( lastDated && ( ! run || ! feed.reminder?.enabled ) ) {
		const ended = datedStatus( lastDated );
		latest = {
			text: lastDated.send_date_local,
			tone: ended.tone,
			label: ended.label,
			link: history || link,
		};
	}

	let nextSend = remindersOn ? feed.next_run || null : null;
	if ( dated ) {
		nextSend = dated.next_send;
	}

	return {
		key: `whatsapp:${ feed.source_id }`,
		feed: feed.slug,
		name: feed.name,
		audience: feedAudience( feed, remindersOn ),
		status,
		problem,
		nextSend,
		latest,
		isDirty: context.drafts.isDirty( feed.source_id ),
		primary: editable
			? {
					label: __( 'Edit', 'fair-events-experimental' ),
					accessibleLabel: sprintf(
						/* translators: %s: event feed name */
						__(
							'Edit the WhatsApp reminder of “%s”',
							'fair-events-experimental'
						),
						name
					),
					link,
				}
			: {
					label: __( 'Open', 'fair-events-experimental' ),
					accessibleLabel: sprintf(
						/* translators: %s: event feed name */
						__(
							'Open the WhatsApp summary of “%s”',
							'fair-events-experimental'
						),
						name
					),
					link,
				},
		history,
	};
}

/**
 * The WhatsApp feeds as rows of Fair Events' notification list.
 *
 * @param {Object} context From Fair Events' whatsappContext().
 * @return {Object} `rows` (null until the first read), `error`, `reload()`
 *     and `historyAvailable`, whether reminders run.
 */
export default function useFeedRows( context ) {
	const { data, error, load } = useReminders();
	const remindersOn = !! data?.whatsapp_enabled;
	const ready = !! data?.connection?.ready;
	return {
		rows: data
			? data.feeds.map( ( feed ) =>
					feedRow( feed, { remindersOn, ready, context } )
				)
			: null,
		error,
		reload: load,
		historyAvailable:
			remindersOn || !! data?.feeds.some( ( feed ) => feed.dated ),
	};
}
