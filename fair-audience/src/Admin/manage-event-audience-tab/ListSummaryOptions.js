/**
 * Audience lists in the List tab's Summary popup.
 *
 * Offers the Audience tab's four copy lists from Fair Events' Summary popup,
 * for the date's default, unfiltered roster. Loads the participants and
 * activities of the date when the popup opens, through the same routes the
 * Audience tab reads, and keeps the same availability rules.
 *
 * @package FairAudience
 */

import { useEffect, useState } from '@wordpress/element';
import { Button, Notice, Spinner } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	copyListAvailability,
	copyLists,
	sortParticipants,
} from './copyLists.js';

const LOADING = { status: 'loading', participants: [], ticketOptions: [] };

/**
 * @param {Object}   props
 * @param {number}   props.eventDateId Date the List is showing.
 * @param {Function} props.copy        Copies text from the current click and
 *                                     reports the outcome in the popup.
 * @return {JSX.Element} Copy list buttons
 */
export default function ListSummaryOptions( { eventDateId, copy } ) {
	const [ data, setData ] = useState( LOADING );
	const [ attempt, setAttempt ] = useState( 0 );

	useEffect( () => {
		// Responses only count for the open popup and the date it shows.
		let active = true;
		setData( LOADING );
		Promise.all( [
			apiFetch( {
				path: `/fair-audience/v1/event-dates/${ eventDateId }/participants`,
			} ),
			apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			} ),
		] ).then(
			( [ participants, tickets ] ) => {
				if ( ! active ) {
					return;
				}
				setData( {
					status: 'ready',
					participants: sortParticipants(
						Array.isArray( participants ) ? participants : []
					),
					ticketOptions: Array.isArray( tickets?.options )
						? tickets.options
						: [],
				} );
			},
			() => {
				if ( active ) {
					setData( { ...LOADING, status: 'error' } );
				}
			}
		);
		return () => {
			active = false;
		};
	}, [ eventDateId, attempt ] );

	const ready = data.status === 'ready';
	const availability = copyListAvailability(
		data.participants,
		data.ticketOptions
	);

	return (
		<div
			role="group"
			aria-label={ __( 'Participant lists', 'fair-audience' ) }
			style={ {
				display: 'flex',
				flexWrap: 'wrap',
				alignItems: 'center',
				gap: '8px',
				width: '100%',
			} }
		>
			<span style={ { flexBasis: '100%', fontWeight: 600 } }>
				{ __( 'Participant lists', 'fair-audience' ) }
			</span>
			{ data.status === 'error' && (
				<div style={ { flexBasis: '100%' } }>
					<Notice
						status="error"
						isDismissible={ false }
						actions={ [
							{
								label: __( 'Try again', 'fair-audience' ),
								onClick: () => setAttempt( ( n ) => n + 1 ),
							},
						] }
					>
						{ __(
							'The participant lists could not be loaded.',
							'fair-audience'
						) }
					</Notice>
				</div>
			) }
			{ copyLists().map( ( list ) => (
				<Button
					key={ list.key }
					variant="secondary"
					onClick={ () =>
						copy(
							list.build( data.participants, data.ticketOptions ),
							list.success
						)
					}
					disabled={ ! ready || ! availability[ list.key ] }
					accessibleWhenDisabled
				>
					{ list.label }
				</Button>
			) ) }
			{ data.status === 'loading' && <Spinner /> }
		</div>
	);
}
