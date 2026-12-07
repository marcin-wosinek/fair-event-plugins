/**
 * State of a refund confirmation dialog, shared by the ticket (#2469) and
 * session (#2637) refunds.
 *
 * Loads what the refund would be from the server, which decides
 * eligibility. One state object holds the dialog's phase, so the confirming
 * button, the explanation and the error all follow from it. Confirming sends
 * the amount that was shown; if the server says it changed, the new preview
 * replaces the old one to be confirmed again instead of refunding unseen.
 */

/**
 * WordPress dependencies
 */
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

/**
 * Phases: loading → ready | unavailable | load_failed; ready → sending →
 * (closed through onRefunded) | ready with an error.
 */
const INITIAL = { phase: 'loading', preview: null, error: null };

/**
 * @param {string}   path       REST path serving both the preview (GET) and
 *                              the request (POST).
 * @param {Function} onRefunded Called with the refund once requested.
 * @return {{phase: string, preview: ?Object, error: ?string, confirm: Function}} State and the confirm action.
 */
export default function useRefundDialog( path, onRefunded ) {
	const [ state, setState ] = useState( INITIAL );

	useEffect( () => {
		let active = true;
		apiFetch( { path } )
			.then( ( preview ) => {
				if ( active ) {
					setState( {
						phase: preview.eligible ? 'ready' : 'unavailable',
						preview,
						error: null,
					} );
				}
			} )
			.catch( ( error ) => {
				if ( active ) {
					setState( {
						phase: 'load_failed',
						preview: null,
						error:
							error?.message ||
							__(
								'The refund details could not be loaded. Try again.',
								'fair-events'
							),
					} );
				}
			} );
		return () => {
			active = false;
		};
	}, [ path ] );

	const confirm = () => {
		if ( state.phase !== 'ready' ) {
			return;
		}
		setState( ( current ) => ( {
			...current,
			phase: 'sending',
			error: null,
		} ) );
		apiFetch( {
			path,
			method: 'POST',
			data: { expected_amount: state.preview?.amount },
		} )
			.then( ( refund ) => onRefunded( refund ) )
			.catch( ( error ) => {
				if (
					error?.code === 'refund_changed' &&
					error?.data?.preview
				) {
					setState( {
						phase: error.data.preview.eligible
							? 'ready'
							: 'unavailable',
						preview: error.data.preview,
						error: error.message,
					} );
					return;
				}
				setState( ( current ) => ( {
					...current,
					phase: error?.data?.reason ? 'unavailable' : 'ready',
					preview: error?.data?.reason
						? {
								...current.preview,
								eligible: false,
								reason: error.data.reason,
								message: error.message,
							}
						: current.preview,
					error: error?.data?.reason
						? null
						: error?.message ||
							__(
								'The refund could not be requested. Nothing was refunded. Try again.',
								'fair-events'
							),
				} ) );
			} );
	};

	return { ...state, confirm };
}
