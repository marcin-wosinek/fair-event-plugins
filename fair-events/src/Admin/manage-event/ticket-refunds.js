/**
 * Ticket refund wording and state for the List and Finance tabs (#2469).
 *
 * The server decides whether a ticket can be refunded and owns every
 * refund's state; these helpers only read what the API returned.
 */

/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Refund states that still hold the ticket's admission.
 */
export const HOLDING_REFUND_STATUSES = [ 'requested', 'uncertain', 'pending' ];

/**
 * Whether a refund still holds its ticket's admission.
 *
 * @param {Object|null} refund Refund from the API.
 * @return {boolean} Whether it is in progress
 */
export function isRefundInProgress( refund ) {
	return !! refund && HOLDING_REFUND_STATUSES.includes( refund.status );
}

/**
 * Whether the List offers to refund a ticket: a confirmed ticket, not
 * checked in, of a purchase with a paid charge, with no refund in progress
 * or completed. The server checks everything else when the dialog opens.
 *
 * @param {Object} signup Registration from the API.
 * @param {Object} ticket Ticket from the API.
 * @return {boolean} Whether to show the action
 */
export function canOfferRefund( signup, ticket ) {
	if ( ! ticket || ticket.status !== 'confirmed' || ticket.attended_at ) {
		return false;
	}
	if (
		isRefundInProgress( ticket.refund ) ||
		ticket.refund?.status === 'refunded'
	) {
		return false;
	}
	return ( signup.payment_history?.payments || [] ).some(
		( payment ) =>
			payment.role === 'charge' && payment.transaction?.status === 'paid'
	);
}

/**
 * A refund's state, in words.
 *
 * @param {Object} refund Refund from the API.
 * @return {string} Label
 */
export function refundStatusLabel( refund ) {
	switch ( refund.status ) {
		case 'requested':
		case 'uncertain':
		case 'pending':
			return __( 'Refund pending', 'fair-events' );
		case 'refunded':
			return __( 'Refunded', 'fair-events' );
		case 'failed':
			return __( 'Refund failed', 'fair-events' );
		case 'canceled':
			return __( 'Refund canceled', 'fair-events' );
		case 'not_created':
			return __( 'Refund not made', 'fair-events' );
		default:
			return refund.status;
	}
}

/**
 * What a refund's state means for the ticket.
 *
 * @param {Object}  refund   Refund from the API.
 * @param {boolean} released Whether the ticket admits nobody anyway: it was
 *                           cancelled, or its registration was deleted.
 * @return {string} Explanation
 */
export function refundStatusHelp( refund, released = false ) {
	if ( released ) {
		if ( isRefundInProgress( refund ) ) {
			return __(
				'Mollie hasn’t confirmed this refund yet.',
				'fair-events'
			);
		}
		if ( refund.status === 'refunded' ) {
			return __( 'The money was returned.', 'fair-events' );
		}
		return refund.error_message
			? sprintf(
					/* translators: %s: why the refund wasn't made */
					__(
						'%s Nothing was refunded. The ticket can be refunded again.',
						'fair-events'
					),
					refund.error_message
				)
			: __(
					'Nothing was refunded. The ticket can be refunded again.',
					'fair-events'
				);
	}
	if ( refund.status === 'uncertain' || refund.status === 'requested' ) {
		return __(
			'Mollie hasn’t confirmed this refund yet. The ticket can’t be checked in until its outcome is known.',
			'fair-events'
		);
	}
	if ( refund.status === 'pending' ) {
		return __(
			'Mollie is processing this refund. The ticket can’t be checked in, and keeps its place, until the refund completes.',
			'fair-events'
		);
	}
	if ( refund.status === 'refunded' ) {
		return __(
			'The money was returned. The ticket still admits its holder and keeps its place until you cancel it.',
			'fair-events'
		);
	}
	return refund.error_message
		? sprintf(
				/* translators: %s: why the refund wasn't made */
				__(
					'%s The ticket admits its holder again and can be refunded again.',
					'fair-events'
				),
				refund.error_message
			)
		: __(
				'Nothing was refunded. The ticket admits its holder again and can be refunded again.',
				'fair-events'
			);
}

/**
 * A short note on what a refund's state means, for the List row.
 *
 * @param {Object} refund Refund from the API.
 * @return {string} Note, or '' when there is nothing to add
 */
export function refundRowNote( refund ) {
	if ( isRefundInProgress( refund ) ) {
		return __(
			'Can’t be checked in until Mollie confirms.',
			'fair-events'
		);
	}
	if ( refund.status === 'refunded' ) {
		return __(
			'Still admits its holder until you cancel the ticket.',
			'fair-events'
		);
	}
	return __( 'Nothing was refunded.', 'fair-events' );
}

/**
 * Whether a refund is of one session (activity reservation) of a ticket
 * rather than of the whole ticket (#2637).
 *
 * @param {Object|null} refund Refund from the API.
 * @return {boolean} Whether it is a session refund
 */
export function isSessionRefund( refund ) {
	return !! refund && refund.scope === 'activity';
}

/**
 * What a session refund's state means for the session and the ticket.
 *
 * @param {Object}  refund   Session refund from the API.
 * @param {boolean} released Whether the session was cancelled since.
 * @return {string} Explanation
 */
export function sessionRefundHelp( refund, released = false ) {
	if ( released ) {
		return refund.status === 'refunded'
			? __( 'The money was returned.', 'fair-events' )
			: __( 'Nothing was refunded.', 'fair-events' );
	}
	if ( isRefundInProgress( refund ) ) {
		return __(
			'Mollie hasn’t confirmed this refund yet. The session keeps its place, and the ticket can’t be refunded as a whole, until the outcome is known.',
			'fair-events'
		);
	}
	if ( refund.status === 'refunded' ) {
		return __(
			'The money was returned. The session stays booked and keeps its place until you cancel it.',
			'fair-events'
		);
	}
	return refund.error_message
		? sprintf(
				/* translators: %s: why the refund wasn't made */
				__(
					'%s The session is still booked and can be refunded again.',
					'fair-events'
				),
				refund.error_message
			)
		: __(
				'Nothing was refunded. The session is still booked and can be refunded again.',
				'fair-events'
			);
}
