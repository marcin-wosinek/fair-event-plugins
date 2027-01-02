/**
 * Who a ticket was passed from and to, by whom and when (#2956).
 *
 * Fair Audience resolves the people, so the history is read from its
 * organizer-only ticket endpoint, apart from the ticket itself: the rest of
 * the ticket stays usable when the history can't be shown.
 */

/**
 * WordPress dependencies
 */
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';
import apiFetch from '@wordpress/api-fetch';
import {
	Card,
	CardBody,
	CardHeader,
	Notice,
	Spinner,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import { ticketPersonLabel } from 'fair-events-shared';

const unavailable = () => __( 'Unavailable', 'fair-events' );

/**
 * One recorded holder change.
 *
 * @param {Object} props
 * @param {Object} props.transfer Transfer from the API.
 * @return {Element} List item
 */
function HolderChange( { transfer } ) {
	const { from, to, by, transferred_at: changedAt } = transfer;
	return (
		<li style={ { marginBottom: '12px', overflowWrap: 'anywhere' } }>
			<strong>
				{ changedAt
					? dateI18n( getSettings().formats.datetime, changedAt )
					: unavailable() }
			</strong>
			<div>
				{ sprintf(
					/* translators: %s: name and email of the person who held the ticket before */
					__( 'Previous holder: %s', 'fair-events' ),
					from ? ticketPersonLabel( from ) : unavailable()
				) }
			</div>
			<div>
				{ sprintf(
					/* translators: %s: name and email of the person the ticket was given to */
					__( 'New holder: %s', 'fair-events' ),
					to ? ticketPersonLabel( to ) : unavailable()
				) }
			</div>
			<div>
				{ sprintf(
					/* translators: %s: name of the organizer who changed the ticket holder */
					__( 'Changed by: %s', 'fair-events' ),
					by || unavailable()
				) }
			</div>
		</li>
	);
}

/**
 * @param {Object} props
 * @param {number} props.eventDateId Event date the ticket is on.
 * @param {number} props.ticketId    Ticket whose changes to show.
 * @return {Element} The ticket's holder changes, oldest first
 */
export default function TicketHolderHistory( { eventDateId, ticketId } ) {
	const audienceActive = !! window.fairEventsManageEventData?.audienceUrl;
	const [ state, setState ] = useState( { phase: 'loading', transfers: [] } );

	useEffect( () => {
		if ( ! audienceActive ) {
			return undefined;
		}
		// Ignores the answer for a ticket that is no longer shown.
		let current = true;
		setState( { phase: 'loading', transfers: [] } );
		apiFetch( {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketId }`,
		} )
			.then( ( response ) => {
				const transfers = response?.ticket?.transfers;
				return Array.isArray( transfers )
					? { phase: 'ready', transfers }
					: { phase: 'failed', transfers: [] };
			} )
			.catch( () => ( { phase: 'failed', transfers: [] } ) )
			.then( ( next ) => current && setState( next ) );
		return () => {
			current = false;
		};
	}, [ audienceActive, eventDateId, ticketId ] );

	const renderHistory = () => {
		if ( ! audienceActive ) {
			return (
				<p style={ { margin: 0 } }>
					{ __(
						'Holder history is unavailable because Fair Audience is not active.',
						'fair-events'
					) }
				</p>
			);
		}
		if ( state.phase === 'loading' ) {
			return (
				<p style={ { margin: 0 } }>
					<Spinner />
					{ __( 'Loading holder history…', 'fair-events' ) }
				</p>
			);
		}
		if ( state.phase === 'failed' ) {
			return (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'The holder history could not be loaded. Reload the page to try again.',
						'fair-events'
					) }
				</Notice>
			);
		}
		if ( state.transfers.length === 0 ) {
			return (
				<p style={ { margin: 0 } }>
					{ __( 'No holder changes recorded.', 'fair-events' ) }
				</p>
			);
		}
		return (
			<ol
				className="fair-events-ticket-detail__holder-history"
				style={ { margin: 0, paddingLeft: '20px' } }
			>
				{ state.transfers.map( ( transfer ) => (
					<HolderChange key={ transfer.id } transfer={ transfer } />
				) ) }
			</ol>
		);
	};

	return (
		<Card style={ { marginBottom: '16px' } }>
			<CardHeader>
				<strong>{ __( 'Holder history', 'fair-events' ) }</strong>
			</CardHeader>
			<CardBody>{ renderHistory() }</CardBody>
		</Card>
	);
}
