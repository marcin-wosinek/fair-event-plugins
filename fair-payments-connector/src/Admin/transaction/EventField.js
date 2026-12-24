/**
 * WordPress dependencies
 */
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { Button, __experimentalHStack as HStack } from '@wordpress/components';

/**
 * Internal dependencies
 */
import { decodeEntityText, formatTimingStart } from 'fair-events-shared';
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';
import { eventIdentity } from 'fair-events-shared/src/participant-selection/eventIdentity.js';
import DetailRow from './DetailRow.js';

// A recurring master never appears as a selectable result on its own; only
// its individually generated occurrences (children) are valid links. An
// occurrence without its own title goes by the series title.
const flattenOccurrences = ( items ) =>
	items.flatMap( ( item ) =>
		'master' === item.occurrence_type
			? ( item.children || [] ).map( ( child ) => ( {
					...child,
					title: child.title || item.title,
				} ) )
			: [ item ]
	);

const searchEvents = async ( term, { signal } ) => {
	const events = await apiFetch( {
		path: `/fair-events/v1/event-dates/all?search=${ encodeURIComponent(
			term
		) }&per_page=10`,
		signal,
	} );
	return flattenOccurrences( Array.isArray( events ) ? events : [] );
};

const identifyEvent = ( event ) =>
	eventIdentity( event, __( '(untitled event)', 'fair-payments-connector' ) );

/**
 * The event date a transaction is linked to. While editing, choosing or
 * removing an event saves at once; the editor closes when it succeeds.
 *
 * @param {Object}      props             Component props.
 * @param {Object|null} props.event       Linked event; null when it can't be resolved, as while Fair Events
 *                                        is inactive.
 * @param {number|null} props.eventDateId Linked event date ID.
 * @param {Function}    props.onSave      `( fieldName, value ) => Promise`; reports its own failures.
 * @return {Element} Event row.
 */
const EventField = ( { event, eventDateId, onSave } ) => {
	const [ editing, setEditing ] = useState( false );
	const [ saving, setSaving ] = useState( false );

	const save = ( id ) => {
		setSaving( true );
		onSave( 'event_date_id', id ).then(
			() => {
				setSaving( false );
				setEditing( false );
			},
			// The failure is already shown by onSave's own error Notice.
			() => setSaving( false )
		);
	};

	if ( editing ) {
		return (
			<DetailRow label={ __( 'Event', 'fair-payments-connector' ) }>
				<HStack spacing={ 2 } alignment="top" justify="flex-start" wrap>
					<div style={ { flex: '0 1 350px', minWidth: 0 } }>
						<SingleParticipantSelector
							label={ __( 'Event', 'fair-payments-connector' ) }
							hideLabelFromVision
							value={
								eventDateId
									? event || {
											id: eventDateId,
											title: `#${ eventDateId }`,
										}
									: null
							}
							onChange={ ( selected ) => save( selected.id ) }
							// The Remove button clears the link.
							allowClear={ false }
							searchFn={ searchEvents }
							minSearchLength={ 2 }
							getIdentity={ identifyEvent }
							disabled={ saving }
							labels={ {
								placeholder: __(
									'Search by event title…',
									'fair-payments-connector'
								),
								minSearchLength: __(
									'Type at least 2 characters to search.',
									'fair-payments-connector'
								),
								searchError: __(
									'Search failed. Please try again.',
									'fair-payments-connector'
								),
								selected: __(
									'Event selected.',
									'fair-payments-connector'
								),
							} }
						/>
					</div>
					{ eventDateId > 0 && (
						<Button
							variant="tertiary"
							size="small"
							isDestructive
							onClick={ () => save( 0 ) }
							disabled={ saving }
						>
							{ __( 'Remove', 'fair-payments-connector' ) }
						</Button>
					) }
					<Button
						variant="tertiary"
						size="small"
						onClick={ () => setEditing( false ) }
						disabled={ saving }
					>
						{ __( 'Cancel', 'fair-payments-connector' ) }
					</Button>
				</HStack>
			</DetailRow>
		);
	}

	let linked = eventDateId ? `#${ eventDateId }` : '-';
	if ( event ) {
		linked = (
			<a href={ event.manage_url }>
				{ decodeEntityText( event.title ) }
				{ event.start_date && ` — ${ formatTimingStart( event ) }` }
			</a>
		);
	}

	return (
		<DetailRow label={ __( 'Event', 'fair-payments-connector' ) }>
			<HStack spacing={ 2 } alignment="center">
				<span>{ linked }</span>
				<Button
					variant="tertiary"
					size="small"
					onClick={ () => setEditing( true ) }
					style={ { minWidth: 'auto' } }
				>
					{ eventDateId
						? __( 'Edit', 'fair-payments-connector' )
						: __( 'Add', 'fair-payments-connector' ) }
				</Button>
			</HStack>
		</DetailRow>
	);
};

export default EventField;
