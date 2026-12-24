/**
 * State of a team member's notification preferences page.
 *
 * One plain object holds what the server last said, the member's unsaved
 * choices and which request is running; the page renders from it only.
 */

/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';

export const PATH = '/fair-events-experimental/v1/notification-preferences';
export const TOKEN_HEADER = 'X-Fair-Notification-Preferences-Token';
export const INVALID_LINK = 'invalid_preferences_link';

/**
 * The token of a private link, from the page address's fragment.
 *
 * @param {string} hash `window.location.hash`.
 * @return {string} Token, or ''.
 */
export function tokenFromHash( hash ) {
	try {
		return decodeURIComponent( String( hash || '' ).replace( /^#/, '' ) );
	} catch ( error ) {
		return '';
	}
}

/**
 * The member's choices as saved.
 *
 * @param {Object} data Preferences from the API.
 * @return {Object} Draft.
 */
export function draftFromData( data ) {
	return {
		email: data.channels.email.enabled,
		whatsapp: data.channels.whatsapp.enabled,
		telegram: data.channels.telegram.enabled,
		hour: data.hour,
		consent: false,
	};
}

/**
 * Whether the draft differs from what is saved.
 *
 * @param {Object} state Page state.
 * @return {boolean} Whether there are unsaved choices.
 */
export function isDirty( { data, draft } ) {
	return (
		!! data &&
		JSON.stringify( draft ) !== JSON.stringify( draftFromData( data ) )
	);
}

/**
 * Whether the member still has to agree to WhatsApp messages at the number
 * shown before the channel can work.
 *
 * @param {Object} state Page state.
 * @return {boolean} Whether to ask for consent.
 */
export function asksConsent( { data, draft } ) {
	const { reason, consent_key: key } = data.channels.whatsapp;
	return draft.whatsapp && 'needs_consent' === reason && '' !== key;
}

/**
 * Body of a save. Consent is only sent when the member ticked it now, so a
 * form opened before they opted out cannot bring it back.
 *
 * @param {Object} state Page state.
 * @return {Object} PUT body.
 */
export function payload( state ) {
	const { data, draft } = state;
	return {
		email: draft.email,
		whatsapp: draft.whatsapp,
		telegram: draft.telegram,
		hour: draft.hour,
		whatsapp_consent:
			asksConsent( state ) && draft.consent
				? data.channels.whatsapp.consent_key
				: '',
	};
}

/**
 * Hours to choose from, as the hour in which a reminder arrives.
 *
 * @return {{value: number, label: string}[]} Options.
 */
export function hourOptions() {
	const time = ( hour ) => `${ String( hour % 24 ).padStart( 2, '0' ) }:00`;
	return Array.from( { length: 24 }, ( unused, hour ) => ( {
		value: hour,
		label: sprintf(
			/* translators: 1: start time, 2: end time, e.g. "09:00" and "10:00" */
			__( 'Between %1$s and %2$s', 'fair-events-experimental' ),
			time( hour ),
			time( hour + 1 )
		),
	} ) );
}

/**
 * What a channel needs before it can send, for the member.
 *
 * @param {string} channel Channel key.
 * @param {Object} state   Channel from the API.
 * @return {string} Text, or '' when nothing is missing.
 */
export function channelHelp( channel, state ) {
	switch ( state.reason ) {
		case 'no_address':
			return __(
				'The organizer has no valid email address for you. Ask them to add it.',
				'fair-events-experimental'
			);
		case 'no_number':
			return __(
				'The organizer has no phone number for you in international format. Ask them to add it.',
				'fair-events-experimental'
			);
		case 'whatsapp_unavailable':
			return __(
				'The organizer has not set up WhatsApp messages. You can choose it now; it starts once they do.',
				'fair-events-experimental'
			);
		case 'telegram_unavailable':
			return __(
				'The organizer has not set up Telegram messages. You can choose it now; it starts once they do and you connect your account.',
				'fair-events-experimental'
			);
		case 'needs_consent':
			return state.enabled
				? __(
						'Nothing is sent on WhatsApp until you agree below and save.',
						'fair-events-experimental'
					)
				: '';
		case 'not_connected':
			return state.enabled
				? __(
						'Nothing is sent on Telegram until you connect your account.',
						'fair-events-experimental'
					)
				: '';
	}
	return '';
}

/**
 * Call the page's API with the link's token.
 *
 * @param {string} token   Token.
 * @param {string} [path]  Path below the page's route.
 * @param {string} [method] HTTP method.
 * @param {Object} [data]  Body.
 * @return {Promise<Object>} Answer.
 */
export function request( token, path = '', method = 'GET', data ) {
	return apiFetch( {
		path: PATH + path,
		method,
		headers: { [ TOKEN_HEADER ]: token },
		...( data ? { data } : {} ),
	} );
}
