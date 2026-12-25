/**
 * Deleted registrations whose purchase was kept for its payments
 * (REGISTRATION_DELETION.md): below the List, one row per purchase, each
 * ticket linking to its detail page, where it can still be refunded.
 * Renders nothing while there are none.
 *
 * @package FairEvents
 */

import { useCallback, useEffect, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { formatSiteLocalDatetime } from 'fair-events-shared';
import { formatPaymentAmount } from './PurchasePayments.js';
import { signupFullName } from './signup-name.js';
import { refundStatusLabel } from './ticket-refunds.js';

const cellStyle = {
	padding: '8px',
	borderBottom: '1px solid #eee',
	textAlign: 'left',
	verticalAlign: 'top',
};
// Short values stay on one line; a narrow screen scrolls the table instead.
const shortCellStyle = { ...cellStyle, whiteSpace: 'nowrap' };
const nameCellStyle = {
	...cellStyle,
	minWidth: '10em',
	overflowWrap: 'anywhere',
};

/**
 * What a purchase cost, in the currency of its latest payment.
 *
 * @param {Object} signup Purchase from GET get-tickets.
 * @return {string} Amount
 */
function purchaseAmount( signup ) {
	const payments = signup.payment_history?.payments || [];
	return formatPaymentAmount(
		Number( signup.amount ) || 0,
		payments[ payments.length - 1 ]?.currency
	);
}

/**
 * Deleted registrations of one date that have purchase history.
 *
 * @param {Object}   props
 * @param {number}   props.eventDateId  Event date being managed.
 * @param {number}   props.version      Changes when another purchase was kept.
 * @param {Function} props.onViewTicket Opens a ticket's detail page.
 * @return {Element|null} Section
 */
export default function RemovedRegistrations( {
	eventDateId,
	version = 0,
	onViewTicket,
} ) {
	const [ signups, setSignups ] = useState( [] );
	const [ failed, setFailed ] = useState( false );

	const load = useCallback( () => {
		let current = true;
		setFailed( false );
		apiFetch( {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }&attendance=removed`,
		} )
			.then( ( data ) => {
				if ( current ) {
					setSignups( Array.isArray( data ) ? data : [] );
				}
			} )
			.catch( () => {
				if ( current ) {
					setFailed( true );
				}
			} );
		return () => {
			current = false;
		};
	}, [ eventDateId ] );

	useEffect( () => load(), [ load, version ] );

	if ( failed ) {
		return (
			<Notice
				status="error"
				isDismissible={ false }
				actions={ [
					{ label: __( 'Try again', 'fair-events' ), onClick: load },
				] }
			>
				{ __(
					'Deleted registrations with purchase history could not be loaded.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( signups.length === 0 ) {
		return null;
	}

	return (
		<Card
			className="fair-events-removed-registrations"
			style={ { marginTop: '16px' } }
		>
			<CardHeader>
				<h2 style={ { margin: 0 } }>
					{ __(
						'Deleted registrations with purchase history',
						'fair-events'
					) }
				</h2>
			</CardHeader>
			<CardBody>
				<p style={ { marginTop: 0 } }>
					{ __(
						'These registrations admit nobody and hold no places. Their purchases stay because they have payments. Deleting them refunded nothing: open a ticket to refund it.',
						'fair-events'
					) }
				</p>
				<div style={ { overflowX: 'auto', width: '100%' } }>
					<table
						style={ { width: '100%', borderCollapse: 'collapse' } }
					>
						<thead>
							<tr>
								<th scope="col" style={ shortCellStyle }>
									{ __( 'Name', 'fair-events' ) }
								</th>
								<th scope="col" style={ shortCellStyle }>
									{ __( 'Amount', 'fair-events' ) }
								</th>
								<th scope="col" style={ shortCellStyle }>
									{ __( 'Deleted', 'fair-events' ) }
								</th>
								<th scope="col" style={ shortCellStyle }>
									{ __( 'Tickets', 'fair-events' ) }
								</th>
							</tr>
						</thead>
						<tbody>
							{ signups.map( ( signup ) => (
								<tr
									key={ signup.id }
									data-signup-id={ signup.id }
								>
									<td style={ nameCellStyle }>
										{ signupFullName( signup ) }
										{ signup.email && (
											<div style={ { color: '#757575' } }>
												{ signup.email }
											</div>
										) }
									</td>
									<td style={ shortCellStyle }>
										{ purchaseAmount( signup ) }
									</td>
									<td style={ shortCellStyle }>
										{ formatSiteLocalDatetime(
											signup.attendance_removed_at
										) }
									</td>
									<td style={ shortCellStyle }>
										{ ( signup.tickets || [] ).map(
											( ticket ) => (
												<div key={ ticket.id }>
													{ onViewTicket ? (
														<Button
															variant="link"
															aria-label={ sprintf(
																/* translators: %s: ticket reference, e.g. AE2671B5 */
																__(
																	'View ticket %s',
																	'fair-events'
																),
																ticket.reference
															) }
															onClick={ () =>
																onViewTicket(
																	ticket.id
																)
															}
														>
															{ ticket.reference }
														</Button>
													) : (
														ticket.reference
													) }
													{ ticket.refund &&
														` — ${ refundStatusLabel(
															ticket.refund
														) }` }
												</div>
											)
										) }
									</td>
								</tr>
							) ) }
						</tbody>
					</table>
				</div>
			</CardBody>
		</Card>
	);
}
