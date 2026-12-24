/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';

export const CHANNELS = [ 'email', 'whatsapp', 'telegram' ];

/**
 * Name of a notification channel.
 *
 * @param {string} channel Channel key.
 * @return {string} Name.
 */
export function channelName( channel ) {
	return {
		email: __( 'Email', 'fair-events-experimental' ),
		whatsapp: __( 'WhatsApp', 'fair-events-experimental' ),
		telegram: __( 'Telegram', 'fair-events-experimental' ),
	}[ channel ];
}

/**
 * What keeps a channel a member chose from sending, for administrators.
 *
 * @param {string} reason Reason code from the API.
 * @return {string} Text, or '' for an unknown code.
 */
export function channelProblem( reason ) {
	switch ( reason ) {
		case 'no_address':
			return __(
				'The profile has no valid email address.',
				'fair-events-experimental'
			);
		case 'no_number':
			return __(
				'The profile has no phone number in international format.',
				'fair-events-experimental'
			);
		case 'needs_consent':
			return __(
				'They still have to agree to WhatsApp messages at their current number, on their preferences page.',
				'fair-events-experimental'
			);
		case 'whatsapp_unavailable':
			return __(
				'The WhatsApp connection is off or not validated.',
				'fair-events-experimental'
			);
		case 'telegram_unavailable':
			return __(
				'No Telegram bot is connected. Connect one in Team members.',
				'fair-events-experimental'
			);
		case 'not_connected':
			return __(
				'They still have to connect their Telegram account, on their preferences page.',
				'fair-events-experimental'
			);
		case 'no_template':
			return __(
				'No WhatsApp template is chosen for this reminder.',
				'fair-events-experimental'
			);
		case 'template_url_changed':
			return __(
				'The feed’s link changed since the WhatsApp template was chosen. Choose a template whose button opens the new link.',
				'fair-events-experimental'
			);
		case 'channel_off':
			return __(
				'They turned this channel off.',
				'fair-events-experimental'
			);
	}
	return '';
}
