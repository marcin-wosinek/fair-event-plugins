/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { useRef, useState } from '@wordpress/element';
import { Button, Modal, Notice, RadioControl } from '@wordpress/components';

/**
 * Internal dependencies
 */
import { saveMollieMode } from './mollie-connection-api.js';

/**
 * Explanation of what a mode change does, for the confirmation.
 *
 * @param {string} mode Mode being switched to.
 * @return {string} Consequences.
 */
function consequences( mode ) {
	return mode === 'live'
		? __(
				'New ticket payments will charge buyers real money through your Mollie account. Payments already made keep the mode they were paid in. You can switch back to test mode at any time.',
				'fair-events'
			)
		: __(
				'New ticket payments will be Mollie test payments: buyers are not charged, and tickets bought this way are not paid for. Payments already made keep the mode they were paid in. You can switch back to live mode at any time.',
				'fair-events'
			);
}

/**
 * Test or live mode for Mollie payments, chosen by the organizer and kept
 * separate from the authorization: connecting never changes it (#2741).
 *
 * @param {Object}   props          Props.
 * @param {string}   props.mode     Stored mode.
 * @param {boolean}  props.disabled Whether another action is running.
 * @param {Function} props.onSaved  Called with the new connection status.
 * @param {Function} props.onNotice Page-level notice setter.
 * @return {JSX.Element} The control.
 */
export default function PaymentModeControl( {
	mode,
	disabled,
	onSaved,
	onNotice,
} ) {
	const [ selected, setSelected ] = useState( mode );
	const [ confirmation, setConfirmation ] = useState( null );
	const saving = useRef( false );

	// A stored mode that changed elsewhere resets an untouched selection.
	const [ lastMode, setLastMode ] = useState( mode );
	if ( lastMode !== mode ) {
		setLastMode( mode );
		setSelected( mode );
	}

	const close = () => {
		if ( ! saving.current ) {
			setConfirmation( null );
		}
	};

	const save = () => {
		if ( saving.current ) {
			return;
		}
		saving.current = true;
		setConfirmation( { pending: true, error: null } );

		saveMollieMode( selected )
			.then( ( status ) => {
				saving.current = false;
				setConfirmation( null );
				onSaved( status );
				onNotice( {
					status: 'success',
					message:
						status.mode === 'live'
							? __(
									'Mollie payments are now in live mode.',
									'fair-events'
								)
							: __(
									'Mollie payments are now in test mode.',
									'fair-events'
								),
				} );
			} )
			.catch( ( error ) => {
				saving.current = false;
				setConfirmation( {
					pending: false,
					error:
						( error && error.message ) ||
						__(
							'The payment mode could not be saved.',
							'fair-events'
						),
				} );
			} );
	};

	const title =
		selected === 'live'
			? __( 'Switch Mollie payments to live mode', 'fair-events' )
			: __( 'Switch Mollie payments to test mode', 'fair-events' );

	return (
		<div style={ { marginBottom: '1rem' } }>
			<RadioControl
				label={ __( 'Payment mode', 'fair-events' ) }
				selected={ selected }
				options={ [
					{ label: __( 'Test', 'fair-events' ), value: 'test' },
					{ label: __( 'Live', 'fair-events' ), value: 'live' },
				] }
				onChange={ setSelected }
				disabled={ disabled }
			/>
			{ selected !== mode && (
				<Button
					variant="secondary"
					onClick={ () =>
						setConfirmation( { pending: false, error: null } )
					}
					disabled={ disabled }
				>
					{ __( 'Save payment mode', 'fair-events' ) }
				</Button>
			) }

			{ confirmation && (
				<Modal
					title={ title }
					onRequestClose={ close }
					isDismissible={ ! confirmation.pending }
					shouldCloseOnEsc={ ! confirmation.pending }
					shouldCloseOnClickOutside={ ! confirmation.pending }
					style={ { maxWidth: '560px', width: '100%' } }
				>
					<p>{ consequences( selected ) }</p>
					{ confirmation.error && (
						<Notice status="error" isDismissible={ false }>
							{ confirmation.error }
						</Notice>
					) }
					<div
						style={ {
							display: 'flex',
							gap: '8px',
							flexWrap: 'wrap',
							justifyContent: 'flex-end',
						} }
					>
						<Button
							variant="tertiary"
							onClick={ close }
							disabled={ confirmation.pending }
						>
							{ __( 'Cancel', 'fair-events' ) }
						</Button>
						<Button
							variant="primary"
							onClick={ save }
							isBusy={ confirmation.pending }
							disabled={ confirmation.pending }
						>
							{ selected === 'live'
								? __( 'Switch to live mode', 'fair-events' )
								: __( 'Switch to test mode', 'fair-events' ) }
						</Button>
					</div>
				</Modal>
			) }
		</div>
	);
}
