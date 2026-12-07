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
import { __, sprintf } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import RefundDialog from './RefundDialog.js';
import { formatPaymentAmount } from './PurchasePayments.js';
import { dateI18n, getSettings } from '@wordpress/date';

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
	const details = ( preview ) => {
		const transaction = preview.transaction;
		const alreadyRefunded =
			Number( preview.refunded_amount ) > 0
				? formatPaymentAmount(
						Number( preview.refunded_amount ),
						preview.currency
					)
				: null;
		return (
			<>
				<dt>{ __( 'Refund', 'fair-events' ) }</dt>
				<dd style={ { margin: 0 } }>
					<strong>
						{ sprintf(
							/* translators: %s: amount to refund, e.g. €70.00 */
							__( '%s to refund', 'fair-events' ),
							formatPaymentAmount(
								Number( preview.amount ),
								preview.currency
							)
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
								__( '%s already refunded', 'fair-events' ),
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
							<em>{ __( '(test payment)', 'fair-events' ) }</em>
						</>
					) }
				</dd>
			</>
		);
	};

	return (
		<RefundDialog
			path={ `/fair-events/v1/tickets/${ ticket.id }/refund` }
			title={ sprintf(
				/* translators: %s: ticket label, e.g. "Ticket 2 (AE2671B5)" */
				__( 'Refund %s', 'fair-events' ),
				ticketLabel
			) }
			confirmLabel={ __( 'Refund ticket', 'fair-events' ) }
			heldBy={ sprintf(
				/* translators: %s: name of the ticket holder */
				__( 'Held by %s.', 'fair-events' ),
				holderName
			) }
			loadingText={ __(
				'Checking whether this ticket can be refunded…',
				'fair-events'
			) }
			unavailable={ __(
				'This ticket can’t be refunded here.',
				'fair-events'
			) }
			renderDetails={ details }
			onClose={ onClose }
			onRefunded={ onRefunded }
		>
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
		</RefundDialog>
	);
}
