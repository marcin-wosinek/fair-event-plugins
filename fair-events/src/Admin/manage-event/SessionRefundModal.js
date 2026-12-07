/**
 * Confirm a refund of one session of a ticket (#2637).
 *
 * Loads what the refund would be from the server, which decides
 * eligibility, then shows the session, the amount and currency and what
 * happens to the booking before the organizer confirms. One state object
 * holds the dialog's phase, so the confirming button, the explanation and
 * the error all follow from it.
 */

/**
 * WordPress dependencies
 */
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { Notice, Spinner } from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import { formatPaymentAmount } from './PurchasePayments.js';

/**
 * Phases: loading → ready | unavailable | load_failed; ready → sending →
 * (closed through onRefunded) | ready with an error.
 */
const INITIAL = { phase: 'loading', preview: null, error: null };

/**
 * @param {Object}   props
 * @param {Object}   props.session     Session from the ticket detail.
 * @param {string}   props.ticketLabel Ticket label, e.g. "AE2671B5".
 * @param {string}   props.holderName  Who holds the ticket.
 * @param {string}   props.whenLabel   Date and time of the session, or ''.
 * @param {Function} props.onClose     Dismissed without refunding.
 * @param {Function} props.onRefunded  Called with the refund once requested.
 * @return {Element} The dialog
 */
export default function SessionRefundModal( {
	session,
	ticketLabel,
	holderName,
	whenLabel,
	onClose,
	onRefunded,
} ) {
	const [ state, setState ] = useState( INITIAL );

	useEffect( () => {
		let active = true;
		apiFetch( {
			path: `/fair-events/v1/ticket-sessions/${ session.id }/refund`,
		} )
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
	}, [ session.id ] );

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
			path: `/fair-events/v1/ticket-sessions/${ session.id }/refund`,
			method: 'POST',
			data: { expected_amount: state.preview?.amount },
		} )
			.then( ( refund ) => onRefunded( refund ) )
			.catch( ( error ) => {
				// The amount or eligibility changed since this was shown:
				// show the new state to confirm again.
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

	const { phase, preview, error } = state;
	const transaction = preview?.transaction;
	const amount =
		preview?.amount !== null && preview?.amount !== undefined
			? formatPaymentAmount( Number( preview.amount ), preview.currency )
			: null;

	return (
		<ConfirmActionModal
			title={ sprintf(
				/* translators: 1: session name, 2: ticket reference */
				__( 'Refund session %1$s — ticket %2$s', 'fair-events' ),
				session.name,
				ticketLabel
			) }
			confirmLabel={ __( 'Refund session', 'fair-events' ) }
			busyLabel={ __( 'Requesting refund…', 'fair-events' ) }
			isDestructive
			isBusy={ phase === 'sending' }
			confirmDisabled={ phase !== 'ready' }
			error={ error }
			onConfirm={ confirm }
			onCancel={ onClose }
		>
			<p style={ { margin: 0 } }>
				{ sprintf(
					/* translators: %s: name of the ticket holder */
					__( 'Ticket held by %s.', 'fair-events' ),
					holderName
				) }
			</p>

			{ phase === 'loading' && (
				<p style={ { margin: 0 } }>
					<Spinner />
					{ __(
						'Checking whether this session can be refunded…',
						'fair-events'
					) }
				</p>
			) }

			{ phase === 'unavailable' && preview && (
				<Notice status="warning" isDismissible={ false }>
					<strong>
						{ __(
							'This session can’t be refunded here.',
							'fair-events'
						) }
					</strong>{ ' ' }
					{ preview.message }
				</Notice>
			) }

			{ ( phase === 'ready' || phase === 'sending' ) && preview && (
				<>
					<dl
						className="fair-events-ticket-refund__details"
						style={ {
							display: 'grid',
							gridTemplateColumns: 'max-content 1fr',
							gap: '4px 16px',
							margin: 0,
						} }
					>
						<dt>{ __( 'Session', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							{ session.name }
							{ whenLabel && <> — { whenLabel }</> }
						</dd>
						<dt>{ __( 'Refund', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							<strong>
								{ sprintf(
									/* translators: %s: amount to refund, e.g. €30.00 */
									__( '%s to refund', 'fair-events' ),
									amount
								) }
							</strong>{ ' ' }
							{ sprintf(
								/* translators: %s: ISO currency code, e.g. EUR */
								__(
									'(%s, what was paid for this session)',
									'fair-events'
								),
								preview.currency
							) }
						</dd>
						<dt>{ __( 'Original payment', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							{ sprintf(
								/* translators: 1: payment number, 2: payment total */
								__( '#%1$d — %2$s', 'fair-events' ),
								transaction.id,
								formatPaymentAmount(
									transaction.amount,
									transaction.currency
								)
							) }
							{ transaction.mode === 'test' && (
								<>
									{ ' ' }
									<em>
										{ __(
											'(test payment)',
											'fair-events'
										) }
									</em>
								</>
							) }
						</dd>
					</dl>
					<p style={ { margin: 0 } }>
						{ __(
							'Mollie returns the money to the original payment method. While Mollie processes the refund, the session keeps its place. Once it is refunded, the session’s place is released. If the refund fails, the booking stays as it is.',
							'fair-events'
						) }
					</p>
					<p style={ { margin: 0 } }>
						{ __(
							'The ticket stays valid for its other sessions, and other tickets of this purchase aren’t affected.',
							'fair-events'
						) }
					</p>
				</>
			) }

			{ phase === 'load_failed' && (
				<Notice status="error" isDismissible={ false }>
					{ __(
						'The refund details could not be loaded, so nothing can be refunded yet. Close this dialog and try again.',
						'fair-events'
					) }
				</Notice>
			) }
		</ConfirmActionModal>
	);
}
