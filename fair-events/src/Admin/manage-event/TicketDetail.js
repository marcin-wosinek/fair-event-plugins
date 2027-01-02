/**
 * One ticket of the List: who signed up, who holds it and every session
 * booked on it, each with its own refund control (#2637).
 *
 * The server owns eligibility, amounts and refund state; this page loads
 * the ticket once, keeps that response as its single model, and renders the
 * whole-ticket and per-session controls from it. After a refund is
 * requested or checked, the model is reloaded rather than patched.
 *
 * A refund only returns money. Cancelling the ticket, or one session, is a
 * separate action and the only one here that releases places (#2929).
 */

/**
 * WordPress dependencies
 */
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	Spinner,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import {
	formatDateOnly,
	formatSiteLocalDatetime,
	formatSiteLocalTime,
} from 'fair-events-shared';
import RevokeModal from './RevokeModal.js';
import SessionRefundModal from './SessionRefundModal.js';
import TicketHolderHistory from './TicketHolderHistory.js';
import TicketRefundModal from './TicketRefundModal.js';
import { formatPaymentAmount } from './PurchasePayments.js';
import {
	isRefundInProgress,
	refundStatusHelp,
	refundStatusLabel,
	sessionRefundHelp,
} from './ticket-refunds.js';

const wrap = { overflowWrap: 'anywhere' };

/**
 * A ticket's status, in words.
 *
 * @param {string}  status            Ticket status from the API.
 * @param {boolean} attendanceRemoved Whether its registration was deleted.
 * @return {string} Label
 */
function ticketStatusLabel( status, attendanceRemoved ) {
	if ( attendanceRemoved && status === 'cancelled' ) {
		return __( 'Registration deleted', 'fair-events' );
	}
	switch ( status ) {
		case 'confirmed':
			return __( 'Confirmed', 'fair-events' );
		case 'refunded':
			return __( 'Refunded', 'fair-events' );
		case 'cancelled':
			return __( 'Cancelled', 'fair-events' );
		default:
			return status;
	}
}

/**
 * The date and time of a session, from its linked schedule item.
 *
 * @param {Object} session Session from the API.
 * @return {string} Label, or '' when the session has no known time
 */
export function sessionWhenLabel( session ) {
	if ( ! session.start ) {
		return '';
	}
	const start = formatSiteLocalDatetime( session.start );
	if ( ! session.end ) {
		return start;
	}
	const sameDay = session.start.slice( 0, 10 ) === session.end.slice( 0, 10 );
	return sprintf(
		/* translators: 1: start date and time, 2: end time or end date and time */
		__( '%1$s – %2$s', 'fair-events' ),
		start,
		sameDay
			? formatSiteLocalTime( session.end )
			: formatSiteLocalDatetime( session.end )
	);
}

/**
 * The date and time of a workshop occurrence booked with the purchase.
 *
 * @param {Object} occurrence Occurrence from the API.
 * @return {string} Label, or '' when the occurrence has no known date
 */
export function occurrenceWhenLabel( occurrence ) {
	if ( ! occurrence.date ) {
		return '';
	}
	if ( ! occurrence.start_time ) {
		return formatDateOnly( occurrence.date );
	}
	const start = formatSiteLocalDatetime(
		`${ occurrence.date } ${ occurrence.start_time }`
	);
	const sameDay =
		! occurrence.end_date || occurrence.end_date === occurrence.date;
	if ( ! occurrence.end_time || ! sameDay ) {
		return start;
	}
	return sprintf(
		/* translators: 1: start date and time, 2: end time */
		__( '%1$s – %2$s', 'fair-events' ),
		start,
		formatSiteLocalTime( `${ occurrence.date } ${ occurrence.end_time }` )
	);
}

/**
 * Whether a person on the ticket can be named.
 *
 * @param {Object} person Purchaser or holder from the API.
 * @return {string} Name to show
 */
function personName( person ) {
	return person?.available && person.name
		? person.name
		: __( 'Unavailable', 'fair-events' );
}

/**
 * @param {Object}   props
 * @param {number}   props.eventDateId Event date the List belongs to.
 * @param {number}   props.ticketId    Ticket to show.
 * @param {Function} props.onBack      Return to the List.
 * @return {Element} The ticket detail
 */
export default function TicketDetail( { eventDateId, ticketId, onBack } ) {
	// One model: the last response, or why there is none.
	const [ state, setState ] = useState( {
		phase: 'loading',
		ticket: null,
		error: null,
	} );
	const [ refundingSession, setRefundingSession ] = useState( null );
	const [ refundingTicket, setRefundingTicket ] = useState( false );
	// What is being cancelled: { type: 'ticket' } or { type: 'session', session }.
	const [ revoking, setRevoking ] = useState( null );
	const [ checking, setChecking ] = useState( [] );
	const [ notice, setNotice ] = useState( null );
	const headingRef = useRef( null );

	const load = useCallback( () => {
		return apiFetch( {
			path: `/fair-events/v1/get-tickets/${ eventDateId }/tickets/${ ticketId }`,
		} )
			.then( ( ticket ) =>
				setState( { phase: 'ready', ticket, error: null } )
			)
			.catch( ( error ) =>
				setState( ( current ) => ( {
					...current,
					phase: current.ticket ? 'ready' : 'failed',
					error:
						error?.message ||
						__( 'The ticket could not be loaded.', 'fair-events' ),
				} ) )
			);
	}, [ eventDateId, ticketId ] );

	useEffect( () => {
		setState( { phase: 'loading', ticket: null, error: null } );
		load();
	}, [ load ] );

	useEffect( () => {
		if ( state.phase === 'ready' ) {
			headingRef.current?.focus();
		}
		// Focus the heading once per ticket, not on every refresh.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ state.phase === 'ready' ] );

	const { phase, ticket, error } = state;

	const showOutcome = ( refund, what ) => {
		const help = what.session
			? sessionRefundHelp( refund )
			: refundStatusHelp( refund, ticket?.status !== 'confirmed' );
		let status = 'warning';
		if ( refund.status === 'refunded' ) {
			status = 'success';
		} else if ( isRefundInProgress( refund ) ) {
			status = 'info';
		}
		setNotice( {
			status,
			message: sprintf(
				/* translators: 1: what was refunded, 2: refund state, 3: what it means */
				__( '%1$s: %2$s. %3$s', 'fair-events' ),
				what.label,
				refundStatusLabel( refund ),
				help
			),
		} );
	};

	const checkRefund = ( refund, what ) => {
		if ( checking.includes( refund.id ) ) {
			return;
		}
		setChecking( ( ids ) => [ ...ids, refund.id ] );
		apiFetch( {
			path: `/fair-events/v1/ticket-refunds/${ refund.id }/refresh`,
			method: 'POST',
		} )
			.then( ( updated ) => {
				showOutcome( updated, what );
				return load();
			} )
			.catch( ( err ) =>
				setNotice( {
					status: 'error',
					message:
						err?.message ||
						__(
							'The refund status could not be checked. Try again.',
							'fair-events'
						),
				} )
			)
			.finally( () =>
				setChecking( ( ids ) =>
					ids.filter( ( id ) => id !== refund.id )
				)
			);
	};

	if ( phase === 'loading' ) {
		return (
			<p>
				<Spinner />
				{ __( 'Loading ticket…', 'fair-events' ) }
			</p>
		);
	}

	if ( phase === 'failed' ) {
		return (
			<div>
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
				<p>
					<Button variant="secondary" onClick={ onBack }>
						{ __( '← Back to List', 'fair-events' ) }
					</Button>
				</p>
			</div>
		);
	}

	const isActive = ticket.status === 'confirmed';
	const refundPending =
		isRefundInProgress( ticket.refund?.refund ) ||
		ticket.sessions.some( ( session ) =>
			isRefundInProgress( session.refund )
		);
	const holderName = personName( ticket.holder );
	const purchaser = ticket.purchaser;
	const wholeRefund = ticket.refund;
	const occurrences = ticket.occurrences || [];
	const wholeLabel = sprintf(
		/* translators: %s: ticket reference, e.g. AE2671B5 */
		__( 'Ticket %s', 'fair-events' ),
		ticket.reference
	);
	const remaining =
		wholeRefund?.eligible && wholeRefund.amount
			? formatPaymentAmount(
					Number( wholeRefund.amount ),
					wholeRefund.currency
				)
			: null;
	const refundedBefore =
		Number( wholeRefund?.refunded_amount ) > 0
			? formatPaymentAmount(
					Number( wholeRefund.refunded_amount ),
					wholeRefund.currency || wholeRefund.transaction?.currency
				)
			: null;

	return (
		<div
			className="fair-events-ticket-detail"
			style={ { marginTop: '16px' } }
		>
			<p style={ { margin: '0 0 12px' } }>
				<Button variant="link" onClick={ onBack }>
					{ __( '← Back to List', 'fair-events' ) }
				</Button>
			</p>

			<h2 ref={ headingRef } tabIndex={ -1 } style={ wrap }>
				{ wholeLabel }
			</h2>

			{ error && (
				<Notice status="warning" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			{ notice && (
				<Notice
					status={ notice.status }
					onRemove={ () => setNotice( null ) }
				>
					{ notice.message }
				</Notice>
			) }

			{ ticket.attendance_removed && (
				<div style={ { marginBottom: '16px' } }>
					<Notice status="info" isDismissible={ false }>
						{ __(
							'The registration of this ticket was deleted, so it admits nobody and holds no place. The purchase is kept as history. Deleting it refunded nothing.',
							'fair-events'
						) }
					</Notice>
				</div>
			) }

			<Card style={ { marginBottom: '16px' } }>
				<CardHeader>
					<strong>{ __( 'Who signed up', 'fair-events' ) }</strong>
				</CardHeader>
				<CardBody>
					<dl
						style={ {
							display: 'grid',
							gridTemplateColumns: 'minmax(8em, max-content) 1fr',
							gap: '4px 16px',
							margin: 0,
						} }
					>
						<dt>{ __( 'Signed up by', 'fair-events' ) }</dt>
						<dd style={ { margin: 0, ...wrap } }>
							{ purchaser.name }
							{ purchaser.email && <> ({ purchaser.email })</> }
						</dd>
						{ ! ticket.holder_is_purchaser && (
							<>
								<dt>
									{ __( 'Ticket holder', 'fair-events' ) }
								</dt>
								<dd style={ { margin: 0, ...wrap } }>
									{ holderName }
									{ ticket.holder?.available &&
										ticket.holder.email && (
											<> ({ ticket.holder.email })</>
										) }
								</dd>
							</>
						) }
						{ ticket.ticket_type_name && (
							<>
								<dt>{ __( 'Ticket type', 'fair-events' ) }</dt>
								<dd style={ { margin: 0, ...wrap } }>
									{ ticket.ticket_type_name }
								</dd>
							</>
						) }
						<dt>{ __( 'Ticket status', 'fair-events' ) }</dt>
						<dd style={ { margin: 0 } }>
							{ ticketStatusLabel(
								ticket.status,
								ticket.attendance_removed
							) }
							{ ticket.attended_at &&
								` — ${ __( 'checked in', 'fair-events' ) }` }
						</dd>
					</dl>
				</CardBody>
			</Card>

			{ /* Fair Audience finds a ticket by its own date, which for a
			     series pass can differ from the date of this List. */ }
			<TicketHolderHistory
				eventDateId={ ticket.event_date_id }
				ticketId={ ticket.id }
			/>

			<Card style={ { marginBottom: '16px' } }>
				<CardHeader>
					<strong>{ __( 'Sessions', 'fair-events' ) }</strong>
				</CardHeader>
				<CardBody>
					{ occurrences.length > 0 && (
						<ul
							className="fair-events-ticket-detail__occurrences"
							style={ {
								listStyle: 'none',
								margin: 0,
								padding: 0,
								width: '100%',
							} }
						>
							{ occurrences.map( ( occurrence ) => (
								<li
									key={ occurrence.event_date_id }
									data-event-date-id={
										occurrence.event_date_id
									}
									style={ {
										padding: '12px 0',
										borderTop: '1px solid #ddd',
										...wrap,
									} }
								>
									<strong>{ occurrence.name }</strong>
									<div style={ { color: '#757575' } }>
										{ occurrenceWhenLabel( occurrence ) ||
											__(
												'Date and time not set',
												'fair-events'
											) }
									</div>
								</li>
							) ) }
						</ul>
					) }
					{ ticket.sessions.length === 0 ? (
						occurrences.length === 0 && (
							<p style={ { margin: 0 } }>
								{ __(
									'No sessions are booked on this ticket.',
									'fair-events'
								) }
							</p>
						)
					) : (
						<ul
							className="fair-events-ticket-detail__sessions"
							style={ {
								listStyle: 'none',
								margin: 0,
								padding: 0,
								width: '100%',
							} }
						>
							{ ticket.sessions.map( ( session ) => {
								const preview = session.refundable;
								const when = sessionWhenLabel( session );
								const label = sprintf(
									/* translators: 1: session name, 2: ticket reference */
									__(
										'session %1$s on ticket %2$s',
										'fair-events'
									),
									session.name,
									ticket.reference
								);
								return (
									<li
										key={ session.id }
										data-session-id={ session.id }
										style={ {
											display: 'flex',
											flexWrap: 'wrap',
											gap: '8px 16px',
											justifyContent: 'space-between',
											padding: '12px 0',
											borderTop: '1px solid #ddd',
										} }
									>
										<div
											style={ {
												flex: '1 1 14em',
												minWidth: 0,
												...wrap,
											} }
										>
											<strong>{ session.name }</strong>
											<div style={ { color: '#757575' } }>
												{ when ||
													__(
														'Date and time not set',
														'fair-events'
													) }
											</div>
											{ session.status ===
												'cancelled' && (
												<div>
													<strong>
														{ __(
															'Cancelled',
															'fair-events'
														) }
													</strong>
												</div>
											) }
											{ session.refund && (
												<div
													style={ {
														fontSize: '12px',
													} }
												>
													<strong>
														{ refundStatusLabel(
															session.refund
														) }
													</strong>
													<div
														style={ {
															color: '#757575',
														} }
													>
														{ sessionRefundHelp(
															session.refund,
															session.status !==
																'confirmed'
														) }
													</div>
												</div>
											) }
										</div>
										<div
											style={ {
												flex: '0 1 18em',
												minWidth: 0,
												...wrap,
											} }
										>
											{ session.status === 'confirmed' &&
												preview?.eligible && (
													<Button
														variant="secondary"
														isDestructive
														aria-haspopup="dialog"
														label={ sprintf(
															/* translators: %s: session and ticket, e.g. "session Workshop on ticket AE2671B5" */
															__(
																'Refund %s',
																'fair-events'
															),
															label
														) }
														showTooltip={ false }
														onClick={ () =>
															setRefundingSession(
																session
															)
														}
													>
														{ sprintf(
															/* translators: %s: amount, e.g. €30.00 */
															__(
																'Refund session (%s)',
																'fair-events'
															),
															formatPaymentAmount(
																Number(
																	preview.amount
																),
																preview.currency
															)
														) }
													</Button>
												) }
											{ session.status === 'confirmed' &&
												! preview?.eligible &&
												! isRefundInProgress(
													session.refund
												) && (
													<span
														className="fair-events-ticket-detail__reason"
														style={ {
															color: '#757575',
														} }
													>
														{ preview?.message ||
															__(
																'This session can’t be refunded here.',
																'fair-events'
															) }
													</span>
												) }
											{ isActive &&
												session.status ===
													'confirmed' &&
												! isRefundInProgress(
													session.refund
												) &&
												! isRefundInProgress(
													wholeRefund?.refund
												) && (
													<div
														style={ {
															marginTop: '8px',
														} }
													>
														<Button
															variant="link"
															isDestructive
															aria-haspopup="dialog"
															label={ sprintf(
																/* translators: %s: session and ticket, e.g. "session Workshop on ticket AE2671B5" */
																__(
																	'Cancel %s',
																	'fair-events'
																),
																label
															) }
															showTooltip={
																false
															}
															onClick={ () =>
																setRevoking( {
																	type: 'session',
																	session,
																} )
															}
														>
															{ __(
																'Cancel session',
																'fair-events'
															) }
														</Button>
													</div>
												) }
											{ isRefundInProgress(
												session.refund
											) && (
												<Button
													variant="link"
													isBusy={ checking.includes(
														session.refund.id
													) }
													onClick={ () =>
														checkRefund(
															session.refund,
															{
																session: true,
																label: sprintf(
																	/* translators: 1: session name, 2: ticket reference */
																	__(
																		'Session %1$s on ticket %2$s',
																		'fair-events'
																	),
																	session.name,
																	ticket.reference
																),
															}
														)
													}
												>
													{ __(
														'Check refund status',
														'fair-events'
													) }
												</Button>
											) }
										</div>
									</li>
								);
							} ) }
						</ul>
					) }
				</CardBody>
			</Card>

			<Card>
				<CardHeader>
					<strong>{ __( 'Refund ticket', 'fair-events' ) }</strong>
				</CardHeader>
				<CardBody>
					{ ticket.status === 'refunded' ||
					wholeRefund?.refund?.status === 'refunded' ? (
						<p style={ { margin: 0 } }>
							{ isActive
								? __(
										'This ticket was refunded. It still admits its holder and keeps its places until you cancel it.',
										'fair-events'
									)
								: __(
										'This ticket was refunded.',
										'fair-events'
									) }
						</p>
					) : (
						<>
							{ refundedBefore && (
								<p style={ { margin: '0 0 8px' } }>
									{ sprintf(
										/* translators: %s: amount refunded already, e.g. €30.00 */
										__(
											'%s already refunded for sessions of this ticket.',
											'fair-events'
										),
										refundedBefore
									) }
								</p>
							) }
							{ wholeRefund?.eligible && (
								<Button
									variant="secondary"
									isDestructive
									aria-haspopup="dialog"
									onClick={ () => setRefundingTicket( true ) }
								>
									{ remaining
										? sprintf(
												/* translators: %s: amount still to refund, e.g. €70.00 */
												__(
													'Refund ticket (%s)',
													'fair-events'
												),
												remaining
											)
										: __( 'Refund ticket', 'fair-events' ) }
								</Button>
							) }
							{ ! wholeRefund?.eligible && (
								<p
									className="fair-events-ticket-detail__reason"
									style={ { margin: 0, color: '#757575' } }
								>
									{ wholeRefund?.message ||
										__(
											'This ticket can’t be refunded here.',
											'fair-events'
										) }
								</p>
							) }
							{ isRefundInProgress( wholeRefund?.refund ) && (
								<p style={ { margin: '8px 0 0' } }>
									<Button
										variant="link"
										isBusy={ checking.includes(
											wholeRefund.refund.id
										) }
										onClick={ () =>
											checkRefund( wholeRefund.refund, {
												session: false,
												label: wholeLabel,
											} )
										}
									>
										{ __(
											'Check refund status',
											'fair-events'
										) }
									</Button>
								</p>
							) }
						</>
					) }
				</CardBody>
			</Card>

			{ isActive && (
				<Card style={ { marginTop: '16px' } }>
					<CardHeader>
						<strong>
							{ __( 'Cancel ticket', 'fair-events' ) }
						</strong>
					</CardHeader>
					<CardBody>
						<p style={ { margin: '0 0 8px' } }>
							{ refundPending
								? __(
										'A refund is in progress. The ticket can be cancelled once its outcome is known.',
										'fair-events'
									)
								: __(
										'Cancelling ends admission with this ticket and releases its places. It refunds nothing.',
										'fair-events'
									) }
						</p>
						{ ! refundPending && (
							<Button
								variant="secondary"
								isDestructive
								aria-haspopup="dialog"
								onClick={ () =>
									setRevoking( { type: 'ticket' } )
								}
							>
								{ __( 'Cancel ticket', 'fair-events' ) }
							</Button>
						) }
					</CardBody>
				</Card>
			) }

			{ revoking && (
				<RevokeModal
					ticket={ ticket }
					session={ revoking.session || null }
					holderName={ holderName }
					onClose={ () => setRevoking( null ) }
					onRevoked={ () => {
						setNotice( {
							status: 'success',
							message: revoking.session
								? sprintf(
										/* translators: 1: session name, 2: ticket reference */
										__(
											'Session %1$s on ticket %2$s was cancelled and its place released. Cancelling it returned no money.',
											'fair-events'
										),
										revoking.session.name,
										ticket.reference
									)
								: sprintf(
										/* translators: %s: ticket, e.g. "Ticket AE2671B5" */
										__(
											'%s was cancelled. It no longer admits anyone and its places were released. Cancelling it returned no money.',
											'fair-events'
										),
										wholeLabel
									),
						} );
						setRevoking( null );
						headingRef.current?.focus();
						load();
					} }
				/>
			) }

			{ refundingSession && (
				<SessionRefundModal
					session={ refundingSession }
					ticketLabel={ ticket.reference }
					holderName={ holderName }
					whenLabel={ sessionWhenLabel( refundingSession ) }
					onClose={ () => setRefundingSession( null ) }
					onRefunded={ ( refund ) => {
						const what = {
							session: true,
							label: sprintf(
								/* translators: 1: session name, 2: ticket reference */
								__(
									'Session %1$s on ticket %2$s',
									'fair-events'
								),
								refundingSession.name,
								ticket.reference
							),
						};
						setRefundingSession( null );
						showOutcome( refund, what );
						load();
					} }
				/>
			) }

			{ refundingTicket && (
				<TicketRefundModal
					ticket={ {
						id: ticket.id,
						attendance_removed: ticket.attendance_removed,
					} }
					ticketLabel={ wholeLabel }
					holderName={ holderName }
					onClose={ () => setRefundingTicket( false ) }
					onRefunded={ ( refund ) => {
						setRefundingTicket( false );
						showOutcome( refund, {
							session: false,
							label: wholeLabel,
						} );
						load();
					} }
				/>
			) }
		</div>
	);
}
