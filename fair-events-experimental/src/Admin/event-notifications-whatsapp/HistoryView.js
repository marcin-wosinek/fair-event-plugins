/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { Notice } from '@wordpress/components';

/**
 * Shared dependencies
 */
import { TableMessage } from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import RunHistory from '../whatsapp-reminders/RunHistory.js';
import DatedHistory from './DatedHistory.js';
import { feedName } from './rows.js';
import useReminders from './useReminders.js';

/**
 * The history of every feed's sharing reminders, newest first.
 *
 * @return {JSX.Element} The view.
 */
export default function HistoryView() {
	const { data, error, refreshing, load } = useReminders();

	let content;
	if ( error && ! data ) {
		content = (
			<TableMessage
				status="error"
				onRetry={ load }
				retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
			>
				{ error }
			</TableMessage>
		);
	} else if ( ! data ) {
		content = (
			<TableMessage status="loading">
				{ __( 'Loading reminders…', 'fair-events-experimental' ) }
			</TableMessage>
		);
	} else if ( ! data.whatsapp_enabled ) {
		content = (
			<Notice status="info" isDismissible={ false }>
				{ __(
					'Weekly WhatsApp reminders need the WhatsApp feature of Fair Events Experimental, which is off. Their history is kept and shows here again when it is turned on.',
					'fair-events-experimental'
				) }
			</Notice>
		);
	} else {
		content = (
			<RunHistory
				runs={ data.history }
				retentionDays={ data.retention_days }
				onRefresh={ load }
				refreshing={ refreshing }
			/>
		);
	}

	const dated = ( data?.feeds || [] )
		.flatMap( ( feed ) =>
			( feed.dated?.history || [] ).map( ( reminder ) => ( {
				...reminder,
				feed_name: feedName( feed ),
			} ) )
		)
		.sort( ( a, b ) => b.id - a.id );

	return (
		<div className="fair-whatsapp-reminders">
			<h2>
				{ __(
					'WhatsApp reminder history',
					'fair-events-experimental'
				) }
			</h2>
			<DatedHistory reminders={ dated } />
			{ content }
		</div>
	);
}
