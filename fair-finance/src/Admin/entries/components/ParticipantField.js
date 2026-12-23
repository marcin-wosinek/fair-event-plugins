/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

/**
 * Internal dependencies
 */
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';

const searchParticipants = ( term, { signal } ) =>
	apiFetch( {
		path: `/fair-audience/v1/participants?search=${ encodeURIComponent(
			term
		) }&per_page=10`,
		signal,
	} );

/**
 * The participant a transfer is linked to. The choice stays in the dialog
 * until the transfer is submitted.
 *
 * @param {Object}      props               Component props.
 * @param {number|null} props.participantId Linked participant ID.
 * @param {Object|null} props.participant   Its identity (`id`, `name`, `email`); null when it can't be
 *                                          resolved, as while Fair Audience is inactive.
 * @param {boolean}     props.disabled      Whether the transfer is being saved.
 * @param {Function}    props.onChange      Called with the new ID and identity, or two nulls.
 * @return {Element} Participant field.
 */
const ParticipantField = ( {
	participantId,
	participant,
	disabled,
	onChange,
} ) => {
	const handleChange = ( selected ) => {
		if ( ! selected ) {
			onChange( null, null );
			return;
		}
		onChange( selected.id, {
			id: selected.id,
			name: [ selected.name, selected.surname ]
				.filter( Boolean )
				.join( ' ' ),
			email: selected.email,
		} );
	};

	return (
		<SingleParticipantSelector
			label={ __( 'Participant', 'fair-finance' ) }
			value={
				participantId ? participant || { id: participantId } : null
			}
			onChange={ handleChange }
			searchFn={ searchParticipants }
			minSearchLength={ 2 }
			disabled={ disabled }
			help={ __( 'Link this transfer to a participant', 'fair-finance' ) }
			labels={ {
				placeholder: __( 'Search by name or email…', 'fair-finance' ),
				minSearchLength: __(
					'Type at least 2 characters to search.',
					'fair-finance'
				),
				searchError: __(
					'Search failed. Please try again.',
					'fair-finance'
				),
				selected: __( 'Participant selected.', 'fair-finance' ),
			} }
		/>
	);
};

export default ParticipantField;
