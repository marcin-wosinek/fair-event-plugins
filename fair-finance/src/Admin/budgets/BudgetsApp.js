/**
 * WordPress dependencies
 */
import { useState, useEffect, useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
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
	TextareaControl,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import ArchiveBudgetModal from './ArchiveBudgetModal.js';
import ArchivedBudgetsRow from './ArchivedBudgetsRow.js';
import BudgetRow from './BudgetRow.js';
import { isArchived } from '../components/budgetChoices.js';
import { formatAmount as formatMoney } from '../entries/entryDisplay.js';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const ARCHIVED_ROWS_ID = 'fair-finance-archived-budgets';

/** Add up budgets' statistics, rounded to cents to drop float residue. */
const sumStats = ( list ) => {
	const sum = ( key ) =>
		Math.round(
			list.reduce( ( total, item ) => total + ( item[ key ] || 0 ), 0 ) *
				100
		) / 100 || 0;
	return {
		balance: sum( 'balance' ),
		total_income: sum( 'total_income' ),
		total_cost: sum( 'total_cost' ),
	};
};

const BudgetsApp = () => {
	const [ budgets, setBudgets ] = useState( [] );
	const [ stats, setStats ] = useState( {} );
	const [ loading, setLoading ] = useState( true );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ isFormOpen, setIsFormOpen ] = useState( false );
	const [ editingBudget, setEditingBudget ] = useState( null );
	const [ formData, setFormData ] = useState( {
		name: '',
		description: '',
	} );
	const [ isSaving, setIsSaving ] = useState( false );
	const deleteBudget = useConfirmAction();
	const archiveBudget = useConfirmAction();
	// Balance shown in the archive dialog; the server refuses any other.
	const [ archiveBalance, setArchiveBalance ] = useState( 0 );
	const [ reactivatingId, setReactivatingId ] = useState( null );
	const reactivating = useRef( false );
	const [ showArchived, setShowArchived ] = useState( false );
	const tableRef = useRef( null );
	const archivedToggle = useRef( null );
	// Budget that is moving between the groups, which remounts its row.
	const movedBudget = useRef( null );

	useEffect( () => {
		loadData();
	}, [] );

	// Keep keyboard users in the table when the row they acted on moves.
	useEffect( () => {
		const moved = movedBudget.current;
		const current = budgets.find( ( { id } ) => id === moved?.id );
		if (
			! current ||
			archiveBudget.target ||
			isArchived( current ) !== moved.archived
		) {
			return;
		}
		movedBudget.current = null;
		const { activeElement, body } = document;
		if ( activeElement && activeElement !== body ) {
			return;
		}
		const next = moved.archived
			? archivedToggle.current
			: tableRef.current?.querySelector(
					`tr[data-budget-id="${ moved.id }"] button[aria-haspopup]`
				);
		next?.focus();
	}, [ budgets, archiveBudget.target ] );

	const loadData = async ( { quiet = false } = {} ) => {
		if ( ! quiet ) {
			setLoading( true );
		}
		setError( null );

		try {
			const [ budgetsData, statsData ] = await Promise.all( [
				apiFetch( { path: '/fair-finance/v1/budgets' } ),
				apiFetch( { path: '/fair-finance/v1/budgets/stats' } ),
			] );
			setBudgets( budgetsData );
			setStats( statsData );
			// A group that comes back later starts collapsed again.
			if ( ! budgetsData.some( isArchived ) ) {
				setShowArchived( false );
			}
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to load budgets.', 'fair-finance' )
			);
		} finally {
			setLoading( false );
		}
	};

	const handleCreate = () => {
		setEditingBudget( null );
		setFormData( {
			name: '',
			description: '',
		} );
		setIsFormOpen( true );
	};

	const handleEdit = ( budget ) => {
		setEditingBudget( budget );
		setFormData( {
			name: budget.name,
			description: budget.description || '',
		} );
		setIsFormOpen( true );
	};

	const handleDelete = () =>
		deleteBudget.run(
			async ( budget ) => {
				await apiFetch( {
					path: `/fair-finance/v1/budgets/${ budget.id }`,
					method: 'DELETE',
				} );
				setError( null );
				setSuccess(
					sprintf(
						/* translators: %s: budget name */
						__( 'Budget “%s” deleted.', 'fair-finance' ),
						budget.name
					)
				);
				loadData();
			},
			__( 'The budget could not be deleted. Try again.', 'fair-finance' )
		);

	const handleArchiveOpen = ( budget ) => {
		setArchiveBalance( getBudgetStats( budget.id ).balance );
		archiveBudget.open( budget );
	};

	const handleArchive = ( target ) =>
		archiveBudget.run(
			async ( budget ) => {
				try {
					await apiFetch( {
						path: `/fair-finance/v1/budgets/${ budget.id }/archive`,
						method: 'POST',
						data: {
							balance: archiveBalance,
							target_budget_id: target ? target.id : null,
						},
					} );
				} catch ( err ) {
					// Show the current balance and wait for a new confirmation.
					if ( typeof err?.data?.balance === 'number' ) {
						setArchiveBalance( err.data.balance );
					}
					// Another administrator may have changed the budgets.
					if ( err?.data?.status < 500 ) {
						void loadData( { quiet: true } );
					}
					throw err;
				}
				movedBudget.current = { id: budget.id, archived: true };
				setSuccess(
					target
						? sprintf(
								/* translators: 1: archived budget name, 2: amount of money, 3: name of the budget it was exchanged with */
								__(
									'Budget “%1$s” archived. Its balance of %2$s was transferred to “%3$s”.',
									'fair-finance'
								),
								budget.name,
								formatAmount( archiveBalance ),
								target.name
							)
						: sprintf(
								/* translators: %s: budget name */
								__( 'Budget “%s” archived.', 'fair-finance' ),
								budget.name
							)
				);
				void loadData( { quiet: true } );
			},
			__( 'The budget could not be archived. Try again.', 'fair-finance' )
		);

	const handleReactivate = async ( budget ) => {
		if ( reactivating.current ) {
			return;
		}
		reactivating.current = true;
		setReactivatingId( budget.id );
		setError( null );
		setSuccess( null );

		try {
			await apiFetch( {
				path: `/fair-finance/v1/budgets/${ budget.id }/reactivate`,
				method: 'POST',
			} );
			movedBudget.current = { id: budget.id, archived: false };
			setSuccess(
				sprintf(
					/* translators: %s: budget name */
					__( 'Budget “%s” reactivated.', 'fair-finance' ),
					budget.name
				)
			);
			await loadData( { quiet: true } );
		} catch ( err ) {
			setError(
				err.message ||
					__(
						'The budget could not be reactivated. Try again.',
						'fair-finance'
					)
			);
		} finally {
			reactivating.current = false;
			setReactivatingId( null );
		}
	};

	const handleFormSubmit = async ( e ) => {
		e.preventDefault();
		setIsSaving( true );
		setError( null );

		try {
			if ( editingBudget ) {
				await apiFetch( {
					path: `/fair-finance/v1/budgets/${ editingBudget.id }`,
					method: 'PUT',
					data: formData,
				} );
				setSuccess(
					__( 'Budget updated successfully.', 'fair-finance' )
				);
			} else {
				await apiFetch( {
					path: '/fair-finance/v1/budgets',
					method: 'POST',
					data: formData,
				} );
				setSuccess(
					__( 'Budget created successfully.', 'fair-finance' )
				);
			}
			setIsFormOpen( false );
			setEditingBudget( null );
			loadData();
		} catch ( err ) {
			setError(
				err.message ||
					( editingBudget
						? __( 'Failed to update budget.', 'fair-finance' )
						: __( 'Failed to create budget.', 'fair-finance' ) )
			);
		} finally {
			setIsSaving( false );
		}
	};

	const handleFormCancel = () => {
		setIsFormOpen( false );
		setEditingBudget( null );
	};

	const formatAmount = ( amount ) => {
		return formatMoney( amount || 0 );
	};

	const getBudgetStats = ( budgetId ) => {
		return (
			stats[ budgetId ] || {
				total_cost: 0,
				total_income: 0,
				balance: 0,
				total_count: 0,
			}
		);
	};

	// The API's order by name is kept within each group.
	const activeBudgets = budgets.filter(
		( budget ) => ! isArchived( budget )
	);
	const archivedBudgets = budgets.filter( isArchived );

	const renderBudgetRow = ( budget ) => (
		<BudgetRow
			key={ budget.id }
			budget={ budget }
			stats={ getBudgetStats( budget.id ) }
			reactivatingId={ reactivatingId }
			onEdit={ handleEdit }
			onArchive={ handleArchiveOpen }
			onReactivate={ handleReactivate }
			onDelete={ deleteBudget.open }
		/>
	);

	const unbudgeted = stats.unbudgeted || {
		total_cost: 0,
		total_income: 0,
		balance: 0,
		cost_count: 0,
		income_count: 0,
		total_count: 0,
	};

	const getTotalBalance = () => {
		let total = unbudgeted.balance || 0;
		budgets.forEach( ( budget ) => {
			const budgetStats = getBudgetStats( budget.id );
			total += budgetStats.balance || 0;
		} );
		return total;
	};

	return (
		<div className="wrap fair-finance-budgets-page">
			{ /*
			 * Anchor for WordPress admin notices. Core's common.js inserts
			 * .notice elements right after `.wp-header-end` (or, lacking it,
			 * after the first h1 — which here is buried in the card header,
			 * making notices overlap it). Keeping this marker at the top of
			 * the wrap pins notices to the top of the page.
			 */ }
			<hr className="wp-header-end" />
			<VStack spacing={ 4 }>
				{ /* Unbudgeted Summary */ }
				<Card>
					<CardBody>
						<HStack justify="space-around">
							<div style={ { textAlign: 'center' } }>
								<div
									style={ {
										fontSize: '24px',
										fontWeight: 'bold',
										color: '#d63638',
									} }
								>
									{ formatAmount( unbudgeted.total_cost ) }
								</div>
								<div style={ { color: '#666' } }>
									{ __( 'Unbudgeted Costs', 'fair-finance' ) }{ ' ' }
									({ unbudgeted.cost_count || 0 })
								</div>
							</div>
							<div style={ { textAlign: 'center' } }>
								<div
									style={ {
										fontSize: '24px',
										fontWeight: 'bold',
										color: '#007017',
									} }
								>
									{ formatAmount( unbudgeted.total_income ) }
								</div>
								<div style={ { color: '#666' } }>
									{ __(
										'Unbudgeted Income',
										'fair-finance'
									) }{ ' ' }
									({ unbudgeted.income_count || 0 })
								</div>
							</div>
						</HStack>
					</CardBody>
				</Card>

				{ /* Budgets List */ }
				<Card>
					<CardHeader>
						<HStack justify="space-between">
							<h1>
								{ __( 'Budget Categories', 'fair-finance' ) }
							</h1>
							<Button variant="primary" onClick={ handleCreate }>
								{ __( 'Add New Budget', 'fair-finance' ) }
							</Button>
						</HStack>
					</CardHeader>
					<CardBody>
						<VStack spacing={ 4 }>
							{ error && (
								<Notice
									status="error"
									isDismissible
									onRemove={ () => setError( null ) }
								>
									{ error }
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

							{ loading && (
								<div className="budgets-loading">
									<Spinner />
									<p>
										{ __(
											'Loading budgets...',
											'fair-finance'
										) }
									</p>
								</div>
							) }

							{ ! loading && budgets.length === 0 && (
								<div className="budgets-empty">
									<p>
										{ __(
											'No budget categories found. Create your first budget category to organize your costs and income.',
											'fair-finance'
										) }
									</p>
								</div>
							) }

							{ ! loading && (
								<table
									ref={ tableRef }
									className="wp-list-table widefat fixed striped"
								>
									<thead>
										<tr>
											<th>
												{ __( 'Name', 'fair-finance' ) }
											</th>
											<th>
												{ __(
													'Description',
													'fair-finance'
												) }
											</th>
											<th style={ { width: '150px' } }>
												{ __(
													'Balance',
													'fair-finance'
												) }
											</th>
											<th className="fair-finance-budgets-actions-column">
												{ __(
													'Actions',
													'fair-finance'
												) }
											</th>
										</tr>
									</thead>
									<tbody>
										{ activeBudgets.map( renderBudgetRow ) }
										{ /* Unbudgeted row */ }
										<tr>
											<td
												data-label={ __(
													'Name',
													'fair-finance'
												) }
											>
												<em>
													{ __(
														'Unbudgeted',
														'fair-finance'
													) }
												</em>
											</td>
											<td
												data-label={ __(
													'Description',
													'fair-finance'
												) }
											>
												<em>
													{ __(
														'Entries without a budget category',
														'fair-finance'
													) }
												</em>
											</td>
											<td
												data-label={ __(
													'Balance',
													'fair-finance'
												) }
											>
												<span
													style={ {
														color:
															unbudgeted.balance >=
															0
																? '#007017'
																: '#d63638',
														fontWeight: 'bold',
													} }
												>
													{ formatAmount(
														unbudgeted.balance
													) }
												</span>
											</td>
											<td
												data-label={ __(
													'Actions',
													'fair-finance'
												) }
											>
												<Button
													variant="secondary"
													size="small"
													href="admin.php?page=fair-finance-entries&budget_id=none"
												>
													{ __(
														'View',
														'fair-finance'
													) }
												</Button>
											</td>
										</tr>
										{ archivedBudgets.length > 0 && (
											<ArchivedBudgetsRow
												count={ archivedBudgets.length }
												stats={ sumStats(
													archivedBudgets.map(
														( { id } ) =>
															getBudgetStats( id )
													)
												) }
												isOpen={ showArchived }
												onToggle={ () =>
													setShowArchived(
														! showArchived
													)
												}
												controls={ ARCHIVED_ROWS_ID }
												toggleRef={ archivedToggle }
											/>
										) }
									</tbody>
									{ showArchived &&
										archivedBudgets.length > 0 && (
											<tbody id={ ARCHIVED_ROWS_ID }>
												{ archivedBudgets.map(
													renderBudgetRow
												) }
											</tbody>
										) }
									<tfoot>
										<tr
											style={ {
												backgroundColor: '#f0f0f1',
												fontWeight: 'bold',
											} }
										>
											<td colSpan={ 2 }>
												{ __(
													'Total',
													'fair-finance'
												) }
											</td>
											<td
												data-label={ __(
													'Total',
													'fair-finance'
												) }
											>
												<span
													style={ {
														color:
															getTotalBalance() >=
															0
																? '#007017'
																: '#d63638',
														fontWeight: 'bold',
													} }
												>
													{ formatAmount(
														getTotalBalance()
													) }
												</span>
											</td>
											<td></td>
										</tr>
									</tfoot>
								</table>
							) }
						</VStack>
					</CardBody>
				</Card>
			</VStack>

			{ archiveBudget.target && (
				<ArchiveBudgetModal
					budget={ archiveBudget.target }
					balance={ archiveBalance }
					budgets={ budgets }
					isBusy={ archiveBudget.isBusy }
					error={ archiveBudget.error }
					onConfirm={ handleArchive }
					onCancel={ archiveBudget.close }
				/>
			) }

			{ deleteBudget.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: budget name */
						__( 'Delete budget — %s', 'fair-finance' ),
						deleteBudget.target.name
					) }
					confirmLabel={ __( 'Delete budget', 'fair-finance' ) }
					busyLabel={ __( 'Deleting…', 'fair-finance' ) }
					isDestructive
					isBusy={ deleteBudget.isBusy }
					error={ deleteBudget.error }
					onConfirm={ handleDelete }
					onCancel={ deleteBudget.close }
				>
					<p>
						{ sprintf(
							/* translators: %d: number of financial entries in the budget */
							_n(
								'Its %d financial entry is kept and moves to Unbudgeted.',
								'Its %d financial entries are kept and move to Unbudgeted.',
								getBudgetStats( deleteBudget.target.id )
									.total_count,
								'fair-finance'
							),
							getBudgetStats( deleteBudget.target.id ).total_count
						) }
					</p>
					<p>
						{ __(
							'Connected sites linked to this budget lose that link. Deleting the budget cannot be undone.',
							'fair-finance'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ isFormOpen && (
				<Modal
					title={
						editingBudget
							? __( 'Edit Budget', 'fair-finance' )
							: __( 'Add New Budget', 'fair-finance' )
					}
					onRequestClose={ handleFormCancel }
					style={ { maxWidth: '500px', width: '100%' } }
				>
					<form onSubmit={ handleFormSubmit }>
						<VStack spacing={ 4 }>
							<TextControl
								label={ __( 'Name', 'fair-finance' ) }
								value={ formData.name }
								onChange={ ( value ) =>
									setFormData( { ...formData, name: value } )
								}
								required
							/>
							<TextareaControl
								label={ __( 'Description', 'fair-finance' ) }
								value={ formData.description }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										description: value,
									} )
								}
								help={ __(
									'Optional description for this budget category',
									'fair-finance'
								) }
							/>
							<HStack justify="flex-end" spacing={ 2 }>
								<Button
									variant="tertiary"
									onClick={ handleFormCancel }
									disabled={ isSaving }
								>
									{ __( 'Cancel', 'fair-finance' ) }
								</Button>
								<Button
									variant="primary"
									type="submit"
									isBusy={ isSaving }
									disabled={ isSaving || ! formData.name }
								>
									{ editingBudget
										? __( 'Update Budget', 'fair-finance' )
										: __(
												'Create Budget',
												'fair-finance'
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

export default BudgetsApp;
