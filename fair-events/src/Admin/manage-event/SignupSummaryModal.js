/**
 * Summary options popup.
 *
 * Opened by the List tab's "Summary" button. Offers the summaries an event
 * manager can copy for the date: the ticket and add-on counts of the List,
 * and the lists other plugins add through the
 * `fairEvents.manageEvent.listSummarySections` filter (Fair Audience adds its
 * participant lists). Nothing is copied until an option is chosen; each copy
 * happens from that click, since browsers grant clipboard access only during
 * a user gesture.
 *
 * @package FairEvents
 */

import { useRef, useState } from '@wordpress/element';
import { Button, Modal, Notice } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { applyFilters } from '@wordpress/hooks';

// Sections stack, and their controls wrap on narrow screens.
const SECTION_STYLE = {
	display: 'flex',
	flexWrap: 'wrap',
	gap: '8px',
	marginTop: '16px',
};

/**
 * Write text to the clipboard from the current click.
 *
 * @param {string} text Text to copy.
 * @return {Promise<void>} Settles once the browser accepted or refused it
 */
function writeClipboard( text ) {
	if ( ! window.navigator.clipboard?.writeText ) {
		return Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	try {
		return Promise.resolve( window.navigator.clipboard.writeText( text ) );
	} catch ( error ) {
		return Promise.reject( error );
	}
}

/**
 * @param {Object}   props
 * @param {number}   props.eventDateId     Date the List is showing.
 * @param {boolean}  props.aggregateLoading Whether the ticket configuration
 *                                          the counts need is still loading.
 * @param {Function} props.buildAggregate  Returns `{ text }` with the counts,
 *                                         or `{ error }` explaining why they
 *                                         are unavailable.
 * @param {Function} props.onClose         Closes the popup.
 * @return {JSX.Element} Popup
 */
export default function SignupSummaryModal( {
	eventDateId,
	aggregateLoading,
	buildAggregate,
	onClose,
} ) {
	const [ feedback, setFeedback ] = useState( null );
	// Only the latest copy reports its outcome.
	const copyRequest = useRef( 0 );

	const copy = ( text, successMessage ) => {
		const request = ++copyRequest.current;
		setFeedback( null );
		writeClipboard( text ).then(
			() => {
				if ( request === copyRequest.current ) {
					setFeedback( {
						status: 'success',
						message: successMessage,
					} );
				}
			},
			() => {
				if ( request === copyRequest.current ) {
					setFeedback( {
						status: 'error',
						message: __(
							'Could not copy the summary. Allow this site to use the clipboard and try again.',
							'fair-events'
						),
					} );
				}
			}
		);
	};

	const copyAggregate = () => {
		const result = buildAggregate();
		if ( result.error ) {
			++copyRequest.current;
			setFeedback( { status: 'error', message: result.error } );
			return;
		}
		copy(
			result.text,
			__( 'Summary copied to clipboard.', 'fair-events' )
		);
	};

	const ctx = { eventDateId, copy };
	const sections = applyFilters(
		'fairEvents.manageEvent.listSummarySections',
		[],
		ctx
	);

	return (
		<Modal
			title={ __( 'Summary', 'fair-events' ) }
			onRequestClose={ onClose }
			className="fair-events-signup-summary"
			style={ { maxWidth: '500px', width: '100%' } }
		>
			<p style={ { marginTop: 0 } }>
				{ __(
					'Choose a summary to copy to the clipboard.',
					'fair-events'
				) }
			</p>
			{ feedback && (
				<Notice
					status={ feedback.status }
					onRemove={ () => setFeedback( null ) }
				>
					{ feedback.message }
				</Notice>
			) }
			{ sections.map( ( section ) => (
				<div
					key={ section.name }
					className="fair-events-signup-summary__section"
					style={ SECTION_STYLE }
				>
					{ section.render( ctx ) }
				</div>
			) ) }
			<div
				className="fair-events-signup-summary__section"
				style={ SECTION_STYLE }
			>
				<Button
					variant="secondary"
					onClick={ copyAggregate }
					isBusy={ aggregateLoading }
					disabled={ aggregateLoading }
					accessibleWhenDisabled
					description={ __(
						'Copy the number of tickets per ticket type and add-on, without participant details',
						'fair-events'
					) }
				>
					{ __( 'Ticket and add-on counts', 'fair-events' ) }
				</Button>
			</div>
		</Modal>
	);
}
