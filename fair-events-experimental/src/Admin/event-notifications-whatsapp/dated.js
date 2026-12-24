/**
 * Model of a feed's date-only reminder: its draft, what keeps it from being
 * saved or sent, and the wording of its history.
 */

/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import { channelProblem } from '../team-members/channels.js';
import { templateKey } from '../whatsapp-reminders/model.js';
import { outcomeText } from '../whatsapp/DeliveryHistory.js';

/**
 * The editable state of a feed's waiting reminder. A new one starts with
 * the weekly reminder's member and template, which it may replace.
 *
 * @param {Object} feed Feed from the API, with `dated`.
 * @return {Object} Draft.
 */
export function datedDraft( feed ) {
	const pending = feed.dated?.pending;
	const source = pending || feed.reminder;
	const memberId = pending
		? pending.member_id
		: feed.reminder?.recipient?.member_id;
	return {
		member_id: memberId ? String( memberId ) : '',
		send_date: pending?.send_date || '',
		template: templateKey( source?.template || null ),
	};
}

/**
 * Why a draft cannot be saved yet.
 *
 * @param {Object}   draft   Draft.
 * @param {Object[]} members Members with `id` and `opted_in`.
 * @param {string}   today   Today in the site's time zone, `Y-m-d`.
 * @param {string}   saved   Date already saved, which may have passed.
 * @return {string|null} The first problem, or null.
 */
export function datedProblem( draft, members, today, saved = '' ) {
	const member = members.find(
		( { id } ) => String( id ) === draft.member_id
	);
	if ( ! member ) {
		return __( 'Choose a team member.', 'fair-events-experimental' );
	}
	if ( ! member.opted_in ) {
		return __(
			'This team member has not turned on any channel. Send them their preferences link from Team members first.',
			'fair-events-experimental'
		);
	}
	if ( ! /^\d{4}-\d{2}-\d{2}$/.test( draft.send_date ) ) {
		return __( 'Choose a date.', 'fair-events-experimental' );
	}
	if ( draft.send_date < today && draft.send_date !== saved ) {
		return __(
			'Choose today or a later date.',
			'fair-events-experimental'
		);
	}
	return null;
}

/**
 * The request body that saves a draft.
 *
 * @param {Object}  draft   Draft.
 * @param {boolean} convert Whether it replaces the weekly reminder.
 * @return {Object} PUT body.
 */
export function datedPayload( draft, convert ) {
	const [ name, language ] = draft.template.split( '|' );
	return {
		member_id: Number.parseInt( draft.member_id, 10 ),
		send_date: draft.send_date,
		template: name ? { name, language } : null,
		convert,
	};
}

/**
 * Why a reminder waits, was cancelled or ended without a message.
 *
 * @param {string} reason Reason code from the API.
 * @return {string} Text, or ''.
 */
export function reminderReason( reason ) {
	switch ( reason ) {
		case 'feed_unavailable':
			return __(
				'The event feed is disabled. Enable it in Event Feeds.',
				'fair-events-experimental'
			);
		case 'feed_deleted':
			return __(
				'The event feed was deleted.',
				'fair-events-experimental'
			);
		case 'member_deleted':
			return __(
				'The team member’s profile was deleted.',
				'fair-events-experimental'
			);
		case 'summary_unavailable':
			return __(
				'The feed’s weekly summary is unavailable. Check the feed and its page in Event Feeds.',
				'fair-events-experimental'
			);
		case 'empty_week':
			return __(
				'The feed had no events in the week of the last attempt. It is tried again the next day.',
				'fair-events-experimental'
			);
		case 'weekly_active':
			return __(
				'The weekly reminder is on again. Turn it off, or remove this reminder.',
				'fair-events-experimental'
			);
		case 'weekly_running':
			return __(
				'The weekly reminder is being sent. This one is checked again soon.',
				'fair-events-experimental'
			);
		case 'weekly_delivered':
			return __(
				'The weekly reminder of that week had already gone out, so this one was not sent.',
				'fair-events-experimental'
			);
		case 'retrying':
			return __(
				'A channel refused the message for now. Only that channel is tried again, in the team member’s hour.',
				'fair-events-experimental'
			);
		case 'no_ready_channel':
			return __(
				'No channel is ready. It goes out in the team member’s next hour once one is.',
				'fair-events-experimental'
			);
		case 'removed':
			return __(
				'An administrator removed it.',
				'fair-events-experimental'
			);
		case 'not_converted':
			return __(
				'The weekly reminder could not be turned off, so this one was not kept.',
				'fair-events-experimental'
			);
	}
	return '';
}

/**
 * What a failed or skipped send ran into.
 *
 * @param {string} reason Reason code from the API.
 * @return {string} Text.
 */
function sendReason( reason ) {
	switch ( reason ) {
		case 'chat_blocked':
			return __(
				'The team member blocked the bot or deleted the chat. Ask them to connect Telegram again.',
				'fair-events-experimental'
			);
		case 'invalid_token':
			return __(
				'Telegram refused the bot’s token. Check the bot in Team members.',
				'fair-events-experimental'
			);
		case 'rate_limited':
			return __(
				'The service asked to send less often.',
				'fair-events-experimental'
			);
		case 'transport':
			return __(
				'The connection to the service failed.',
				'fair-events-experimental'
			);
		case 'mail_failed':
			return __(
				'The site could not send the email. Check its email setup.',
				'fair-events-experimental'
			);
		case 'templates_unavailable':
			return __(
				'The WhatsApp templates could not be checked. Check the WhatsApp connection.',
				'fair-events-experimental'
			);
		case 'template_invalid':
			return __(
				'The WhatsApp template is no longer approved, or its button no longer opens the feed’s link. Choose another one.',
				'fair-events-experimental'
			);
	}
	return (
		channelProblem( reason ) ||
		__(
			'The service did not accept the message.',
			'fair-events-experimental'
		)
	);
}

/**
 * The status of a message on one channel.
 *
 * @param {Object} send Send from the API.
 * @return {{tone: string, label: string, detail: string}} Status.
 */
export function sendStatus( send ) {
	const tones = {
		delivered: 'success',
		read: 'success',
		failed: 'error',
		not_accepted: 'error',
	};
	switch ( send.state ) {
		case 'accepted':
			if ( send.delivery ) {
				const { title, message } = outcomeText( send.delivery );
				return {
					tone: tones[ send.delivery.outcome ] || 'info',
					label: title,
					detail: message,
				};
			}
			return {
				tone: 'success',
				label: __( 'Sent', 'fair-events-experimental' ),
				detail: '',
			};
		case 'uncertain':
			return {
				tone: 'warning',
				label: __( 'Outcome unknown', 'fair-events-experimental' ),
				detail: __(
					'The send was interrupted or not confirmed, so the message may have gone out. It is not repeated. Ask the team member.',
					'fair-events-experimental'
				),
			};
		case 'retry':
			return {
				tone: 'warning',
				label: __( 'Trying again', 'fair-events-experimental' ),
				detail: sendReason( send.reason ),
			};
		case 'failed':
			return {
				tone: 'error',
				label: __( 'Not sent', 'fair-events-experimental' ),
				detail: sendReason( send.reason ),
			};
		case 'skipped':
			return {
				tone: 'neutral',
				label: __( 'Skipped', 'fair-events-experimental' ),
				detail: sendReason( send.reason ),
			};
		case 'sending':
			return {
				tone: 'info',
				label: __( 'Sending', 'fair-events-experimental' ),
				detail: '',
			};
	}
	return {
		tone: 'neutral',
		label: __( 'Waiting', 'fair-events-experimental' ),
		detail: '',
	};
}

/**
 * The status of a reminder as a whole.
 *
 * @param {Object} reminder Waiting or finished reminder from the API.
 * @return {{tone: string, label: string, detail: string}} Status.
 */
export function datedStatus( reminder ) {
	const detail = reminderReason( reminder.reason );
	switch ( reminder.state ) {
		case 'completed':
			if (
				! reminder.sends.some( ( { state } ) =>
					[ 'accepted', 'uncertain' ].includes( state )
				)
			) {
				return {
					tone: 'neutral',
					label: __( 'Not needed', 'fair-events-experimental' ),
					detail,
				};
			}
			return reminder.sends.some( ( { state } ) => 'accepted' === state )
				? {
						tone: 'success',
						label: __( 'Sent', 'fair-events-experimental' ),
						detail,
					}
				: {
						tone: 'warning',
						label: __(
							'Outcome unknown',
							'fair-events-experimental'
						),
						detail,
					};
		case 'failed':
			return {
				tone: 'error',
				label: __( 'Not sent', 'fair-events-experimental' ),
				detail:
					detail ||
					__(
						'Every channel refused the message.',
						'fair-events-experimental'
					),
			};
		case 'cancelled':
			return {
				tone: 'neutral',
				label: __( 'Cancelled', 'fair-events-experimental' ),
				detail,
			};
	}
	const blocked =
		! reminder.can_send ||
		[ 'feed_unavailable', 'summary_unavailable', 'weekly_active' ].includes(
			reminder.reason
		);
	return {
		tone: blocked ? 'warning' : 'success',
		label: blocked
			? __( 'Planned, not sending', 'fair-events-experimental' )
			: __( 'Planned', 'fair-events-experimental' ),
		detail:
			! reminder.can_send && 'no_ready_channel' !== reminder.reason
				? detail || reminderReason( 'no_ready_channel' )
				: detail,
	};
}
