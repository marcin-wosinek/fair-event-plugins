/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';

/**
 * Load the stored Mollie connection. The server makes no Mollie call.
 *
 * @return {Promise<Object>} Connection status.
 */
export function loadMollieConnection() {
	return apiFetch( { path: '/fair-events/v1/mollie-connection' } );
}

/**
 * Start a Mollie authorization.
 *
 * @return {Promise<Object>} `{ authorize_url }`.
 */
export function startMollieAuthorization() {
	return apiFetch( {
		path: '/fair-events/v1/mollie-connection/authorize',
		method: 'POST',
	} );
}

/**
 * Complete a Mollie authorization from the return parameters.
 *
 * @param {Object} params         Return parameters.
 * @param {string} params.state   Returned state.
 * @param {string} params.handoff Returned handoff code.
 * @param {string} params.error   Returned error.
 * @return {Promise<Object>} Connection status.
 */
export function completeMollieAuthorization( { state, handoff, error } ) {
	return apiFetch( {
		path: '/fair-events/v1/mollie-connection/complete',
		method: 'POST',
		data: { state, handoff, error },
	} );
}

/**
 * Set the payment mode.
 *
 * @param {string} mode `test` or `live`.
 * @return {Promise<Object>} Connection status.
 */
export function saveMollieMode( mode ) {
	return apiFetch( {
		path: '/fair-events/v1/mollie-connection/mode',
		method: 'POST',
		data: { mode },
	} );
}

/**
 * Notice status for a failed connection request: a cancelled authorization
 * is information, a failure worth retrying is a warning, anything else that
 * needs the administrator to act is an error.
 *
 * @param {Object} error apiFetch rejection.
 * @return {string} `info`, `warning` or `error`.
 */
export function noticeStatusFor( error ) {
	const code = error && error.code;
	if ( code === 'mollie_authorization_cancelled' ) {
		return 'info';
	}
	if (
		code === 'mollie_unavailable' ||
		code === 'mollie_refresh_busy' ||
		code === 'mollie_credentials_unavailable'
	) {
		return 'warning';
	}
	return 'error';
}

/**
 * Read the connected profile back from Mollie.
 *
 * @return {Promise<Object>} `{ profile_id, profile_name, mode, refreshed }`.
 */
export function checkMollieConnection() {
	return apiFetch( {
		path: '/fair-events/v1/mollie-connection/check',
		method: 'POST',
	} );
}

/**
 * Authorization return parameters in the current URL, or null.
 *
 * @param {string} search `window.location.search`.
 * @return {Object|null} `{ state, handoff, error }`.
 */
export function readAuthorizationReturn( search ) {
	const params = new URLSearchParams( search );
	const state = params.get( 'state' );
	const handoff = params.get( 'mollie_handoff' ) || '';
	const error = params.get( 'error' ) || '';

	if ( ! state || ( ! handoff && ! error ) ) {
		return null;
	}

	return { state, handoff, error };
}

/**
 * The current URL without the authorization return parameters.
 *
 * @param {string} href `window.location.href`.
 * @return {string} Clean URL.
 */
export function withoutAuthorizationReturn( href ) {
	const url = new URL( href );
	[ 'state', 'mollie_handoff', 'error', 'error_description' ].forEach(
		( key ) => url.searchParams.delete( key )
	);
	return url.toString();
}
