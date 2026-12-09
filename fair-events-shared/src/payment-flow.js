import apiFetch from '@wordpress/api-fetch';
import { extractErrorMessage, setButtonLoading } from './form-utils.js';

/**
 * Shared payment-integration lifecycle for blocks that create Mollie payments.
 *
 * Any block that creates a payment goes through the same three phases:
 * initiate (POST + redirect to checkout), callback (poll the canonical status
 * endpoint after the buyer returns), and restart (reset for a failed/expired
 * attempt). This module owns that lifecycle so blocks only describe their
 * inputs and presentation.
 *
 * @package FairEventsShared
 */

const MAX_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 3000;

/**
 * POST with `parse: false` so `apiFetch` rethrows an HTTP error as the raw
 * `Response` and its automatic nonce refresh-and-resend never runs. The body
 * is parsed here, after `apiFetch` has settled.
 *
 * @param {string} apiPath             REST path.
 * @param {Object} data                Request body.
 * @param {string} [staleSessionMessage] Message for a `rest_cookie_invalid_nonce` rejection.
 * @return {Promise<Object>} Parsed success body.
 */
async function fetchWithoutNonceRetry( apiPath, data, staleSessionMessage ) {
	let raw;
	try {
		raw = await apiFetch( {
			path: apiPath,
			method: 'POST',
			data,
			parse: false,
		} );
	} catch ( thrown ) {
		if ( ! thrown || typeof thrown.json !== 'function' ) {
			// Network-level failure, already a plain error object.
			throw thrown;
		}
		let error;
		try {
			error = await thrown.json();
		} catch ( parseFailure ) {
			error = {
				code: 'invalid_json',
				message: 'The server response could not be read.',
			};
		}
		if ( error && error.code === 'rest_cookie_invalid_nonce' ) {
			error = {
				...error,
				message: staleSessionMessage || error.message,
			};
		}
		throw error;
	}

	return raw && typeof raw.json === 'function' ? raw.json() : raw;
}

/**
 * Create a payment via a public REST endpoint and redirect to its checkout URL.
 *
 * @param {Object}        args                     Options.
 * @param {string}        args.apiPath             Hardcoded REST path to POST to.
 * @param {Object}        args.data                Request body.
 * @param {HTMLElement}   [args.button]             Submit button to put into a loading state while the request is in flight.
 * @param {string}        [args.loadingText]        Text shown on the button while loading (passed to setButtonLoading).
 * @param {string}        [args.defaultErrorMessage] Fallback error message when the API error has none.
 * @param {Function}      [args.onError]            Called with (message, error) when the request fails.
 * @param {boolean}       [args.suppressNonceRetry] Stop `apiFetch` from silently re-sending the request with a fresh nonce after a `rest_cookie_invalid_nonce` rejection. The request runs with `parse: false`, so `apiFetch` never sees the parsed nonce error; it is parsed here once the request has settled. Use for submissions that must reach the server only on a deliberate buyer action.
 * @param {string}        [args.staleSessionMessage] Message shown for a rejected nonce when `suppressNonceRetry` is set (asks the buyer to refresh the page).
 * @param {Function}      [args.onBeforeRedirect]   Called with the API response right before the browser leaves for `checkout_url`, e.g. to persist a credential for the return page. Must not throw.
 * @return {Promise<Object>} Resolves with the API response. On a `checkout_url` response the browser is redirected before the promise resolves.
 */
export async function initiatePayment( {
	apiPath,
	data,
	button,
	loadingText,
	defaultErrorMessage,
	onError,
	onBeforeRedirect,
	suppressNonceRetry,
	staleSessionMessage,
} ) {
	const restoreButton = button
		? setButtonLoading( button, loadingText )
		: null;

	try {
		const response = suppressNonceRetry
			? await fetchWithoutNonceRetry( apiPath, data, staleSessionMessage )
			: await apiFetch( {
					path: apiPath,
					method: 'POST',
					data,
				} );

		if ( response && response.checkout_url ) {
			if ( onBeforeRedirect ) {
				onBeforeRedirect( response );
			}
			window.location.href = response.checkout_url;
			return response;
		}

		if ( restoreButton ) {
			restoreButton();
		}

		return response;
	} catch ( error ) {
		if ( restoreButton ) {
			restoreButton();
		}
		if ( onError ) {
			onError( extractErrorMessage( error, defaultErrorMessage ), error );
		}
		throw error;
	}
}

/**
 * Poll a REST path until the response's `lifecycle_status` reaches a
 * terminal state (`confirmed`/`failed`), or `maxAttempts` is reached.
 *
 * Generic over the endpoint shape: any route that returns a
 * `lifecycle_status` of `confirmed`/`failed`/`processing` can be polled this
 * way, not just the connector's own status endpoint — callers that need more
 * than the three-way split (e.g. a resume/retry distinction) read the extra
 * fields off the same response passed to `onProcessing`.
 *
 * @param {Object}   args                Options.
 * @param {string}   args.path           Full REST path to poll (including any query string) — rebuilt fresh on every tick, so a caller can vary it per attempt if needed.
 * @param {Function} [args.onConfirmed]  Called with the response once `lifecycle_status` is `confirmed`.
 * @param {Function} [args.onFailed]     Called with the response once `lifecycle_status` is `failed`.
 * @param {Function} [args.onProcessing] Called with the response on each poll while still in progress.
 * @param {Function} [args.onExhausted]  Called after the final unresolved response.
 * @param {Function} [args.onError]      Called when a status request fails.
 * @param {number}   [args.maxAttempts]  Stop polling after this many ticks.
 * @param {number}   [args.intervalMs]   Delay between ticks.
 * @param {Object}   [args.headers]      Request headers sent with every tick (e.g. an access-token header).
 */
export function pollPaymentStatus( {
	path,
	headers,
	onConfirmed,
	onFailed,
	onProcessing,
	onExhausted,
	onError,
	maxAttempts = MAX_ATTEMPTS,
	intervalMs = POLL_INTERVAL_MS,
} ) {
	let stopped = false;
	poll( 0 );
	return function stopPolling() {
		stopped = true;
	};

	function poll( attempt ) {
		if ( stopped || attempt >= maxAttempts ) {
			return;
		}

		apiFetch( headers ? { path, headers } : { path } )
			.then( function ( response ) {
				if ( response.lifecycle_status === 'confirmed' ) {
					if ( onConfirmed ) {
						onConfirmed( response );
					}
					return;
				}

				if ( response.lifecycle_status === 'failed' ) {
					if ( onFailed ) {
						onFailed( response );
					}
					return;
				}

				if ( onProcessing ) {
					onProcessing( response );
				}

				if ( attempt + 1 >= maxAttempts ) {
					if ( onExhausted ) {
						onExhausted( response );
					}
					return;
				}

				setTimeout( function () {
					poll( attempt + 1 );
				}, intervalMs );
			} )
			.catch( function ( error ) {
				if ( onError ) {
					onError( error );
				}
			} );
	}
}

/**
 * Detect a return from the payment gateway and poll the canonical status
 * endpoint until the transaction reaches a terminal state.
 *
 * No-ops unless `fair_payment_callback=true` is present in the URL and a
 * transaction id is available (either passed in or read from the
 * `transaction_id` URL parameter).
 *
 * @param {Object}   args                Options.
 * @param {string}   args.statusPath     Hardcoded REST base path for the status resource (e.g. `/fair-payments-connector/v1/payments`). Polled at `${statusPath}/${transactionId}/status`.
 * @param {string}   [args.transactionId] Transaction id. Falls back to the `transaction_id` URL parameter.
 * @param {string}   [args.token]        Per-transaction access token sent as a query arg. Falls back to the `token` URL parameter. Prefer `headers`, which keep the token out of URLs.
 * @param {Object}   [args.headers]      Request headers sent with every status poll (e.g. an access-token header).
 * @param {Function} [args.onConfirmed]  Called with the status response once `lifecycle_status` is `confirmed`.
 * @param {Function} [args.onFailed]     Called with the status response once `lifecycle_status` is `failed`.
 * @param {Function} [args.onProcessing] Called with the status response on each poll while still `processing`.
 * @param {Function} [args.onError]      Called when a status request fails (e.g. the credential is missing or rejected).
 */
export function handlePaymentCallback( {
	statusPath,
	transactionId,
	token,
	headers,
	onConfirmed,
	onFailed,
	onProcessing,
	onError,
} ) {
	const params = new URLSearchParams( window.location.search );
	if ( params.get( 'fair_payment_callback' ) !== 'true' ) {
		return;
	}

	const resolvedTransactionId =
		transactionId || params.get( 'transaction_id' );
	const resolvedToken = token || params.get( 'token' ) || '';

	if ( ! resolvedTransactionId ) {
		return;
	}

	const query = resolvedToken
		? `?token=${ encodeURIComponent( resolvedToken ) }`
		: '';

	pollPaymentStatus( {
		path: `${ statusPath }/${ resolvedTransactionId }/status${ query }`,
		headers,
		onConfirmed,
		onFailed,
		onProcessing,
		onError,
	} );
}

/**
 * Render a sanitized payment-creation error into a message container.
 *
 * Always shows the generic message from `error`/`defaultMessage` (via
 * `extractErrorMessage`), matching plain error rendering elsewhere. When the
 * REST error additionally carries `error.data.admin` (only present for a
 * capability-checked admin — see `PaymentGatewayError::to_wp_error()` in the
 * connector), it appends the interpreted cause and fix-it links below the
 * message; both cause and link labels arrive already-translated from PHP, so
 * no client-side string-building is needed. Adds (never replaces) CSS
 * classes, so callers that re-query the container by its original class
 * (e.g. `.fair-payments-connector-error`) keep finding it on retry.
 *
 * @param {HTMLElement|null} container    Message container element. No-op when null.
 * @param {Object}           error        Error object from apiFetch (or any error with a `.data.admin` shape).
 * @param {string}           defaultMessage Fallback message when the error has none.
 * @param {string}           cssPrefix    CSS class prefix (e.g. 'fair-payments-connector').
 */
export function renderPaymentError(
	container,
	error,
	defaultMessage,
	cssPrefix
) {
	if ( ! container ) {
		return;
	}

	const message = extractErrorMessage( error, defaultMessage );
	const admin = error && error.data && error.data.admin;

	container.classList.add(
		cssPrefix + '-message',
		cssPrefix + '-message-error'
	);
	container.textContent = '';
	container.style.display = 'block';

	const messageEl = document.createElement( 'p' );
	messageEl.className = cssPrefix + '-message-text';
	messageEl.textContent = message;
	container.appendChild( messageEl );

	if ( admin && admin.cause ) {
		const causeEl = document.createElement( 'p' );
		causeEl.className = cssPrefix + '-message-admin-cause';
		causeEl.textContent = admin.cause;
		container.appendChild( causeEl );
	}

	if ( admin && Array.isArray( admin.links ) && admin.links.length > 0 ) {
		const list = document.createElement( 'ul' );
		list.className = cssPrefix + '-message-admin-links';
		admin.links.forEach( function ( link ) {
			const item = document.createElement( 'li' );
			const anchor = document.createElement( 'a' );
			anchor.href = link.url;
			anchor.textContent = link.label;
			anchor.target = '_blank';
			anchor.rel = 'noopener noreferrer';
			item.appendChild( anchor );
			list.appendChild( item );
		} );
		container.appendChild( list );
	}

	// Auto-hide like plain error messages elsewhere, but only when there is no
	// admin guidance to read — an admin following the links needs more than a
	// few seconds before the container disappears under them.
	if ( ! admin ) {
		setTimeout( function () {
			container.style.display = 'none';
		}, 8000 );
	}
}

/**
 * Wire a "try again" button that clears the callback URL params and restores
 * the form to a fresh state so the buyer can start a new payment attempt.
 *
 * @param {HTMLElement|null}                  args.button  The restart button. No-op when null.
 * @param {HTMLFormElement|HTMLElement} [args.form]  Element to reveal again. `reset()` is called on it when available.
 * @param {Function}                    [args.onReset] Called after the URL/form have been reset.
 */
export function wireRestartButton( { button, form, onReset } ) {
	if ( ! button ) {
		return;
	}

	button.addEventListener( 'click', function () {
		const url = new URL( window.location.href );
		url.searchParams.delete( 'fair_payment_callback' );
		url.searchParams.delete( 'transaction_id' );
		url.searchParams.delete( 'token' );
		window.history.replaceState( {}, '', url.toString() );

		if ( form ) {
			if ( typeof form.reset === 'function' ) {
				form.reset();
			}
			form.style.display = '';
		}

		if ( onReset ) {
			onReset();
		}
	} );
}
