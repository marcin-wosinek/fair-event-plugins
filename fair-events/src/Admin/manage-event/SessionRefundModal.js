/**
 * Confirm a refund of one session of a ticket (#2637).
 *
 * Shows the session, the amount and currency and what happens to the
 * booking before the organizer confirms; the server decides eligibility.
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
	const details = ( preview ) => {
		const transaction = preview.transaction;
		return (
			<>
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
							formatPaymentAmount(
								Number( preview.amount ),
								preview.currency
							)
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
							<em>{ __( '(test payment)', 'fair-events' ) }</em>
						</>
					) }
				</dd>
			</>
		);
	};

	return (
		<RefundDialog
			path={ `/fair-events/v1/ticket-sessions/${ session.id }/refund` }
			title={ sprintf(
				/* translators: 1: session name, 2: ticket reference */
				__( 'Refund session %1$s — ticket %2$s', 'fair-events' ),
				session.name,
				ticketLabel
			) }
			confirmLabel={ __( 'Refund session', 'fair-events' ) }
			heldBy={ sprintf(
				/* translators: %s: name of the ticket holder */
				__( 'Ticket held by %s.', 'fair-events' ),
				holderName
			) }
			loadingText={ __(
				'Checking whether this session can be refunded…',
				'fair-events'
			) }
			unavailable={ __(
				'This session can’t be refunded here.',
				'fair-events'
			) }
			renderDetails={ details }
			onClose={ onClose }
			onRefunded={ onRefunded }
		>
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
		</RefundDialog>
	);
}
