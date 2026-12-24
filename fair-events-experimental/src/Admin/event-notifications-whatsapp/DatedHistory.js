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
	StatusLabel,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import { channelName } from '../team-members/channels.js';
import { datedStatus, sendStatus } from './dated.js';

/**
 * What happened on each channel of a reminder.
 *
 * @param {Object}   props
 * @param {Object[]} props.sends Sends from the API.
 * @return {JSX.Element|string} The list, or a dash.
 */
export function SendList( { sends } ) {
	if ( ! sends.length ) {
		return '—';
	}
	return (
		<ul className="fair-events-channel-list">
			{ sends.map( ( send ) => {
				const { tone, label, detail } = sendStatus( send );
				return (
					<li key={ send.channel }>
						<strong>{ channelName( send.channel ) }</strong>{ ' ' }
						<StatusLabel tone={ tone }>{ label }</StatusLabel>
						<br />
						<span className="description">
							{ [
								send.recipient,
								send.attempts > 1 &&
									sprintf(
										/* translators: 1: number of attempts, 2: date and time of the last one */
										__(
											'%1$d attempts, last on %2$s',
											'fair-events-experimental'
										),
										send.attempts,
										send.attempted_at
									),
								1 === send.attempts && send.attempted_at,
								detail,
							]
								.filter( Boolean )
								.join( ' · ' ) }
						</span>
					</li>
				);
			} ) }
		</ul>
	);
}

/**
 * Finished date-only reminders, newest first.
 *
 * @param {Object}   props
 * @param {Object[]} props.reminders Reminders, each with `feed_name`.
 * @return {JSX.Element|null} The history, or nothing while there is none.
 */
export default function DatedHistory( { reminders } ) {
	if ( ! reminders.length ) {
		return null;
	}
	const title = __(
		'History of reminders on a date',
		'fair-events-experimental'
	);
	const columns = {
		feed: __( 'Event feed', 'fair-events-experimental' ),
		date: __( 'Planned for', 'fair-events-experimental' ),
		outcome: __( 'Outcome', 'fair-events-experimental' ),
		channels: __( 'Channels', 'fair-events-experimental' ),
	};
	return (
		<Card className="fair-whatsapp-reminders__history">
			<CardHeader>
				<h2>{ title }</h2>
			</CardHeader>
			<CardBody>
				<AdminTable caption={ title }>
					<thead>
						<tr>
							<AdminTableHeaderCell variant="identity">
								{ columns.feed }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell>
								{ columns.date }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell variant="status">
								{ columns.outcome }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell>
								{ columns.channels }
							</AdminTableHeaderCell>
						</tr>
					</thead>
					<tbody>
						{ reminders.map( ( reminder ) => {
							const status = datedStatus( reminder );
							return (
								<tr key={ reminder.id }>
									<AdminTableCell
										variant="identity"
										label={ columns.feed }
									>
										<strong>{ reminder.feed_name }</strong>
										<br />
										<span className="description">
											{ reminder.member_name }
										</span>
									</AdminTableCell>
									<AdminTableCell label={ columns.date }>
										{ reminder.send_date_local }
									</AdminTableCell>
									<AdminTableCell
										variant="status"
										label={ columns.outcome }
									>
										<StatusLabel tone={ status.tone }>
											{ status.label }
										</StatusLabel>
										{ status.detail && (
											<p className="description">
												{ status.detail }
											</p>
										) }
									</AdminTableCell>
									<AdminTableCell label={ columns.channels }>
										<SendList sends={ reminder.sends } />
									</AdminTableCell>
								</tr>
							);
						} ) }
					</tbody>
				</AdminTable>
			</CardBody>
		</Card>
	);
}
