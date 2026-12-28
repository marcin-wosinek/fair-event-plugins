import { __, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';

/**
 * Describes a participant's pending mailing request, which is separate from
 * the mailing permission they have now.
 *
 * @param {Object|null} request `mailing_request` of a participant, with UTC times.
 * @return {string} Text for organizers.
 */
export function mailingRequestLabel( request ) {
	if ( ! request ) {
		return '—';
	}
	if ( ! request.expires_at ) {
		return __( 'Pending, does not expire', 'fair-audience' );
	}
	return sprintf(
		/* translators: %s: date and time when the request expires */
		__( 'Pending until %s', 'fair-audience' ),
		dateI18n( getSettings().formats.datetime, request.expires_at )
	);
}
