/**
 * WordPress dependencies
 */
import { useState, useEffect, useRef } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	Card,
	CardHeader,
	CardBody,
	Button,
	Spinner,
	Notice,
	Modal,
	TextControl,
	SelectControl,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import { budgetLabel } from './budgetLabel.js';
import ConnectedSitesList from './ConnectedSitesList.js';

const usableMessage = ( value ) =>
	typeof value === 'string' && value.trim() !== '' ? value : null;

// apiFetch rejects with the REST error body, but a network or parse failure
// can carry anything — only a nonblank string is shown to the administrator.
const testFailureReason = ( err ) =>
	usableMessage( err?.message ) ||
	usableMessage( err?.data?.message ) ||
	__( 'Connection test failed.', 'fair-payments-connector-experimental' );

const ConnectedSitesApp = () => {
	const [ sites, setSites ] = useState( [] );
	const [ loading, setLoading ] = useState( true );
	const [ hasLoaded, setHasLoaded ] = useState( false );
	const [ loadError, setLoadError ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	// Kept apart from `error` and `loadError`: the outcome of a connection
	// test must outlive the refresh that follows it.
	const [ testFeedback, setTestFeedback ] = useState( null );
	const [ isFormOpen, setIsFormOpen ] = useState( false );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ editingId, setEditingId ] = useState( null );
	const [ testingId, setTestingId ] = useState( null );
	const [ togglingId, setTogglingId ] = useState( null );
	const [ label, setLabel ] = useState( '' );
	const [ baseUrl, setBaseUrl ] = useState( '' );
	const [ token, setToken ] = useState( '' );
	const [ budgetId, setBudgetId ] = useState( '' );
	const [ savedBudgetId, setSavedBudgetId ] = useState( null );
	const [ budgets, setBudgets ] = useState( [] );
	const [ budgetsError, setBudgetsError ] = useState( null );
	const removeSite = useConfirmAction();
	const pageRef = useRef( null );
	const addButtonRef = useRef( null );
	const latestLoadRef = useRef( 0 );
	// The row action used last, as `{ siteId, action }`, until focus is settled.
	const lastActionRef = useRef( null );

	useEffect( () => {
		loadSites();
		loadBudgets();
	}, [] );

	// Fair Finance is an optional dependency: when it (or its budgets
	// endpoint) is unavailable, sites remain fully usable — the Budget
	// selector is simply hidden rather than blocking the page.
	const loadBudgets = async () => {
		try {
			const data = await apiFetch( { path: '/fair-finance/v1/budgets' } );
			setBudgets( data || [] );
			setBudgetsError( null );
		} catch ( err ) {
			setBudgets( [] );
			setBudgetsError(
				err.message ||
					__(
						'Budgets are unavailable.',
						'fair-payments-connector-experimental'
					)
			);
		}
	};

	const loadSites = async () => {
		latestLoadRef.current += 1;
		const thisLoad = latestLoadRef.current;
		const isSuperseded = () => thisLoad !== latestLoadRef.current;
		setLoading( true );
		setLoadError( null );

		try {
			const data = await apiFetch( {
				path: '/fair-payments-connector/v1/admin/connected-sites',
			} );
			if ( isSuperseded() ) {
				return;
			}
			setSites( data );
			setHasLoaded( true );
		} catch ( err ) {
			if ( isSuperseded() ) {
				return;
			}
			setLoadError(
				err?.message ||
					__(
						'Failed to load connected sites.',
						'fair-payments-connector-experimental'
					)
			);
		}
		setLoading( false );
	};

	// The table is inert while it reloads and a removed row takes its buttons
	// with it, so focus can fall back to the page. Hand it back to the button
	// that was used, or to Add Site, unless the user has moved on by then.
	const isDialogOpen = isFormOpen || !! removeSite.target;
	const isRowBusy = testingId !== null || togglingId !== null;
	useEffect( () => {
		if ( isDialogOpen || loading || isRowBusy || ! lastActionRef.current ) {
			return;
		}
		const { siteId, action } = lastActionRef.current;
		lastActionRef.current = null;
		const { activeElement, body } = pageRef.current.ownerDocument;
		if ( ! activeElement || activeElement === body ) {
			(
				pageRef.current.querySelector(
					`[data-site-id="${ siteId }"] [data-site-action="${ action }"]`
				) || addButtonRef.current
			)?.focus();
		}
	}, [ isDialogOpen, loading, isRowBusy ] );

	const handleRetry = () => {
		// The notice, and its button, go away while the list loads.
		lastActionRef.current = { siteId: null, action: null };
		// Every failure is handled inside.
		void loadSites();
	};

	const handleOpenAdd = () => {
		setEditingId( null );
		setLabel( '' );
		setBaseUrl( '' );
		setToken( '' );
		setBudgetId( '' );
		setSavedBudgetId( null );
		setError( null );
		setIsFormOpen( true );
	};

	const handleOpenEdit = ( site ) => {
		lastActionRef.current = { siteId: site.id, action: 'edit' };
		setEditingId( site.id );
		setLabel( site.label );
		setBaseUrl( site.base_url );
		setToken( '' );
		setBudgetId( site.budget_id ? String( site.budget_id ) : '' );
		setSavedBudgetId( site.budget_id || null );
		setError( null );
		setIsFormOpen( true );
	};

	const handleCloseForm = () => {
		setIsFormOpen( false );
		setEditingId( null );
	};

	const handleSave = async ( e ) => {
		e.preventDefault();
		setIsSaving( true );
		setError( null );
		setTestFeedback( null );

		try {
			if ( editingId ) {
				const data = {
					label,
					base_url: baseUrl,
					budget_id: budgetId
						? Number.parseInt( budgetId, 10 )
						: null,
				};
				if ( token ) {
					data.token = token;
				}
				await apiFetch( {
					path: `/fair-payments-connector/v1/admin/connected-sites/${ editingId }`,
					method: 'PUT',
					data,
				} );
				setSuccess(
					__(
						'Connected site updated.',
						'fair-payments-connector-experimental'
					)
				);
			} else {
				await apiFetch( {
					path: '/fair-payments-connector/v1/admin/connected-sites',
					method: 'POST',
					data: {
						label,
						base_url: baseUrl,
						token,
						budget_id: budgetId
							? Number.parseInt( budgetId, 10 )
							: null,
					},
				} );
				setSuccess(
					__(
						'Connected site added.',
						'fair-payments-connector-experimental'
					)
				);
			}
			handleCloseForm();
			loadSites();
		} catch ( err ) {
			setError(
				err.message ||
					__(
						'Failed to save connected site.',
						'fair-payments-connector-experimental'
					)
			);
		} finally {
			setIsSaving( false );
		}
	};

	const handleTest = async ( site ) => {
		lastActionRef.current = { siteId: site.id, action: 'test' };
		const siteLabel = site.label;
		setTestingId( site.id );
		setError( null );
		setSuccess( null );
		setTestFeedback( null );

		try {
			const result = await apiFetch( {
				path: `/fair-payments-connector/v1/admin/connected-sites/${ site.id }/test`,
				method: 'POST',
			} );
			const scopes =
				result.scopes && result.scopes.length
					? result.scopes.join( ', ' )
					: __( 'no scopes', 'fair-payments-connector-experimental' );
			setTestFeedback( {
				status: 'success',
				message: sprintf(
					/* translators: %s: comma-separated list of granted scopes */
					__(
						'Connection succeeded. Granted scopes: %s',
						'fair-payments-connector-experimental'
					),
					scopes
				),
			} );
		} catch ( err ) {
			setTestFeedback( {
				status: 'error',
				message: sprintf(
					/* translators: 1: connected site label, 2: reason the test failed */
					__(
						'Connection test failed for %1$s: %2$s',
						'fair-payments-connector-experimental'
					),
					siteLabel,
					testFailureReason( err )
				),
			} );
		}

		// The test changes the stored status either way; keep the row busy
		// until the table shows it.
		await loadSites();
		setTestingId( null );
	};

	const handleToggleEnabled = async ( site ) => {
		lastActionRef.current = { siteId: site.id, action: 'toggle' };
		setTogglingId( site.id );
		setError( null );
		setSuccess( null );
		setTestFeedback( null );

		try {
			await apiFetch( {
				path: `/fair-payments-connector/v1/admin/connected-sites/${ site.id }`,
				method: 'PUT',
				data: { enabled: ! site.enabled },
			} );
			setSuccess(
				site.enabled
					? __(
							'Connected site disabled.',
							'fair-payments-connector-experimental'
						)
					: __(
							'Connected site enabled.',
							'fair-payments-connector-experimental'
						)
			);
			loadSites();
		} catch ( err ) {
			setError(
				err.message ||
					__(
						'Failed to update the connected site.',
						'fair-payments-connector-experimental'
					)
			);
		} finally {
			setTogglingId( null );
		}
	};

	const handleOpenRemove = ( site ) => {
		lastActionRef.current = { siteId: site.id, action: 'remove' };
		removeSite.open( site );
	};

	const handleRemove = () =>
		removeSite.run(
			async ( site ) => {
				await apiFetch( {
					path: `/fair-payments-connector/v1/admin/connected-sites/${ site.id }`,
					method: 'DELETE',
				} );
				setError( null );
				setTestFeedback( null );
				setSuccess(
					sprintf(
						/* translators: %s: connected site label */
						__(
							'Connected site “%s” removed.',
							'fair-payments-connector-experimental'
						),
						site.label
					)
				);
				// Drop the row at once, also when the refresh fails.
				setSites( ( current ) =>
					current.filter( ( { id } ) => id !== site.id )
				);
				loadSites();
			},
			__(
				'The connected site could not be removed. Try again.',
				'fair-payments-connector-experimental'
			)
		);

	return (
		<div
			ref={ pageRef }
			className="wrap fair-payments-connector-connected-sites-page"
		>
			<VStack spacing={ 4 }>
				<Card>
					<CardHeader>
						<HStack justify="space-between">
							<h1>
								{ __(
									'Connected Sites',
									'fair-payments-connector-experimental'
								) }
							</h1>
							<Button
								ref={ addButtonRef }
								variant="primary"
								onClick={ handleOpenAdd }
							>
								{ __(
									'Add Site',
									'fair-payments-connector-experimental'
								) }
							</Button>
						</HStack>
					</CardHeader>
					<CardBody>
						<VStack spacing={ 4 }>
							<p style={ { color: '#666', margin: 0 } }>
								{ __(
									'Register other sites this site pulls data from. Paste a token generated on the other site’s API Tokens page.',
									'fair-payments-connector-experimental'
								) }
							</p>

							{ loadError && (
								<Notice
									status="error"
									isDismissible={ false }
									actions={ [
										{
											label: __(
												'Try again',
												'fair-payments-connector-experimental'
											),
											onClick: handleRetry,
										},
									] }
								>
									{ loadError }
								</Notice>
							) }

							{ error && (
								<Notice
									status="error"
									isDismissible
									onRemove={ () => setError( null ) }
								>
									{ error }
								</Notice>
							) }

							{ testFeedback && (
								<Notice
									status={ testFeedback.status }
									isDismissible
									onRemove={ () => setTestFeedback( null ) }
								>
									{ testFeedback.message }
								</Notice>
							) }

							{ success && (
								<Notice
									status="success"
									isDismissible
									onRemove={ () => setSuccess( null ) }
								>
									{ success }
								</Notice>
							) }

							{ loading && ! hasLoaded && (
								<div role="status">
									<Spinner />
									<p>
										{ __(
											'Loading sites…',
											'fair-payments-connector-experimental'
										) }
									</p>
								</div>
							) }

							{ hasLoaded && sites.length === 0 && (
								<p>
									{ __(
										'No connected sites yet. Add one to pull data from another site.',
										'fair-payments-connector-experimental'
									) }
								</p>
							) }

							{ sites.length > 0 && (
								<ConnectedSitesList
									sites={ sites }
									budgets={ budgets }
									isLoading={ loading }
									testingId={ testingId }
									togglingId={ togglingId }
									onTest={ handleTest }
									onEdit={ handleOpenEdit }
									onToggleEnabled={ handleToggleEnabled }
									onRemove={ handleOpenRemove }
								/>
							) }
						</VStack>
					</CardBody>
				</Card>
			</VStack>

			{ removeSite.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: connected site label */
						__(
							'Remove connected site — %s',
							'fair-payments-connector-experimental'
						),
						removeSite.target.label
					) }
					confirmLabel={ __(
						'Remove site',
						'fair-payments-connector-experimental'
					) }
					busyLabel={ __(
						'Removing…',
						'fair-payments-connector-experimental'
					) }
					isDestructive
					isBusy={ removeSite.isBusy }
					error={ removeSite.error }
					onConfirm={ handleRemove }
					onCancel={ removeSite.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: connected site base URL */
							__(
								'This site stops reading data from %s, and the token stored for it is deleted here. To add the site again you need its token.',
								'fair-payments-connector-experimental'
							),
							removeSite.target.base_url
						) }
					</p>
					<p>
						{ __(
							'Transactions already imported from it are kept. The token is not revoked on the other site; revoke it there if it should stop working.',
							'fair-payments-connector-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ isFormOpen && (
				<Modal
					title={
						editingId
							? __(
									'Edit Connected Site',
									'fair-payments-connector-experimental'
								)
							: __(
									'Add Connected Site',
									'fair-payments-connector-experimental'
								)
					}
					onRequestClose={ handleCloseForm }
					style={ { maxWidth: '500px', width: '100%' } }
				>
					<form onSubmit={ handleSave }>
						<VStack spacing={ 4 }>
							<TextControl
								label={ __(
									'Label',
									'fair-payments-connector-experimental'
								) }
								value={ label }
								onChange={ setLabel }
								help={ __(
									'A name to identify this site, e.g. acroyoga-club.es',
									'fair-payments-connector-experimental'
								) }
								required
							/>
							<TextControl
								label={ __(
									'Base URL',
									'fair-payments-connector-experimental'
								) }
								type="url"
								value={ baseUrl }
								onChange={ setBaseUrl }
								help={ __(
									'The other site’s address, e.g. https://acroyoga-club.es',
									'fair-payments-connector-experimental'
								) }
								required
							/>
							<TextControl
								label={ __(
									'Token',
									'fair-payments-connector-experimental'
								) }
								type="password"
								value={ token }
								onChange={ setToken }
								help={
									editingId
										? __(
												'Leave blank to keep the existing token.',
												'fair-payments-connector-experimental'
											)
										: __(
												'Paste the token from the other site’s API Tokens page.',
												'fair-payments-connector-experimental'
											)
								}
								required={ ! editingId }
							/>
							{ budgetsError ? (
								<p style={ { color: '#666' } }>
									{ __(
										'Budgets are unavailable right now; the site can still be saved without one.',
										'fair-payments-connector-experimental'
									) }
								</p>
							) : (
								<SelectControl
									label={ __(
										'Budget',
										'fair-payments-connector-experimental'
									) }
									value={ budgetId }
									options={ [
										{
											label: __(
												'No budget',
												'fair-payments-connector-experimental'
											),
											value: '',
										},
										// An archived budget is offered only to
										// the site still saved with it.
										...budgets
											.filter(
												( budget ) =>
													budget.is_active !==
														false ||
													budget.id === savedBudgetId
											)
											.map( ( budget ) => ( {
												label: budgetLabel( budget ),
												value: String( budget.id ),
											} ) ),
									] }
									onChange={ setBudgetId }
									help={ __(
										'Reconciliation proposes this budget for transactions imported from this site.',
										'fair-payments-connector-experimental'
									) }
									__nextHasNoMarginBottom
								/>
							) }
							<HStack justify="flex-end" spacing={ 2 }>
								<Button
									variant="tertiary"
									onClick={ handleCloseForm }
									disabled={ isSaving }
								>
									{ __(
										'Cancel',
										'fair-payments-connector-experimental'
									) }
								</Button>
								<Button
									variant="primary"
									type="submit"
									isBusy={ isSaving }
									disabled={
										isSaving ||
										! label ||
										! baseUrl ||
										( ! editingId && ! token )
									}
								>
									{ editingId
										? __(
												'Save',
												'fair-payments-connector-experimental'
											)
										: __(
												'Add Site',
												'fair-payments-connector-experimental'
											) }
								</Button>
							</HStack>
						</VStack>
					</form>
				</Modal>
			) }
		</div>
	);
};

export default ConnectedSitesApp;
