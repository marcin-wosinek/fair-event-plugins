/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { Notice } from '@wordpress/components';

/**
 * Shared dependencies
 */
import { TableMessage } from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import ReminderEditor from '../whatsapp-reminders/ReminderEditor.js';
import RunHistory from '../whatsapp-reminders/RunHistory.js';
import {
	TEMPLATES_PATH,
	draftFromReminder,
} from '../whatsapp-reminders/model.js';
import SummaryPanel from './SummaryPanel.js';
import useReminders from './useReminders.js';

const settings = () => window.fairEventsNotificationsWhatsAppData || {};

/**
 * The approved templates of the WhatsApp account, read once the editor
 * needs them and the connection is validated.
 *
 * @param {boolean} ready Whether the connection is validated.
 * @return {Object} `{ items, error, loading }`.
 */
function useTemplates( ready ) {
	const [ templates, setTemplates ] = useState( {
		items: null,
		error: null,
		loading: false,
	} );
	useEffect( () => {
		if ( ! ready ) {
			return undefined;
		}
		let current = true;
		setTemplates( { items: null, error: null, loading: true } );
		apiFetch( { path: TEMPLATES_PATH } ).then(
			( items ) =>
				current &&
				setTemplates( { items, error: null, loading: false } ),
			( error ) =>
				current &&
				setTemplates( {
					items: null,
					loading: false,
					error:
						error?.message ||
						__(
							'The templates could not be loaded from WhatsApp.',
							'fair-events-experimental'
						),
				} )
		);
		return () => {
			current = false;
		};
	}, [ ready ] );
	return templates;
}

/**
 * One event feed on Event notifications: its weekly summary first, then its
 * sharing reminder and that reminder's history.
 *
 * The unsaved reminder is kept by the page, by feed, so it survives
 * opening another view; the page warns before it is lost.
 *
 * @param {Object} props
 * @param {number} props.feedId  Event feed ID.
 * @param {Object} props.context From Fair Events' whatsappContext().
 * @return {JSX.Element} The view.
 */
export default function FeedView( { feedId, context } ) {
	const { data, error, refreshing, load, replaceFeed } = useReminders();
	const { sourcesUrl, teamMembersUrl, settingsUrl } = settings();
	const remindersOn = !! data?.whatsapp_enabled;
	const ready = !! data?.connection?.ready;
	const templates = useTemplates( remindersOn && ready );
	const feed = data?.feeds.find( ( shown ) => shown.source_id === feedId );

	// The draft is kept here to render and in the page's store to survive
	// other views; a saved state that changes underneath resets nothing.
	const [ draft, setDraft ] = useState(
		() => context.drafts.get( feedId ) || null
	);
	const saved = feed ? draftFromReminder( feed.reminder ) : null;
	const shown = draft || saved;
	const dirty =
		!! draft &&
		!! saved &&
		JSON.stringify( draft ) !== JSON.stringify( saved );

	const onDraft = ( next ) => {
		setDraft( next );
		context.drafts.set(
			feedId,
			next,
			JSON.stringify( next ) !== JSON.stringify( saved )
		);
	};

	const onSaved = useCallback(
		( next ) => {
			replaceFeed( next );
			setDraft( null );
			context.drafts.set( feedId, undefined, false );
			// The history and next send reflect the saved state.
			load();
		},
		[ context.drafts, feedId, load, replaceFeed ]
	);

	if ( error && ! data ) {
		return (
			<TableMessage
				status="error"
				onRetry={ load }
				retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
			>
				{ error }
			</TableMessage>
		);
	}
	if ( ! data ) {
		return (
			<TableMessage status="loading">
				{ __(
					'Loading the WhatsApp feed…',
					'fair-events-experimental'
				) }
			</TableMessage>
		);
	}
	if ( ! feed ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ __(
					'This event feed does not exist. It may have been deleted, or the link is incomplete.',
					'fair-events-experimental'
				) }
			</Notice>
		);
	}

	const name =
		feed.name || __( '(untitled feed)', 'fair-events-experimental' );
	const runs = ( data.history || [] ).filter(
		( run ) => run.source_id === feed.source_id
	);

	return (
		<div className="fair-whatsapp-reminders fair-whatsapp-feed">
			<h2 className="fair-events-notifications__title">
				{ sprintf(
					/* translators: %s: event feed name */
					__( 'WhatsApp — %s', 'fair-events-experimental' ),
					name
				) }{ ' ' }
				{ dirty && (
					<span className="fair-whatsapp-reminders__unsaved">
						{ __( 'Unsaved changes', 'fair-events-experimental' ) }
					</span>
				) }
			</h2>
			{ error && (
				<Notice status="warning" isDismissible={ false }>
					{ sprintf(
						/* translators: %s: error message */
						__(
							'The feed could not be refreshed, so what is shown may be out of date. Your unsaved changes are kept. %s',
							'fair-events-experimental'
						),
						error
					) }
				</Notice>
			) }

			<SummaryPanel feed={ feed } sourcesUrl={ sourcesUrl } />

			{ ! remindersOn && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'Weekly WhatsApp reminders to a collaborator need the WhatsApp feature of Fair Events Experimental. The summary above works without it.',
						'fair-events-experimental'
					) }{ ' ' }
					{ settingsUrl && (
						<a href={ settingsUrl }>
							{ __(
								'Open the Experimental settings',
								'fair-events-experimental'
							) }
						</a>
					) }
				</Notice>
			) }

			{ remindersOn && ! ready && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'The WhatsApp connection is not validated, so no reminder is sent. Validate it first.',
						'fair-events-experimental'
					) }{ ' ' }
					<a href={ data.connection.whatsapp_url }>
						{ __(
							'Open Fair Events → WhatsApp',
							'fair-events-experimental'
						) }
					</a>
				</Notice>
			) }

			{ remindersOn && (
				<ReminderEditor
					feed={ feed }
					draft={ shown }
					dirty={ dirty }
					onDraft={ onDraft }
					members={ data.team_members }
					membersOn={ data.team_members_available }
					teamMembersUrl={ teamMembersUrl || null }
					connection={ data.connection }
					templates={ templates }
					onSaved={ onSaved }
					onClose={ context.open.list }
				/>
			) }

			{ remindersOn && (
				<RunHistory
					runs={ runs }
					retentionDays={ data.retention_days }
					onRefresh={ load }
					refreshing={ refreshing }
				/>
			) }
		</div>
	);
}
