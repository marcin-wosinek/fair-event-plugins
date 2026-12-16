/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { Button, Card, CardBody, Notice, Spinner } from '@wordpress/components';

/**
 * Internal dependencies
 */
import {
	checkMollieConnection,
	completeMollieAuthorization,
	loadMollieConnection,
	noticeStatusFor,
	readAuthorizationReturn,
	startMollieAuthorization,
	withoutAuthorizationReturn,
} from './mollie-connection-api.js';
import PaymentModeControl from './PaymentModeControl.js';

/**
 * Error message from an apiFetch rejection, or the fallback.
 *
 * @param {Object} error    Rejection value.
 * @param {string} fallback Message when the error carries none.
 * @return {string} Message to show.
 */
function errorMessage( error, fallback ) {
	return ( error && error.message ) || fallback;
}

/**
 * Identifiers and mode of the stored connection.
 *
 * @param {Object} props        Props.
 * @param {Object} props.status Connection status.
 * @return {JSX.Element} Details list.
 */
function ConnectionDetails( { status } ) {
	const rows = [
		[
			__( 'Mode:', 'fair-events' ),
			status.mode === 'live'
				? __( 'Live', 'fair-events' )
				: __( 'Test', 'fair-events' ),
		],
		[ __( 'Profile ID:', 'fair-events' ), status.profile_id ],
		[ __( 'Organization ID:', 'fair-events' ), status.organization_id ],
	].filter( ( [ , value ] ) => !! value );

	return (
		<dl>
			{ rows.map( ( [ label, value ] ) => (
				<div key={ label } style={ { display: 'flex', gap: '0.5em' } }>
					<dt style={ { fontWeight: 600 } }>{ label }</dt>
					<dd style={ { margin: 0 } }>{ value }</dd>
				</div>
			) ) }
		</dl>
	);
}

/**
 * Notices about a stored connection that needs attention.
 *
 * @param {Object} props        Props.
 * @param {Object} props.status Connection status.
 * @return {JSX.Element|null} Notices.
 */
function ConnectionWarnings( { status } ) {
	if ( status.credential_status === 'encryption_unavailable' ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ __(
					'The Mollie connection is stored encrypted, but this server no longer provides the Sodium encryption support needed to read it. Ask your host to restore PHP Sodium support; the connection then works again without reconnecting.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( status.credential_status === 'unrecoverable' ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ __(
					'The stored Mollie connection can no longer be read. This happens when the site’s security keys change or the database is moved to another site. Reconnect to Mollie.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( ! status.connected && status.organization_id ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ __(
					'The Mollie connection was lost, so ticket payments are paused. Reconnect to Mollie to resume them. Your payment history is kept.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( status.connected && ! status.scopes_recorded ) {
		return (
			<Notice status="info" isDismissible={ false }>
				{ __(
					'This connection was made before the permissions Mollie granted were recorded, so it is not known whether refunds are allowed. Reconnect to Mollie to record them.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( status.connected && status.missing_scopes.length > 0 ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ sprintf(
					/* translators: %s: comma-separated Mollie permission names */
					__(
						'Mollie did not grant every permission ticket payments need (%s). Reconnect to Mollie and allow them.',
						'fair-events'
					),
					status.missing_scopes.join( ', ' )
				) }
			</Notice>
		);
	}

	return null;
}

/**
 * Settings → Payments: the site's Mollie connection (#2741).
 *
 * With Fair Payments Connector active, the Connector owns the connection:
 * this tab only shows it and links to the Connector's settings.
 *
 * @param {Object}   props          Props.
 * @param {Function} props.onNotice Page-level notice setter.
 * @return {JSX.Element} The tab.
 */
export default function PaymentsTab( { onNotice } ) {
	const [ status, setStatus ] = useState( null );
	const [ loadError, setLoadError ] = useState( null );
	const [ pending, setPending ] = useState( null );
	const [ checkResult, setCheckResult ] = useState( null );
	const returnHandled = useRef( false );

	const reload = useCallback( () => {
		setLoadError( null );
		return loadMollieConnection()
			.then( setStatus )
			.catch( ( error ) =>
				setLoadError(
					errorMessage(
						error,
						__(
							'The Mollie connection could not be loaded.',
							'fair-events'
						)
					)
				)
			);
	}, [] );

	useEffect( () => {
		if ( returnHandled.current ) {
			return;
		}
		returnHandled.current = true;

		const authorizationReturn = readAuthorizationReturn(
			window.location.search
		);
		if ( ! authorizationReturn ) {
			reload();
			return;
		}

		// The return parameters are single-use: drop them from the URL first.
		window.history.replaceState(
			null,
			'',
			withoutAuthorizationReturn( window.location.href )
		);
		setPending( 'complete' );
		completeMollieAuthorization( authorizationReturn )
			.then( ( result ) => {
				setStatus( result );
				onNotice( {
					status: 'success',
					message:
						result.mode === 'live'
							? __(
									'Connected to Mollie in live mode.',
									'fair-events'
								)
							: __(
									'Connected to Mollie in test mode.',
									'fair-events'
								),
				} );
			} )
			.catch( ( error ) => {
				onNotice( {
					status: noticeStatusFor( error ),
					message: errorMessage(
						error,
						__(
							'The Mollie connection could not be completed.',
							'fair-events'
						)
					),
				} );
				return reload();
			} )
			.finally( () => setPending( null ) );
	}, [ onNotice, reload ] );

	const connect = () => {
		setPending( 'connect' );
		startMollieAuthorization()
			.then( ( { authorize_url: authorizeUrl } ) => {
				window.location.assign( authorizeUrl );
			} )
			.catch( ( error ) => {
				setPending( null );
				onNotice( {
					status: noticeStatusFor( error ),
					message: errorMessage(
						error,
						__(
							'The Mollie connection could not be started.',
							'fair-events'
						)
					),
				} );
			} );
	};

	const check = () => {
		setPending( 'check' );
		setCheckResult( null );
		// Every failure is shown through checkResult; nothing is left unhandled.
		void checkMollieConnection()
			.then( ( result ) => setCheckResult( { ok: true, ...result } ) )
			.catch( ( error ) =>
				setCheckResult( {
					ok: false,
					status: noticeStatusFor( error ),
					message: errorMessage(
						error,
						__(
							'The Mollie connection could not be checked.',
							'fair-events'
						)
					),
				} )
			)
			.then( reload )
			.finally( () => setPending( null ) );
	};

	if ( loadError ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	}

	if ( ! status || pending === 'complete' ) {
		return <Spinner />;
	}

	if ( status.owner === 'connector' ) {
		return (
			<Card>
				<CardBody>
					<h2>{ __( 'Mollie connection', 'fair-events' ) }</h2>
					<p>
						{ status.connected
							? __(
									'Fair Payments Connector manages the Mollie connection on this site. It is connected.',
									'fair-events'
								)
							: __(
									'Fair Payments Connector manages the Mollie connection on this site. It is not connected.',
									'fair-events'
								) }
					</p>
					{ status.connected && (
						<ConnectionDetails status={ status } />
					) }
					<Button
						variant="secondary"
						href={ status.connector_settings_url }
					>
						{ __(
							'Open Fair Payments Connector settings',
							'fair-events'
						) }
					</Button>
				</CardBody>
			</Card>
		);
	}

	const usable = status.connected && status.credential_status === 'available';

	return (
		<Card>
			<CardBody>
				<h2>{ __( 'Mollie connection', 'fair-events' ) }</h2>
				<ConnectionWarnings status={ status } />
				<p>
					{ usable
						? __( 'Connected to Mollie.', 'fair-events' )
						: __( 'Not connected to Mollie.', 'fair-events' ) }
				</p>
				{ status.connected && <ConnectionDetails status={ status } /> }
				{ usable && (
					<PaymentModeControl
						mode={ status.mode }
						disabled={ pending !== null }
						onSaved={ setStatus }
						onNotice={ onNotice }
					/>
				) }

				{ checkResult && checkResult.ok && (
					<Notice status="success" isDismissible={ false }>
						{ sprintf(
							/* translators: 1: Mollie profile name, 2: Mollie profile ID */
							__(
								'Mollie reports profile “%1$s” (%2$s).',
								'fair-events'
							),
							checkResult.profile_name ||
								__( '(unnamed profile)', 'fair-events' ),
							checkResult.profile_id
						) }
					</Notice>
				) }
				{ checkResult && ! checkResult.ok && (
					<Notice
						status={ checkResult.status }
						isDismissible={ false }
					>
						{ checkResult.message }
					</Notice>
				) }

				<div
					style={ { display: 'flex', gap: '8px', flexWrap: 'wrap' } }
				>
					<Button
						variant="primary"
						onClick={ connect }
						isBusy={ pending === 'connect' }
						disabled={ pending !== null }
					>
						{ status.connected || status.organization_id
							? __( 'Reconnect to Mollie', 'fair-events' )
							: __( 'Connect to Mollie', 'fair-events' ) }
					</Button>
					{ usable && (
						<Button
							variant="secondary"
							onClick={ check }
							isBusy={ pending === 'check' }
							disabled={ pending !== null }
						>
							{ __( 'Check connection', 'fair-events' ) }
						</Button>
					) }
				</div>
			</CardBody>
		</Card>
	);
}
