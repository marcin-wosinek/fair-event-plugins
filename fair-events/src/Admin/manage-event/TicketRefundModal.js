/**
 * Confirm a refund of one ticket (#2469).
 *
 * When sessions of the ticket were refunded on their own (#2637), the
 * confirmation shows what remains to refund and what was already refunded,
 * and sends the amount it showed so a stale screen can't refund another one.
 *
 * Loads what the refund would be from the server, which decides
 * eligibility, then shows the amount, the original payment and what
 * happens to admission before the organizer confirms. One state object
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
import { dateI18n, getSettings } from '@wordpress/date';

/**
 * Phases: loading → ready | unavailable | load_failed; ready → sending →
 * (closed through onRefunded) | ready with an error.
 */
const INITIAL = { phase: 'loading', preview: null, error: null };

/**
 * @param {Object}   props
 * @param {Object}   props.ticket      Ticket from the List.
 * @param {string}   props.ticketLabel Ticket label, e.g. "Ticket 2 (AE2671B5)".
 * @param {string}   props.holderName  Who holds it.
 * @param {Function} props.onClose     Dismissed without refunding.
 * @param {Function} props.onRefunded  Called with the refund once requested.
 * @return {Element} The dialog
 */
export default function TicketRefundModal( {
	ticket,
	ticketLabel,
	holderName,
	onClose,
	onRefunded,
} ) {
	const [ state, setState ] = useState( INITIAL );

	useEffect( () => {
		let active = true;
		apiFetch( { path: `/fair-events/v1/tickets/${ ticket.id }/refund` } )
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
	}, [ ticket.id ] );

	const confirm = () => {
		setState( ( current ) => ( {
			...current,
			phase: 'sending',
			error: null,
		} ) );
		apiFetch( {
			path: `/fair-events/v1/tickets/${ ticket.id }/refund`,
			method: 'POST',
			data: { expected_amount: state.preview?.amount },
		} )
			.then( ( refund ) => onRefunded( refund ) )
			.catch( ( error ) => {
				// The amount changed since this was shown: show the new one
				// to confirm again instead of refunding it unseen.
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
	const alreadyRefunded =
		Number( preview?.refunded_amount ) > 0
			? formatPaymentAmount(
					Number( preview.refunded_amount ),
					preview.currency
				)
			: null;

	return (
		<ConfirmActionModal
			title={ sprintf(
				/* translators: %s: ticket label, e.g. "Ticket 2 (AE2671B5)" */
				__( 'Refund %s', 'fair-events' ),
				ticketLabel
			) }
			confirmLabel={ __( 'Refund ticket', 'fair-events' ) }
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
					__( 'Held by %s.', 'fair-events' ),
					holderName
				) }
			</p>

			{ phase === 'loading' && (
				<p style={ { margin: 0 } }>
					<Spinner />
					{ __(
						'Checking whether this ticket can be refunded…',
						'fair-events'
					) }
				</p>
			) }

			{ phase === 'unavailable' && preview && (
				<Notice status="warning" isDismissible={ false }>
					<strong>
						{ __(
							'This ticket can’t be refunded here.',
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
						<dt>{ __( 'Refund', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							<strong>
								{ sprintf(
									/* translators: %s: amount to refund, e.g. €70.00 */
									__( '%s to refund', 'fair-events' ),
									amount
								) }
							</strong>{ ' ' }
							{ alreadyRefunded
								? sprintf(
										/* translators: %s: ISO currency code, e.g. EUR */
										__(
											'(%s, the rest of this ticket’s price)',
											'fair-events'
										),
										preview.currency
									)
								: sprintf(
										/* translators: %s: ISO currency code, e.g. EUR */
										__(
											'(%s, the full price of this ticket)',
											'fair-events'
										),
										preview.currency
									) }
						</dd>
						{ alreadyRefunded && (
							<>
								<dt>{ __( 'Refunded', 'fair-events' ) }</dt>
								<dd style={ { margin: 0 } }>
									{ sprintf(
										/* translators: %s: amount refunded already, e.g. €30.00 */
										__(
											'%s already refunded',
											'fair-events'
										),
										alreadyRefunded
									) }
								</dd>
							</>
						) }
						<dt>{ __( 'Original payment', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							{ sprintf(
								/* translators: 1: payment number, 2: payment total, 3: payment date */
								__( '#%1$d — %2$s on %3$s', 'fair-events' ),
								transaction.id,
								formatPaymentAmount(
									transaction.amount,
									transaction.currency
								),
								transaction.created_at
									? dateI18n(
											getSettings().formats.date,
											transaction.created_at
										)
									: '—'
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
							'Mollie returns the money to the original payment method. Until Mollie confirms the refund, the ticket shows Refund pending, can’t be checked in and keeps its place. Once it is refunded, the ticket no longer admits anyone and its place is released. If the refund fails, the ticket admits its holder again.',
							'fair-events'
						) }
					</p>
					<p style={ { margin: 0 } }>
						{ __(
							'Other tickets of this purchase aren’t affected.',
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
