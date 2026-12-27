/**
 * Confirms cancelling one ticket, or one session of it (#2929).
 *
 * Cancelling ends an entitlement and releases its places. It never returns
 * money, so the dialog says what was refunded and that refunding is a
 * separate action to take first.
 */

/**
 * WordPress dependencies
 */
import { useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';

const flush = { margin: 0 };

/**
 * What cancelling means for the money.
 *
 * @param {boolean} refunded  Whether the ticket or session was refunded.
 * @param {boolean} isSession Whether one session is being cancelled.
 * @return {string} Sentence
 */
function moneyNote( refunded, isSession ) {
	if ( refunded ) {
		return __(
			'It was refunded already. Cancelling doesn’t change the payment or the refund.',
			'fair-events'
		);
	}
	return isSession
		? __(
				'Cancelling refunds nothing. If money is due for this session, refund it first: a cancelled session can’t be refunded on its own.',
				'fair-events'
			)
		: __(
				'Cancelling refunds nothing. If money is due for this ticket, refund it first: a cancelled ticket can’t be refunded here.',
				'fair-events'
			);
}

/**
 * @param {Object}      props
 * @param {Object}      props.ticket     Ticket from the detail endpoint.
 * @param {Object|null} props.session    Session to cancel, or null for the whole ticket.
 * @param {string}      props.holderName Who holds the ticket.
 * @param {Function}    props.onClose    Dismissed without cancelling.
 * @param {Function}    props.onRevoked  Called once it was cancelled.
 * @return {Element} The dialog
 */
export default function RevokeModal( {
	ticket,
	session,
	holderName,
	onClose,
	onRevoked,
} ) {
	const [ state, setState ] = useState( { isBusy: false, error: null } );
	// Set at once, so a double click can't send a second request.
	const sending = useRef( false );
	const refund = session ? session.refund : ticket.refund?.refund;

	const confirm = () => {
		if ( sending.current ) {
			return;
		}
		sending.current = true;
		setState( { isBusy: true, error: null } );
		apiFetch( {
			path: session
				? `/fair-events/v1/ticket-sessions/${ session.id }/revoke`
				: `/fair-events/v1/tickets/${ ticket.id }/revoke`,
			method: 'POST',
		} )
			.then( onRevoked )
			.catch( ( error ) => {
				sending.current = false;
				setState( {
					isBusy: false,
					error:
						error?.message ||
						__(
							'The cancellation could not be saved. Try again.',
							'fair-events'
						),
				} );
			} );
	};

	return (
		<ConfirmActionModal
			title={
				session
					? sprintf(
							/* translators: 1: session name, 2: ticket reference */
							__(
								'Cancel session %1$s — ticket %2$s',
								'fair-events'
							),
							session.name,
							ticket.reference
						)
					: sprintf(
							/* translators: %s: ticket reference, e.g. AE2671B5 */
							__( 'Cancel ticket %s', 'fair-events' ),
							ticket.reference
						)
			}
			confirmLabel={
				session
					? __( 'Cancel session', 'fair-events' )
					: __( 'Cancel ticket', 'fair-events' )
			}
			cancelLabel={
				session
					? __( 'Keep session', 'fair-events' )
					: __( 'Keep ticket', 'fair-events' )
			}
			busyLabel={ __( 'Cancelling…', 'fair-events' ) }
			isDestructive
			isBusy={ state.isBusy }
			error={ state.error }
			onConfirm={ confirm }
			onCancel={ onClose }
		>
			<p style={ flush }>
				{ sprintf(
					/* translators: %s: ticket holder's name */
					__( 'Held by %s.', 'fair-events' ),
					holderName
				) }
			</p>
			<p style={ flush }>
				{ session
					? __(
							'The session’s place is released and can be booked by someone else. The ticket stays valid for everything else booked on it.',
							'fair-events'
						)
					: __(
							'The ticket no longer admits anyone, and its place and sessions can be booked by someone else. Other tickets of this purchase aren’t affected. A cancelled ticket can’t be reactivated.',
							'fair-events'
						) }
			</p>
			<p style={ flush }>
				{ moneyNote( refund?.status === 'refunded', !! session ) }
			</p>
		</ConfirmActionModal>
	);
}
