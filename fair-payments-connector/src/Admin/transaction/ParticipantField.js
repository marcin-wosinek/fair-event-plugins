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
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';
import DetailRow from './DetailRow.js';

const searchParticipants = ( term, { signal } ) =>
	apiFetch( {
		path: `/fair-audience/v1/participants?search=${ encodeURIComponent(
			term
		) }&per_page=10`,
		signal,
	} );

/**
 * The participant a transaction is linked to. While editing, choosing or
 * clearing a participant saves at once; the editor closes when it succeeds.
 *
 * @param {Object}      props               Component props.
 * @param {Object|null} props.participant   Linked participant; null when it can't be resolved, as while
 *                                          Fair Audience is inactive.
 * @param {number|null} props.participantId Linked participant ID.
 * @param {Function}    props.onSave        `( fieldName, value ) => Promise`; reports its own failures.
 * @return {Element} Participant row.
 */
const ParticipantField = ( { participant, participantId, onSave } ) => {
	const [ editing, setEditing ] = useState( false );
	const [ saving, setSaving ] = useState( false );

	const handleChange = ( selected ) => {
		setSaving( true );
		onSave( 'participant_id', selected ? selected.id : 0 ).then(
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
			<DetailRow label={ __( 'Participant', 'fair-payments-connector' ) }>
				<HStack spacing={ 2 } alignment="top" justify="flex-start" wrap>
					<div style={ { flex: '0 1 350px', minWidth: 0 } }>
						<SingleParticipantSelector
							label={ __(
								'Participant',
								'fair-payments-connector'
							) }
							hideLabelFromVision
							value={
								participantId
									? participant || { id: participantId }
									: null
							}
							onChange={ handleChange }
							searchFn={ searchParticipants }
							minSearchLength={ 2 }
							disabled={ saving }
							labels={ {
								placeholder: __(
									'Search by name or email…',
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
									'Participant selected.',
									'fair-payments-connector'
								),
							} }
						/>
					</div>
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

	return (
		<DetailRow label={ __( 'Participant', 'fair-payments-connector' ) }>
			<HStack spacing={ 2 } alignment="center">
				<span>
					{ participant ? (
						<a href={ participant.admin_url }>
							{ participant.name ||
								participant.email ||
								`#${ participant.id }` }
						</a>
					) : (
						'-'
					) }
				</span>
				<Button
					variant="tertiary"
					size="small"
					onClick={ () => setEditing( true ) }
					style={ { minWidth: 'auto' } }
				>
					{ participantId
						? __( 'Edit', 'fair-payments-connector' )
						: __( 'Add', 'fair-payments-connector' ) }
				</Button>
			</HStack>
		</DetailRow>
	);
};

export default ParticipantField;
