/**
 * Pending cleanup of deleted and anonymized profiles (#2943).
 *
 * Deleting a profile succeeds even when another plugin can't clean up its
 * own records yet. This shows what is still waiting, says how to finish it,
 * and retries it; the work stays listed until the plugin confirmed it. It
 * also offers profiles that look anonymized by an earlier version for
 * review, one by one.
 *
 * @package FairAudience
 */

import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	Spinner,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

const PATH = '/fair-audience/v1/participant-cleanup';

const MODAL_STYLE = {
	maxWidth: '560px',
	width: '100%',
	overflowWrap: 'anywhere',
};

const formatDate = ( utc ) =>
	utc ? new Date( `${ utc.replace( ' ', 'T' ) }Z` ).toLocaleString() : '';

function actionLabel( { action, plugin } ) {
	if ( action === 'anonymize' ) {
		return plugin === 'fair-form'
			? __( 'Erase the linked form responses', 'fair-audience' )
			: __(
					'Remove the link to the profile and any copied name and email',
					'fair-audience'
				);
	}
	if ( action === 'delete_responses' && plugin === 'fair-form' ) {
		return __( 'Erase the linked form responses', 'fair-audience' );
	}
	return __( 'Remove the link to the deleted profile', 'fair-audience' );
}

function guidance( item, plugin ) {
	switch ( plugin?.state ) {
		case 'active':
			return item.status === 'failed'
				? __(
						'The last attempt failed. It is tried again automatically every few minutes.',
						'fair-audience'
					)
				: __(
						'Waiting for the next attempt, which runs automatically every few minutes.',
						'fair-audience'
					);
		case 'outdated':
			return sprintf(
				/* translators: %s: plugin name */
				__( 'Update %s to finish this.', 'fair-audience' ),
				plugin.name
			);
		case 'inactive':
			return sprintf(
				/* translators: %s: plugin name */
				__( 'Activate %s to finish this.', 'fair-audience' ),
				plugin.name
			);
		default:
			return sprintf(
				/* translators: %s: plugin name */
				__(
					'Install and activate %s again to finish this. Its files are gone, but its data is still in the database.',
					'fair-audience'
				),
				plugin?.name || item.plugin
			);
	}
}

const profileLabel = ( id ) =>
	sprintf(
		/* translators: %d: participant profile number */
		__( 'Profile #%d', 'fair-audience' ),
		id
	);

/**
 * @param {Object}        props
 * @param {number|string} props.refreshKey   Changes when the list may have changed.
 * @param {Function}      props.onAnonymized Called after a reviewed profile was anonymized.
 * @return {Element} Header button, a notice while work is pending, and the popup.
 */
export default function ParticipantCleanup( { refreshKey, onAnonymized } ) {
	const [ list, setList ] = useState( null );
	const [ legacy, setLegacy ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( false );
	const [ loadError, setLoadError ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ message, setMessage ] = useState( null );
	// The request that is running, and the row whose confirmation is open.
	const [ busy, setBusy ] = useState( null );
	const [ confirming, setConfirming ] = useState( null );
	const inFlight = useRef( false );
	const contentRef = useRef( null );
	const confirmationRef = useRef( null );
	const lastConfirming = useRef( null );

	const load = useCallback(
		() =>
			apiFetch( { path: PATH } )
				.then( ( response ) => {
					setList( response?.items ? response : null );
					setLoadError( null );
				} )
				.catch( ( err ) =>
					setLoadError(
						err?.message ||
							__(
								'The list of pending cleanups could not be loaded.',
								'fair-audience'
							)
					)
				),
		[]
	);
	const loadLegacy = useCallback(
		() =>
			apiFetch( { path: `${ PATH }/legacy-profiles` } )
				.then( ( response ) => setLegacy( response?.items || [] ) )
				.catch( ( err ) => {
					setLegacy( [] );
					setLoadError(
						err?.message ||
							__(
								'The profiles to review could not be loaded.',
								'fair-audience'
							)
					);
				} ),
		[]
	);

	useEffect( () => {
		load();
	}, [ load, refreshKey ] );

	// Finishing a cleanup, or opening and closing a confirmation, removes the
	// button that was used. Without focus in the popup, Escape and Tab stop
	// working there.
	useEffect( () => {
		const content = contentRef.current;
		const dialog = content?.closest( '[role="dialog"]' );
		if ( ! dialog || dialog.contains( document.activeElement ) ) {
			lastConfirming.current = confirming;
			return;
		}
		const trigger = [
			...content.querySelectorAll( '[data-confirms]' ),
		].find( ( node ) => node.dataset.confirms === lastConfirming.current );
		( confirmationRef.current || trigger || content ).focus();
		lastConfirming.current = confirming;
	}, [ isOpen, busy, confirming, list, legacy ] );

	const open = () => {
		setError( null );
		setMessage( null );
		setConfirming( null );
		setLegacy( null );
		setIsOpen( true );
		load();
		loadLegacy();
	};
	const close = () => {
		if ( ! inFlight.current ) {
			setIsOpen( false );
		}
	};

	const run = async ( key, request, onSuccess ) => {
		if ( inFlight.current ) {
			return;
		}
		inFlight.current = true;
		setBusy( key );
		setError( null );
		setMessage( null );
		try {
			await onSuccess( await apiFetch( { method: 'POST', ...request } ) );
			setConfirming( null );
		} catch ( err ) {
			setError(
				err?.message ||
					__(
						'The cleanup could not be done. Please try again.',
						'fair-audience'
					)
			);
			if ( err?.code === 'legacy_profile_changed' ) {
				await loadLegacy();
			}
		} finally {
			inFlight.current = false;
			setBusy( null );
		}
	};

	const showResult = ( response ) => {
		setList( response );
		setMessage(
			response.total === 0
				? __( 'Every cleanup is finished.', 'fair-audience' )
				: sprintf(
						/* translators: %d: number of cleanups */
						_n(
							'%d cleanup is still pending.',
							'%d cleanups are still pending.',
							response.total,
							'fair-audience'
						),
						response.total
					)
		);
	};
	const retry = () => run( 'retry', { path: `${ PATH }/retry` }, showResult );
	const anonymizePending = ( id ) =>
		run(
			`pending-${ id }`,
			{ path: `${ PATH }/${ id }/anonymize` },
			showResult
		);
	const anonymizeLegacy = ( profile ) =>
		run(
			`legacy-${ profile.id }`,
			{
				path: `${ PATH }/legacy-profiles/${ profile.id }`,
				data: { records: Object.keys( profile.records ) },
			},
			async () => {
				await Promise.all( [ load(), loadLegacy() ] );
				setMessage(
					sprintf(
						/* translators: %s: profile label, such as "Profile #12" */
						__( '%s was anonymized.', 'fair-audience' ),
						profileLabel( profile.id )
					)
				);
				onAnonymized();
			}
		);

	const total = list?.total || 0;
	const plugins = list?.plugins || {};
	const byProfile = [];
	for ( const item of list?.items || [] ) {
		let entry = byProfile.find( ( row ) => row.id === item.participant_id );
		if ( ! entry ) {
			entry = { id: item.participant_id, items: [] };
			byProfile.push( entry );
		}
		entry.items.push( item );
	}

	const confirmation = ( key, text, buttonLabel, onConfirm ) => (
		<VStack
			spacing={ 2 }
			ref={ confirmationRef }
			tabIndex={ -1 }
			role="group"
			aria-label={ __( 'Confirm anonymization', 'fair-audience' ) }
		>
			<p style={ { margin: 0 } }>{ text }</p>
			<HStack spacing={ 3 } justify="flex-start" wrap>
				<Button
					variant="secondary"
					size="compact"
					onClick={ () => setConfirming( null ) }
					disabled={ !! busy }
					accessibleWhenDisabled
				>
					{ __( 'Cancel', 'fair-audience' ) }
				</Button>
				<Button
					variant="primary"
					isDestructive
					size="compact"
					onClick={ onConfirm }
					isBusy={ busy === key }
					disabled={ !! busy }
					accessibleWhenDisabled
				>
					{ buttonLabel }
				</Button>
			</HStack>
		</VStack>
	);

	return (
		<>
			<button
				type="button"
				className="page-title-action"
				onClick={ open }
			>
				{ __( 'Data cleanup', 'fair-audience' ) }
			</button>

			{ total > 0 && (
				<Notice status="warning" isDismissible={ false }>
					{ sprintf(
						/* translators: %d: number of cleanups */
						_n(
							'%d cleanup of a deleted profile is still pending. Personal data may remain until it is finished: open “Data cleanup” to see what is needed.',
							'%d cleanups of deleted profiles are still pending. Personal data may remain until they are finished: open “Data cleanup” to see what is needed.',
							total,
							'fair-audience'
						),
						total
					) }
				</Notice>
			) }

			{ isOpen && (
				<Modal
					title={ __( 'Data cleanup', 'fair-audience' ) }
					onRequestClose={ close }
					style={ MODAL_STYLE }
				>
					<VStack spacing={ 4 } ref={ contentRef } tabIndex={ -1 }>
						{ ( error || loadError ) && (
							<Notice status="error" isDismissible={ false }>
								{ error || loadError }
							</Notice>
						) }
						{ message && (
							<Notice status="success" isDismissible={ false }>
								{ message }
							</Notice>
						) }

						<h2 style={ { margin: 0 } }>
							{ __( 'Pending cleanup', 'fair-audience' ) }
						</h2>
						{ ! list && ! loadError && <Spinner /> }
						{ list && total === 0 && (
							<p style={ { margin: 0 } }>
								{ __(
									'Nothing is pending: no plugin still has work to do for a deleted profile.',
									'fair-audience'
								) }
							</p>
						) }
						{ total > 0 && (
							<>
								<p style={ { margin: 0 } }>
									{ __(
										'These profiles are already deleted or anonymized, but other plugins still store records that name them. Those records can contain personal data. Each entry stays here until its plugin has finished.',
										'fair-audience'
									) }
								</p>
								{ byProfile.map( ( { id, items } ) => {
									const key = `pending-${ id }`;
									return (
										<VStack
											key={ id }
											spacing={ 2 }
											role="group"
											aria-label={ profileLabel( id ) }
										>
											<h3 style={ { margin: 0 } }>
												{ profileLabel( id ) }
											</h3>
											<ul
												style={ {
													margin: 0,
													paddingLeft: '20px',
													listStyle: 'disc',
												} }
											>
												{ items.map( ( item ) => (
													<li key={ item.id }>
														<strong>
															{ plugins[
																item.plugin
															]?.name ||
																item.plugin }
														</strong>
														<br />
														{ actionLabel( item ) }
														<br />
														{ sprintf(
															/* translators: %s: date and time */
															__(
																'Pending since %s.',
																'fair-audience'
															),
															formatDate(
																item.created_at
															)
														) }{ ' ' }
														{ guidance(
															item,
															plugins[
																item.plugin
															]
														) }
													</li>
												) ) }
											</ul>
											{ items.some(
												( item ) =>
													item.action !== 'anonymize'
											) &&
												( confirming === key ? (
													confirmation(
														key,
														__(
															'Also delete the name and email copied into the records that are still listed here, and erase form responses that are still linked? Records that were already detached can no longer be found and are not changed. This cannot be undone.',
															'fair-audience'
														),
														__(
															'Anonymize remaining records',
															'fair-audience'
														),
														() =>
															anonymizePending(
																id
															)
													)
												) : (
													<div>
														<Button
															variant="link"
															data-confirms={
																key
															}
															onClick={ () =>
																setConfirming(
																	key
																)
															}
															disabled={ !! busy }
															accessibleWhenDisabled
														>
															{ __(
																'Anonymize remaining records…',
																'fair-audience'
															) }
														</Button>
													</div>
												) ) }
										</VStack>
									);
								} ) }
								{ total > ( list?.items || [] ).length && (
									<p style={ { margin: 0 } }>
										{ __(
											'More cleanups are pending than are shown here.',
											'fair-audience'
										) }
									</p>
								) }
								<div>
									<Button
										variant="secondary"
										onClick={ retry }
										isBusy={ busy === 'retry' }
										disabled={ !! busy }
										accessibleWhenDisabled
									>
										{ __(
											'Try again now',
											'fair-audience'
										) }
									</Button>
								</div>
							</>
						) }

						{ legacy?.length > 0 && (
							<>
								<h2 style={ { margin: 0 } }>
									{ __(
										'Profiles to review',
										'fair-audience'
									) }
								</h2>
								<p style={ { margin: 0 } }>
									{ __(
										'These profiles are named “Deleted” and have no contact details, as an earlier version left them when someone deleted their data. Records of other plugins may still name them. Nothing is changed until you confirm a profile.',
										'fair-audience'
									) }
								</p>
								{ legacy.map( ( profile ) => {
									const key = `legacy-${ profile.id }`;
									const names = Object.keys(
										profile.records
									).map(
										( slug ) =>
											plugins[ slug ]?.name || slug
									);
									const label = profileLabel( profile.id );
									return (
										<VStack
											key={ profile.id }
											spacing={ 2 }
											role="group"
											aria-label={ label }
										>
											<h3 style={ { margin: 0 } }>
												{ label }
											</h3>
											<p style={ { margin: 0 } }>
												{ names.length > 0
													? sprintf(
															/* translators: %s: comma-separated plugin names */
															__(
																'Still has records in: %s.',
																'fair-audience'
															),
															names.join( ', ' )
														)
													: __(
															'No other plugin has records of this profile.',
															'fair-audience'
														) }
											</p>
											{ confirming === key ? (
												confirmation(
													key,
													sprintf(
														/* translators: %s: profile label, such as "Profile #12" */
														__(
															'Anonymize %s? Its links, the name and email copied into registrations, and its linked form responses are deleted. Tickets, payments and amounts stay. This cannot be undone.',
															'fair-audience'
														),
														label
													),
													__(
														'Anonymize profile',
														'fair-audience'
													),
													() =>
														anonymizeLegacy(
															profile
														)
												)
											) : (
												<div>
													<Button
														variant="link"
														data-confirms={ key }
														onClick={ () =>
															setConfirming( key )
														}
														disabled={ !! busy }
														accessibleWhenDisabled
														aria-label={ sprintf(
															/* translators: %s: profile label, such as "Profile #12" */
															__(
																'Anonymize %s…',
																'fair-audience'
															),
															label
														) }
													>
														{ __(
															'Anonymize…',
															'fair-audience'
														) }
													</Button>
												</div>
											) }
										</VStack>
									);
								} ) }
							</>
						) }

						<HStack justify="flex-end">
							<Button
								variant="secondary"
								onClick={ close }
								disabled={ !! busy }
								accessibleWhenDisabled
							>
								{ __( 'Close', 'fair-audience' ) }
							</Button>
						</HStack>
					</VStack>
				</Modal>
			) }
		</>
	);
}
