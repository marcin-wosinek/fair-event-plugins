/**
 * Move, cancel and delete one ticket, from the Audience tab.
 *
 * Each popup names the ticket, its purchaser and its assignee, and says what
 * the action does to the payment before anything is changed. Only the named
 * ticket is affected: the purchase, its payment and its other tickets stay.
 *
 * @package FairAudience
 */

import { useState } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	SelectControl,
	TextareaControl,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { ticketLabel } from './ticketLabels.js';
import { personLabel } from './AssignTicketModal.js';
import useRequestId from 'fair-events-shared/src/useRequestId.js';

/**
 * Who a ticket was bought by and who holds it.
 *
 * @param {Object} props
 * @param {Object} props.ticket Ticket from the participants endpoint.
 * @return {Element} Definition list.
 */
function TicketPeople( { ticket } ) {
	return (
		<dl className="fair-audience-assign-ticket__people">
			<dt>{ __( 'Purchased by', 'fair-audience' ) }</dt>
			<dd>{ personLabel( ticket.purchaser ) }</dd>
			<dt>{ __( 'Ticket holder', 'fair-audience' ) }</dt>
			<dd>{ personLabel( ticket.assignee ) }</dd>
		</dl>
	);
}

/**
 * Shared state of a popup that sends one request and reports its error.
 *
 * @param {Function} request Returns the request's promise.
 * @param {Function} onDone  Called with the response.
 * @return {Object} isSaving, error, submit.
 */
function useTicketRequest( request, onDone ) {
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );

	const submit = async () => {
		setIsSaving( true );
		setError( null );
		try {
			onDone( await request() );
		} catch ( err ) {
			setError( err );
			setIsSaving( false );
		}
	};

	return { isSaving, error, submit };
}

/**
 * Move one ticket to another date of the recurring event.
 *
 * @param {Object}   props
 * @param {number}   props.eventDateId Event date the ticket is on.
 * @param {Object}   props.ticket      Ticket from the participants endpoint.
 * @param {number}   props.position    Number of the ticket within its purchase.
 * @param {Array}    props.occurrences The other dates: `{ id, label }`.
 * @param {Function} props.onClose     Close without moving.
 * @param {Function} props.onMoved     Called with the moved ticket and its new date's label.
 * @return {Element} Popup.
 */
export function MoveTicketModal( {
	eventDateId,
	ticket,
	position,
	occurrences,
	onClose,
	onMoved,
} ) {
	const [ targetId, setTargetId ] = useState(
		occurrences.length > 0 ? String( occurrences[ 0 ].id ) : ''
	);
	const [ reason, setReason ] = useState( '' );
	// Set once the server refused the move for going over a limit: the
	// move then needs a reason.
	const [ overCapacity, setOverCapacity ] = useState( null );

	// Another date or reason is a new move.
	const requestId = useRequestId();

	const { isSaving, error, submit } = useTicketRequest(
		() => {
			const data = {
				target_event_date_id: Number( targetId ),
				...( overCapacity ? { override_reason: reason.trim() } : {} ),
			};

			return apiFetch( {
				path: `/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticket.id }/move`,
				method: 'POST',
				data: { ...data, request_id: requestId.idFor( data ) },
			} ).catch( ( err ) => {
				if ( err.code === 'capacity_exceeded' ) {
					setOverCapacity(
						err.data?.projections || [ err.data?.projection ]
					);
				}
				throw err;
			} );
		},
		( moved ) =>
			onMoved(
				moved,
				occurrences.find( ( o ) => String( o.id ) === targetId )
					?.label || ''
			)
	);

	// Without a definite refusal the move may or may not have been saved.
	const isUncertain = !! error && ! ( error.data?.status < 500 );
	const needsReason = !! overCapacity && reason.trim() === '';
	const unavailable = ticket.move_unavailable || null;
	let disabledReason = null;
	if ( ! targetId ) {
		disabledReason = __( 'Choose a date to move to.', 'fair-audience' );
	} else if ( needsReason ) {
		disabledReason = __(
			'Enter a reason to move over capacity.',
			'fair-audience'
		);
	}

	let moveLabel = __( 'Move ticket', 'fair-audience' );
	if ( isSaving ) {
		moveLabel = __( 'Moving…', 'fair-audience' );
	} else if ( overCapacity ) {
		moveLabel = __( 'Move over capacity', 'fair-audience' );
	}

	return (
		<Modal
			title={ sprintf(
				/* translators: %s: ticket label, e.g. "Ticket 1 — Regular (AB12CD34)" */
				__( 'Move ticket — %s', 'fair-audience' ),
				ticketLabel( ticket, position )
			) }
			onRequestClose={ () => ! isSaving && onClose() }
			style={ { maxWidth: '560px', width: '100%' } }
		>
			<VStack spacing={ 4 }>
				<TicketPeople ticket={ ticket } />

				{ unavailable && (
					<Notice status="warning" isDismissible={ false }>
						{ unavailable }
					</Notice>
				) }

				<p className="fair-audience-assign-ticket__note">
					{ __(
						'Only this ticket moves. It keeps its type, activities, answers, check-in, purchaser and assignee. The purchase, its payment and its other tickets stay on their dates: nothing is charged or refunded.',
						'fair-audience'
					) }
				</p>

				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error.message ||
							__(
								'Failed to move the ticket.',
								'fair-audience'
							) }
						{ isUncertain && (
							<p>
								{ __(
									'You can safely try again: a move that was already saved is not repeated.',
									'fair-audience'
								) }
							</p>
						) }
					</Notice>
				) }

				<SelectControl
					label={ __( 'Move to date', 'fair-audience' ) }
					value={ targetId }
					disabled={ isSaving || !! unavailable }
					options={ occurrences.map( ( o ) => ( {
						label: o.label,
						value: String( o.id ),
					} ) ) }
					onChange={ ( value ) => {
						setTargetId( value );
						setOverCapacity( null );
					} }
					__nextHasNoMarginBottom
					__next40pxDefaultSize
				/>

				{ overCapacity && (
					<TextareaControl
						label={ __(
							'Reason for going over capacity',
							'fair-audience'
						) }
						help={ __(
							'Saved with the move in the capacity override record.',
							'fair-audience'
						) }
						value={ reason }
						onChange={ setReason }
						disabled={ isSaving }
						rows={ 2 }
						__nextHasNoMarginBottom
					/>
				) }

				<HStack spacing={ 3 } justify="flex-end" wrap>
					{ disabledReason && (
						<span className="fair-audience-assign-ticket__note">
							{ disabledReason }
						</span>
					) }
					<Button
						variant="secondary"
						onClick={ onClose }
						disabled={ isSaving }
					>
						{ __( 'Keep on this date', 'fair-audience' ) }
					</Button>
					<Button
						variant="primary"
						onClick={ submit }
						isBusy={ isSaving }
						disabled={
							!! disabledReason || !! unavailable || isSaving
						}
					>
						{ moveLabel }
					</Button>
				</HStack>
			</VStack>
		</Modal>
	);
}

/**
 * Cancel one ticket, after saying what happens to its payment.
 *
 * @param {Object}   props
 * @param {number}   props.eventDateId Event date the ticket is on.
 * @param {Object}   props.ticket      Ticket from the participants endpoint.
 * @param {number}   props.position    Number of the ticket within its purchase.
 * @param {Function} props.onClose     Close without cancelling.
 * @param {Function} props.onCancelled Called with the cancelled ticket.
 * @return {Element} Popup.
 */
export function CancelTicketModal( {
	eventDateId,
	ticket,
	position,
	onClose,
	onCancelled,
} ) {
	const { isSaving, error, submit } = useTicketRequest(
		() =>
			apiFetch( {
				path: `/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticket.id }/cancel`,
				method: 'POST',
			} ),
		onCancelled
	);
	// Only a confirmed ticket can be cancelled; the server checks it again.
	const isConfirmed = ticket.status === 'confirmed';

	return (
		<Modal
			title={ sprintf(
				/* translators: %s: ticket label, e.g. "Ticket 1 — Regular (AB12CD34)" */
				__( 'Cancel ticket — %s', 'fair-audience' ),
				ticketLabel( ticket, position )
			) }
			onRequestClose={ onClose }
			style={ { maxWidth: '560px', width: '100%' } }
		>
			<VStack spacing={ 4 }>
				<TicketPeople ticket={ ticket } />

				<Notice status="warning" isDismissible={ false }>
					{ isConfirmed
						? __(
								'Cancelling does not refund anything. The payment for this purchase stays as it is; if a refund is due, make it separately with your payment provider.',
								'fair-audience'
							)
						: __(
								'This ticket is awaiting payment, so it can’t be cancelled yet. If the payment isn’t completed in time, its places become available again without cancelling. Once it is paid, you can cancel it here.',
								'fair-audience'
							) }
				</Notice>

				{ isConfirmed && (
					<p style={ { margin: 0 } }>
						{ __(
							'Only this ticket is cancelled. It no longer admits its assignee, and its place and activities become available again. The purchase’s other tickets are not changed, and the participant stays in the audience. A cancelled ticket cannot be reactivated.',
							'fair-audience'
						) }
					</p>
				) }

				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error.message ||
							__(
								'Failed to cancel the ticket.',
								'fair-audience'
							) }
					</Notice>
				) }

				<HStack spacing={ 3 } justify="flex-end" wrap>
					<Button
						variant="secondary"
						onClick={ onClose }
						disabled={ isSaving }
					>
						{ __( 'Keep ticket', 'fair-audience' ) }
					</Button>
					<Button
						variant="primary"
						isDestructive
						onClick={ submit }
						isBusy={ isSaving }
						disabled={ isSaving || ! isConfirmed }
					>
						{ isSaving
							? __( 'Cancelling…', 'fair-audience' )
							: __( 'Cancel ticket', 'fair-audience' ) }
					</Button>
				</HStack>
			</VStack>
		</Modal>
	);
}

/**
 * Delete one cancelled ticket from the audience.
 *
 * @param {Object}   props
 * @param {number}   props.eventDateId Event date the ticket is on.
 * @param {Object}   props.ticket      Ticket from the participants endpoint.
 * @param {number}   props.position    Number of the ticket within its purchase.
 * @param {Function} props.onClose     Close without deleting.
 * @param {Function} props.onDeleted   Called once the ticket is deleted.
 * @return {Element} Popup.
 */
export function DeleteTicketModal( {
	eventDateId,
	ticket,
	position,
	onClose,
	onDeleted,
} ) {
	const { isSaving, error, submit } = useTicketRequest(
		() =>
			apiFetch( {
				path: `/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticket.id }`,
				method: 'DELETE',
			} ),
		onDeleted
	);

	return (
		<Modal
			title={ sprintf(
				/* translators: %s: ticket label, e.g. "Ticket 1 — Regular (AB12CD34)" */
				__( 'Delete ticket — %s', 'fair-audience' ),
				ticketLabel( ticket, position )
			) }
			onRequestClose={ onClose }
			style={ { maxWidth: '560px', width: '100%' } }
		>
			<VStack spacing={ 4 }>
				<TicketPeople ticket={ ticket } />

				<Notice status="warning" isDismissible={ false }>
					{ __(
						'Deleting does not refund anything and does not change the payment. The purchase and its amounts are kept in the payment records.',
						'fair-audience'
					) }
				</Notice>

				<p style={ { margin: 0 } }>
					{ __(
						'Only this cancelled ticket is removed from the audience, its search and its exports. The purchase’s other tickets are not changed, and the participant stays in the audience. This cannot be undone.',
						'fair-audience'
					) }
				</p>

				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error.message ||
							__(
								'Failed to delete the ticket.',
								'fair-audience'
							) }
					</Notice>
				) }

				<HStack spacing={ 3 } justify="flex-end" wrap>
					<Button
						variant="secondary"
						onClick={ onClose }
						disabled={ isSaving }
					>
						{ __( 'Keep ticket', 'fair-audience' ) }
					</Button>
					<Button
						variant="primary"
						isDestructive
						onClick={ submit }
						isBusy={ isSaving }
						disabled={ isSaving }
					>
						{ isSaving
							? __( 'Deleting…', 'fair-audience' )
							: __( 'Delete ticket', 'fair-audience' ) }
					</Button>
				</HStack>
			</VStack>
		</Modal>
	);
}
