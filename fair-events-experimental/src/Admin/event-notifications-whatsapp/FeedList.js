/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { Card, CardBody, CardHeader } from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	AdminTable,
	AdminTableCell,
	AdminTableHeaderCell,
	ItemIdentity,
	RowActions,
	StatusLabel,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import { feedStatus } from '../whatsapp-reminders/model.js';
import useReminders from './useReminders.js';

const settings = () => window.fairEventsNotificationsWhatsAppData || {};

/**
 * The status of a feed's weekly summary in the list.
 *
 * @param {Object} feed Feed from the API, with `summary`.
 * @return {{tone: string, label: string}} Status.
 */
export function summaryStatus( feed ) {
	switch ( feed.summary?.reason ) {
		case 'feed_disabled':
			return {
				tone: 'neutral',
				label: __( 'Feed disabled', 'fair-events-experimental' ),
			};
		case 'no_page':
			return {
				tone: 'warning',
				label: __( 'No page', 'fair-events-experimental' ),
			};
		case 'page_not_public':
			return {
				tone: 'warning',
				label: __( 'Page not public', 'fair-events-experimental' ),
			};
	}
	return {
		tone: 'success',
		label: __( 'Available', 'fair-events-experimental' ),
	};
}

/**
 * The WhatsApp feeds on Event notifications: every event feed with its
 * weekly summary and sharing reminder, each opening the feed's own view.
 *
 * Shown in its own section only by a Fair Events older than the shared
 * notification rows; a current one lists each feed as a row of its
 * notification list instead (see rows.js).
 *
 * @param {Object} props
 * @param {Object} props.context From Fair Events' whatsappContext().
 * @return {JSX.Element} The section.
 */
export default function FeedList( { context } ) {
	const { data, error, load } = useReminders();
	const { sourcesUrl } = settings();
	const feeds = data?.feeds || [];
	const remindersOn = !! data?.whatsapp_enabled;
	const ready = !! data?.connection?.ready;
	const name = ( feed ) =>
		feed.name || __( '(untitled feed)', 'fair-events-experimental' );

	const columns = {
		feed: __( 'Event feed', 'fair-events-experimental' ),
		summary: __( 'Weekly summary', 'fair-events-experimental' ),
		reminder: __( 'Sharing reminder', 'fair-events-experimental' ),
		actions: __( 'Actions', 'fair-events-experimental' ),
	};

	return (
		<Card
			id="fair-whatsapp-feeds"
			className="fair-events-notifications__channel fair-whatsapp-feeds"
		>
			<CardHeader>
				<h2>{ __( 'WhatsApp', 'fair-events-experimental' ) }</h2>
			</CardHeader>
			<CardBody>
				<p>
					{ remindersOn
						? __(
								'Each event feed has a weekly summary to copy and share in its WhatsApp community, and can remind one collaborator on WhatsApp each week to share it. Open a feed to get its summary or edit its reminder.',
								'fair-events-experimental'
							)
						: __(
								'Each event feed has a weekly summary to copy and share in its WhatsApp community. Open a feed to get its summary.',
								'fair-events-experimental'
							) }
				</p>
				{ remindersOn && (
					<p className="fair-events-notifications__breadcrumbs">
						<a { ...context.links.history() }>
							{ __(
								'WhatsApp reminder history',
								'fair-events-experimental'
							) }
						</a>
					</p>
				) }

				{ error && (
					<TableMessage
						status="error"
						onRetry={ load }
						retryLabel={ __(
							'Try again',
							'fair-events-experimental'
						) }
					>
						{ error }
					</TableMessage>
				) }
				{ ! data && ! error && (
					<TableMessage status="loading">
						{ __(
							'Loading WhatsApp feeds…',
							'fair-events-experimental'
						) }
					</TableMessage>
				) }
				{ data && 0 === feeds.length && (
					<TableMessage
						status="empty"
						actions={
							sourcesUrl ? (
								<a href={ sourcesUrl }>
									{ __(
										'Create an event feed',
										'fair-events-experimental'
									) }
								</a>
							) : null
						}
					>
						{ __(
							'There is no event feed yet. Each WhatsApp summary lists the events of an event feed.',
							'fair-events-experimental'
						) }
					</TableMessage>
				) }
				{ data && feeds.length > 0 && (
					<AdminTable
						caption={ __(
							'WhatsApp feeds',
							'fair-events-experimental'
						) }
					>
						<thead>
							<tr>
								<AdminTableHeaderCell variant="identity">
									{ columns.feed }
								</AdminTableHeaderCell>
								<AdminTableHeaderCell variant="status">
									{ columns.summary }
								</AdminTableHeaderCell>
								{ remindersOn && (
									<AdminTableHeaderCell variant="status">
										{ columns.reminder }
									</AdminTableHeaderCell>
								) }
								<AdminTableHeaderCell variant="actions">
									{ columns.actions }
								</AdminTableHeaderCell>
							</tr>
						</thead>
						<tbody>
							{ feeds.map( ( feed ) => {
								const link = context.links.feed(
									feed.source_id
								);
								const summary = summaryStatus( feed );
								const reminder = remindersOn
									? feedStatus( feed, ready )
									: null;
								return (
									<tr key={ feed.source_id }>
										<AdminTableCell
											variant="identity"
											label={ columns.feed }
										>
											<ItemIdentity
												title={ feed.name }
												fallback={ __(
													'(untitled feed)',
													'fair-events-experimental'
												) }
												href={ link.href }
												onClick={ link.onClick }
												meta={ feed.slug }
											>
												{ context.drafts.isDirty(
													feed.source_id
												) && (
													<span className="fair-whatsapp-reminders__unsaved">
														{ __(
															'Unsaved changes',
															'fair-events-experimental'
														) }
													</span>
												) }
											</ItemIdentity>
										</AdminTableCell>
										<AdminTableCell
											variant="status"
											label={ columns.summary }
										>
											<StatusLabel tone={ summary.tone }>
												{ summary.label }
											</StatusLabel>
										</AdminTableCell>
										{ reminder && (
											<AdminTableCell
												variant="status"
												label={ columns.reminder }
											>
												{ /* One item: on phones each child of a cell is laid out beside its label. */ }
												<div className="fair-whatsapp-feeds__reminder">
													<StatusLabel
														tone={ reminder.tone }
													>
														{ reminder.label }
													</StatusLabel>
													{ feed.reminder
														?.recipient && (
														<p className="description">
															{
																feed.reminder
																	.recipient
																	.name
															}
														</p>
													) }
													{ reminder.detail && (
														<p className="description">
															{ reminder.detail }
														</p>
													) }
												</div>
											</AdminTableCell>
										) }
										<AdminTableCell
											variant="actions"
											label={ columns.actions }
										>
											<RowActions
												primary={ {
													label: remindersOn
														? __(
																'Edit',
																'fair-events-experimental'
															)
														: __(
																'Open',
																'fair-events-experimental'
															),
													href: link.href,
													onLinkClick: link.onClick,
													accessibleLabel: sprintf(
														/* translators: %s: event feed name */
														__(
															'Open the WhatsApp feed “%s”',
															'fair-events-experimental'
														),
														name( feed )
													),
												} }
											/>
										</AdminTableCell>
									</tr>
								);
							} ) }
						</tbody>
					</AdminTable>
				) }
			</CardBody>
		</Card>
	);
}
