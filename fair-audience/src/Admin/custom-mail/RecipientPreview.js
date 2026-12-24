/**
 * WordPress dependencies
 */
import { __, _n, sprintf } from '@wordpress/i18n';
import { Button, Notice, Spinner } from '@wordpress/components';
import MultiParticipantSelector from 'fair-events-shared/src/participant-selection/MultiParticipantSelector.js';

/**
 * Internal dependencies
 */
import {
	formatParticipantSelectionSummary,
	participantSelectorLabels,
} from '../components/participantSelectionLabels.js';

/**
 * How the participant relates to the event.
 *
 * @param {string} label Event-participant label.
 * @return {string|null} Translated label, or null outside an event.
 */
function audienceLabel( label ) {
	switch ( label ) {
		case 'signed_up':
			return __( 'Participant', 'fair-audience' );
		case 'collaborator':
			return __( 'Collaborator', 'fair-audience' );
		case 'interested':
			return __( 'Interested', 'fair-audience' );
		default:
			return null;
	}
}

/**
 * Why a recipient can't be included, whatever the organizer chooses.
 *
 * @param {Object} recipient Recipient row.
 * @return {string|null} Translated reason, or null when they can.
 */
function ineligibleReason( recipient ) {
	if ( ! recipient.has_valid_email ) {
		return __( 'No valid email address', 'fair-audience' );
	}
	if ( recipient.would_skip_marketing ) {
		return __( 'No marketing consent', 'fair-audience' );
	}
	return null;
}

/**
 * The people a send would reach, with a checkbox to exclude each of them.
 *
 * @param {Object}   props            Component props.
 * @param {string}   props.status     Preview status: idle, loading, error or ready.
 * @param {Array}    props.recipients Recipient rows of the current preview.
 * @param {string}   [props.error]    Server's reason for a failed preview.
 * @param {Object}   props.selection  Included people, from `useRecipientSelection()`.
 * @param {Function} props.onRetry    Loads the preview again after a failure.
 * @param {boolean}  props.disabled   Whether the choice is locked.
 * @return {JSX.Element|null} The preview.
 */
export default function RecipientPreview( {
	status,
	recipients,
	error,
	selection,
	onRetry,
	disabled,
} ) {
	if ( status === 'idle' ) {
		return null;
	}

	if ( status === 'loading' ) {
		return (
			<div className="fair-audience-custom-mail__loading" role="status">
				<Spinner />
				<span>{ __( 'Loading recipients…', 'fair-audience' ) }</span>
			</div>
		);
	}

	const labels = participantSelectorLabels();

	if ( status === 'error' ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ error ||
					__(
						'The recipients could not be loaded.',
						'fair-audience'
					) }{ ' ' }
				<Button variant="link" onClick={ onRetry }>
					{ labels.retry }
				</Button>
			</Notice>
		);
	}

	if ( recipients.length === 0 ) {
		return (
			<p className="fair-audience-custom-mail__help">
				{ __( 'No one matches this selection.', 'fair-audience' ) }
			</p>
		);
	}

	const receiving = selection.selectedItems.length;
	const notReceiving = recipients.length - receiving;

	/**
	 * The recipient's role and, unless a reason rules them out, whether they
	 * are included.
	 *
	 * @param {Object} recipient Recipient row.
	 * @return {string|null} Translated line.
	 */
	const describe = ( recipient ) => {
		const role = audienceLabel( recipient.label );
		if ( ineligibleReason( recipient ) ) {
			return role;
		}
		const outcome = selection.isSelected( recipient.participant_id )
			? __( 'Will receive', 'fair-audience' )
			: __( 'Excluded', 'fair-audience' );
		return role
			? sprintf(
					/* translators: 1: role at the event, e.g. "Collaborator", 2: "Will receive" or "Excluded" */
					__( '%1$s · %2$s', 'fair-audience' ),
					role,
					outcome
				)
			: outcome;
	};

	return (
		<div className="fair-audience-custom-mail__preview">
			<p>
				<strong>
					{ sprintf(
						/* translators: %d: number of people who will receive the email */
						_n(
							'%d person will receive this email.',
							'%d people will receive this email.',
							receiving,
							'fair-audience'
						),
						receiving
					) }
				</strong>{ ' ' }
				{ notReceiving > 0 &&
					sprintf(
						/* translators: %d: number of people who will not receive the email */
						_n(
							'%d person will not.',
							'%d people will not.',
							notReceiving,
							'fair-audience'
						),
						notReceiving
					) }
			</p>
			<p className="fair-audience-custom-mail__help">
				{ __(
					'Uncheck anyone who should not receive this email.',
					'fair-audience'
				) }
			</p>
			<MultiParticipantSelector
				items={ recipients }
				selection={ selection }
				getIneligibleReason={ ineligibleReason }
				getDescription={ describe }
				ignoreBlankSearch
				disabled={ disabled }
				labels={ {
					...labels,
					unnamed: ( recipient ) =>
						labels.unnamed( { id: recipient.participant_id } ),
				} }
				formatSummary={ formatParticipantSelectionSummary }
			/>
		</div>
	);
}
