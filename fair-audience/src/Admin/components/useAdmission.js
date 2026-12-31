/**
 * Signing participants up: the request ID and the reason for going over
 * capacity, shared by the popups that do it.
 *
 * @package FairAudience
 */

import { useState } from '@wordpress/element';
import { Notice, TextareaControl } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import useRequestId from 'fair-events-shared/src/useRequestId.js';

const CAPACITY_EXCEEDED = 'capacity_exceeded';

/**
 * State of one popup's attempt to sign participants up.
 *
 * @return {Object} See the returned members.
 */
export function useAdmission() {
	const requestId = useRequestId();
	// Set once the server refused for a limit: going on needs a reason.
	const [ isOverCapacity, setIsOverCapacity ] = useState( false );
	const [ reason, setReason ] = useState( '' );

	return {
		isOverCapacity,
		reason,
		setReason,
		needsReason: isOverCapacity && reason.trim() === '',

		/**
		 * Complete a request that signs someone up. Data that doesn't is
		 * returned as it is.
		 *
		 * @param {Object} data Request data, with its `label`.
		 * @return {Object} Data to send.
		 */
		request: ( data ) => {
			if ( data.label !== 'signed_up' ) {
				return data;
			}
			const complete = isOverCapacity
				? { ...data, override_reason: reason.trim() }
				: data;
			return { ...complete, request_id: requestId.idFor( complete ) };
		},

		/**
		 * Ask for a reason when a refusal, or one of a batch, is for a limit.
		 *
		 * @param {Object[]} refusals Refusals with their `code`.
		 */
		refused: ( refusals ) => {
			if ( refusals.some( ( { code } ) => code === CAPACITY_EXCEEDED ) ) {
				setIsOverCapacity( true );
			}
		},

		/** Start over: another popup, or another choice in this one. */
		reset: () => {
			requestId.reset();
			setIsOverCapacity( false );
			setReason( '' );
		},
	};
}

/**
 * What went wrong when some of a batch could not be added: how many, and each
 * reason once.
 *
 * @param {Object} response Response of the batch endpoint.
 * @return {string[]} Sentences; empty when everyone was added.
 */
export function batchFailureMessages( response ) {
	const failed = response?.failed ?? 0;
	if ( failed === 0 ) {
		return [];
	}
	return [
		sprintf(
			/* translators: %d: number of participants */
			_n(
				'%d participant could not be added. They are still selected: try again.',
				'%d participants could not be added. They are still selected: try again.',
				failed,
				'fair-audience'
			),
			failed
		),
		...new Set(
			( response.failures || [] ).map( ( { message } ) => message )
		),
	];
}

/**
 * Error notice of a popup that signs participants up.
 *
 * @param {Object}          props
 * @param {string|string[]} props.messages One sentence, or several.
 * @return {Element|null} Notice, or null without messages.
 */
export function AdmissionError( { messages } ) {
	const sentences = [ messages || [] ].flat();
	if ( sentences.length === 0 ) {
		return null;
	}
	return (
		<Notice
			status="error"
			isDismissible={ false }
			spokenMessage={ sentences.join( ' ' ) }
		>
			{ sentences.length === 1
				? sentences[ 0 ]
				: sentences.map( ( sentence ) => (
						<p key={ sentence } style={ { margin: '0 0 4px' } }>
							{ sentence }
						</p>
					) ) }
		</Notice>
	);
}

/**
 * Asks why participants are signed up over capacity, once the server refused
 * to do it without a reason.
 *
 * @param {Object}  props
 * @param {Object}  props.admission State from useAdmission().
 * @param {boolean} props.disabled  Whether a request is running.
 * @return {Element|null} Field, or null while no reason is needed.
 */
export function OverCapacityReason( { admission, disabled } ) {
	if ( ! admission.isOverCapacity ) {
		return null;
	}
	return (
		<div style={ { marginTop: '16px' } }>
			<TextareaControl
				label={ __(
					'Reason for going over capacity',
					'fair-audience'
				) }
				help={
					admission.needsReason
						? __(
								'Enter a reason to continue over capacity.',
								'fair-audience'
							)
						: __(
								'Saved with the ticket in the capacity override record.',
								'fair-audience'
							)
				}
				value={ admission.reason }
				onChange={ admission.setReason }
				disabled={ disabled }
				rows={ 2 }
				__nextHasNoMarginBottom
			/>
		</div>
	);
}
