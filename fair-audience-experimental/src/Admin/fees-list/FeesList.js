import { __, _n, sprintf } from '@wordpress/i18n';
import { useState, useEffect, useCallback, useMemo } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Card,
	CardBody,
	Modal,
	Notice,
	TextControl,
	TextareaControl,
	SelectControl,
} from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';
import { Tooltip } from '@wordpress/ui';
import useBudgets from '../components/useBudgets.js';
import BudgetLoadStatus from '../components/BudgetLoadStatus.js';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	sort: {
		field: 'created_at',
		direction: 'desc',
	},
	search: '',
	filters: [],
	fields: [
		'name',
		'group_name',
		'budget_name',
		'amount',
		'due_date',
		'status',
		'pending_count',
		'paid_count',
	],
};

const DEFAULT_LAYOUTS = {
	table: {},
};

export default function FeesList() {
	const [ fees, setFees ] = useState( [] );
	const [ totalItems, setTotalItems ] = useState( 0 );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ view, setView ] = useState( DEFAULT_VIEW );

	// Create modal state.
	const [ isCreateModalOpen, setIsCreateModalOpen ] = useState( false );
	const [ feeName, setFeeName ] = useState( '' );
	const [ feeDescription, setFeeDescription ] = useState( '' );
	const [ feeGroupId, setFeeGroupId ] = useState( '' );
	const [ feeAmount, setFeeAmount ] = useState( '' );
	const [ feeDueDate, setFeeDueDate ] = useState( '' );
	const [ feeBudgetId, setFeeBudgetId ] = useState( '' );
	const [ isSaving, setIsSaving ] = useState( false );
	// Error of the last create or update, shown in its open dialog.
	const [ saveError, setSaveError ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const deleteFee = useConfirmAction();

	// Edit modal state.
	const [ isEditModalOpen, setIsEditModalOpen ] = useState( false );
	const [ editingFee, setEditingFee ] = useState( null );
	const [ editBudgetId, setEditBudgetId ] = useState( '' );

	// Groups for select.
	const [ groups, setGroups ] = useState( [] );

	// Budgets for select, reloaded each time either modal opens.
	const {
		status: budgetsStatus,
		budgets,
		activeBudgets,
		load: loadBudgets,
	} = useBudgets();
	// Fair Finance is not active: the budget controls are left out entirely.
	const budgetsUnavailable = budgetsStatus === 'unavailable';

	// Define fields configuration for DataViews.
	const fields = useMemo(
		() => [
			{
				id: 'name',
				label: __( 'Name', 'fair-audience-experimental' ),
				render: ( { item } ) => (
					<a
						href={ `admin.php?page=fair-audience-fee-detail&fee_id=${ item.id }` }
					>
						{ item.name }
					</a>
				),
				enableSorting: true,
				enableHiding: false,
			},
			{
				id: 'group_name',
				label: __( 'Group', 'fair-audience-experimental' ),
				render: ( { item } ) => item.group_name || '—',
				enableSorting: false,
			},
			{
				id: 'budget_name',
				label: __( 'Budget', 'fair-audience-experimental' ),
				render: ( { item } ) => item.budget_name || '—',
				enableSorting: false,
			},
			{
				id: 'amount',
				label: __( 'Amount', 'fair-audience-experimental' ),
				render: ( { item } ) => {
					const amountText = `${ Number.parseFloat(
						item.amount
					).toFixed( 2 ) } ${ item.currency }`;
					const memberCount =
						Number.parseInt( item.member_count ) || 0;
					if ( memberCount > 0 ) {
						const totalAmount = (
							Number.parseFloat( item.amount ) * memberCount
						).toFixed( 2 );
						const tooltipText = `${ Number.parseFloat(
							item.amount
						).toFixed( 2 ) } ${
							item.currency
						} x ${ memberCount } members = ${ totalAmount } ${
							item.currency
						}`;
						return (
							<Tooltip.Root>
								<Tooltip.Trigger
									render={ <span>{ amountText }</span> }
								/>
								<Tooltip.Popup>{ tooltipText }</Tooltip.Popup>
							</Tooltip.Root>
						);
					}
					return amountText;
				},
				enableSorting: true,
				getValue: ( { item } ) => Number.parseFloat( item.amount ),
			},
			{
				id: 'due_date',
				label: __( 'Due Date', 'fair-audience-experimental' ),
				render: ( { item } ) => item.due_date || '—',
				enableSorting: true,
			},
			{
				id: 'status',
				label: __( 'Status', 'fair-audience-experimental' ),
				render: ( { item } ) => {
					const colors = {
						draft: '#888',
						active: '#00a32a',
						closed: '#d63638',
					};
					return (
						<span
							style={ { color: colors[ item.status ] || '#333' } }
						>
							{ item.status }
						</span>
					);
				},
				enableSorting: true,
			},
			{
				id: 'pending_count',
				label: __( 'Pending', 'fair-audience-experimental' ),
				render: ( { item } ) => (
					<div style={ { textAlign: 'right' } }>
						{ item.pending_count }
					</div>
				),
				enableSorting: false,
				getValue: ( { item } ) => Number.parseInt( item.pending_count ),
			},
			{
				id: 'paid_count',
				label: __( 'Paid', 'fair-audience-experimental' ),
				render: ( { item } ) => (
					<div style={ { textAlign: 'right' } }>
						{ item.paid_count }
					</div>
				),
				enableSorting: false,
				getValue: ( { item } ) => Number.parseInt( item.paid_count ),
			},
		],
		[]
	);

	// Convert view state to API query params.
	const queryArgs = useMemo( () => {
		const params = new URLSearchParams();

		if ( view.sort?.field ) {
			params.append( 'orderby', view.sort.field );
			params.append( 'order', view.sort.direction || 'desc' );
		}

		return params.toString();
	}, [ view ] );

	const loadFees = useCallback( () => {
		setIsLoading( true );

		const path = `/fair-audience/v1/fees${
			queryArgs ? '?' + queryArgs : ''
		}`;

		apiFetch( { path, parse: false } )
			.then( ( response ) => {
				const total = Number.parseInt(
					response.headers.get( 'X-WP-Total' ) || '0',
					10
				);
				setTotalItems( total );
				return response.json();
			} )
			.then( ( data ) => {
				setFees( data );
				setIsLoading( false );
			} )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading fees:', err );
				setIsLoading( false );
			} );
	}, [ queryArgs ] );

	const loadGroups = useCallback( () => {
		apiFetch( { path: '/fair-audience/v1/groups' } )
			.then( ( data ) => {
				setGroups( data );
			} )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading groups:', err );
			} );
	}, [] );

	useEffect( () => {
		loadFees();
	}, [ loadFees ] );

	useEffect( () => {
		loadGroups();
	}, [ loadGroups ] );

	// Open create modal.
	const openCreateModal = () => {
		setFeeName( '' );
		setFeeDescription( '' );
		setFeeGroupId( '' );
		setFeeAmount( '' );
		setFeeDueDate( '' );
		setFeeBudgetId( '' );
		setSaveError( null );
		setIsCreateModalOpen( true );
		loadBudgets();
	};

	// Handle create fee.
	const handleCreateFee = () => {
		if ( ! feeName.trim() || ! feeGroupId || ! feeAmount ) {
			return;
		}

		setIsSaving( true );
		setSaveError( null );

		apiFetch( {
			path: '/fair-audience/v1/fees',
			method: 'POST',
			data: {
				name: feeName.trim(),
				description: feeDescription.trim(),
				group_id: Number.parseInt( feeGroupId ),
				amount: Number.parseFloat( feeAmount ),
				due_date: feeDueDate || null,
				budget_id: selectedBudgetId
					? Number.parseInt( selectedBudgetId, 10 )
					: null,
			},
		} )
			.then( () => {
				setIsCreateModalOpen( false );
				loadFees();
			} )
			.catch( ( err ) => {
				setSaveError(
					err.message ||
						__(
							'The fee could not be created. Try again.',
							'fair-audience-experimental'
						)
				);
			} )
			.finally( () => {
				setIsSaving( false );
			} );
	};

	// Open edit modal.
	const openEditModal = ( fee ) => {
		setEditingFee( fee );
		setFeeName( fee.name );
		setFeeDescription( fee.description || '' );
		setFeeDueDate( fee.due_date || '' );
		setEditBudgetId( fee.budget_id ? String( fee.budget_id ) : '' );
		setSaveError( null );
		setIsEditModalOpen( true );
		loadBudgets();
	};

	// Handle update fee.
	const handleUpdateFee = () => {
		if ( ! feeName.trim() || ! editingFee || isSaving ) {
			return;
		}

		setIsSaving( true );
		setSaveError( null );

		const data = {
			name: feeName.trim(),
			description: feeDescription.trim(),
			due_date: feeDueDate || null,
			status: editingFee.status,
		};
		// Left out unless changed, so the fee keeps the budget it has.
		if ( editBudgetChanged ) {
			data.budget_id = selectedEditBudgetId
				? Number.parseInt( selectedEditBudgetId, 10 )
				: null;
		}

		apiFetch( {
			path: `/fair-audience/v1/fees/${ editingFee.id }`,
			method: 'PUT',
			data,
		} )
			.then( () => {
				setIsEditModalOpen( false );
				setEditingFee( null );
				loadFees();
			} )
			.catch( ( err ) => {
				setSaveError(
					err.message ||
						__(
							'The fee could not be updated. Try again.',
							'fair-audience-experimental'
						)
				);
			} )
			.finally( () => {
				setIsSaving( false );
			} );
	};

	// Handle delete fee.
	const handleDeleteFee = () =>
		deleteFee.run(
			async ( fee ) => {
				await apiFetch( {
					path: `/fair-audience/v1/fees/${ fee.id }`,
					method: 'DELETE',
				} );
				setNotice(
					sprintf(
						/* translators: %s: fee name */
						__( 'Fee “%s” deleted.', 'fair-audience-experimental' ),
						fee.name
					)
				);
				loadFees();
			},
			__(
				'The fee could not be deleted. Try again.',
				'fair-audience-experimental'
			)
		);

	// Define actions for DataViews.
	const actions = useMemo(
		() => [
			{
				id: 'view-details',
				label: __( 'View Details', 'fair-audience-experimental' ),
				icon: 'visibility',
				callback: ( [ item ] ) => {
					window.location.href = `admin.php?page=fair-audience-fee-detail&fee_id=${ item.id }`;
				},
				supportsBulk: false,
			},
			{
				id: 'edit',
				label: __( 'Edit', 'fair-audience-experimental' ),
				icon: 'edit',
				callback: ( [ item ] ) => openEditModal( item ),
				supportsBulk: false,
			},
			{
				id: 'delete',
				label: __( 'Delete', 'fair-audience-experimental' ),
				icon: 'trash',
				callback: ( [ item ] ) => {
					setNotice( null );
					deleteFee.open( item );
				},
				supportsBulk: false,
			},
		],
		[]
	);

	const paginationInfo = useMemo(
		() => ( {
			totalItems,
			totalPages: 1,
		} ),
		[ totalItems ]
	);

	const groupOptions = [
		{
			label: __( 'Select a group...', 'fair-audience-experimental' ),
			value: '',
		},
		...groups.map( ( g ) => ( { label: g.name, value: String( g.id ) } ) ),
	];

	const budgetOptions = [
		{
			label: __( '-- No Budget --', 'fair-audience-experimental' ),
			value: '',
		},
		...activeBudgets.map( ( b ) => ( {
			label: b.name,
			value: String( b.id ),
		} ) ),
	];

	// A budget counts as selected only while it is in the loaded list.
	const selectedBudgetId = activeBudgets.some(
		( b ) => String( b.id ) === feeBudgetId
	)
		? feeBudgetId
		: '';

	// The budget the edited fee is saved with stays in the list whatever the
	// load returned, so it is never cleared just by opening the dialog.
	const savedBudgetId = editingFee?.budget_id
		? String( editingFee.budget_id )
		: '';
	const savedBudgetMissing =
		savedBudgetId !== '' &&
		! activeBudgets.some( ( b ) => String( b.id ) === savedBudgetId );
	// Missing because it is archived, rather than deleted or not loaded.
	const savedArchivedBudget = savedBudgetMissing
		? budgets.find( ( b ) => String( b.id ) === savedBudgetId )
		: undefined;
	const editBudgetOptions = savedBudgetMissing
		? [
				...budgetOptions,
				{
					label: savedArchivedBudget
						? sprintf(
								/* translators: %s: budget name */
								__(
									'%s (archived)',
									'fair-audience-experimental'
								),
								savedArchivedBudget.name
							)
						: editingFee.budget_name ||
							sprintf(
								/* translators: %d: budget ID */
								__(
									'Budget #%d',
									'fair-audience-experimental'
								),
								editingFee.budget_id
							),
					value: savedBudgetId,
				},
			]
		: budgetOptions;
	const selectedEditBudgetId = editBudgetOptions.some(
		( option ) => option.value === editBudgetId
	)
		? editBudgetId
		: savedBudgetId;
	const editBudgetChanged =
		! budgetsUnavailable && selectedEditBudgetId !== savedBudgetId;

	return (
		<div className="wrap">
			<h1>{ __( 'Membership Fees', 'fair-audience-experimental' ) }</h1>

			{ notice && (
				<Notice status="success" onRemove={ () => setNotice( null ) }>
					{ notice }
				</Notice>
			) }

			{ deleteFee.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: fee name */
						__( 'Delete fee — %s', 'fair-audience-experimental' ),
						deleteFee.target.name
					) }
					confirmLabel={ __(
						'Delete fee',
						'fair-audience-experimental'
					) }
					busyLabel={ __(
						'Deleting…',
						'fair-audience-experimental'
					) }
					isDestructive
					isBusy={ deleteFee.isBusy }
					error={ deleteFee.error }
					onConfirm={ handleDeleteFee }
					onCancel={ deleteFee.close }
				>
					<p>
						{ sprintf(
							/* translators: 1: amount with currency, 2: group name */
							__(
								'%1$s per member of %2$s.',
								'fair-audience-experimental'
							),
							`${ Number.parseFloat(
								deleteFee.target.amount
							).toFixed( 2 ) } ${ deleteFee.target.currency }`,
							deleteFee.target.group_name || '—'
						) }
					</p>
					<p>
						{ sprintf(
							/* translators: %d: number of members with a payment record */
							_n(
								'This also deletes the payment record of its %d member, including its paid status and change history.',
								'This also deletes the payment records of its %d members, including their paid status and change history.',
								Number.parseInt(
									deleteFee.target.member_count
								) || 0,
								'fair-audience-experimental'
							),
							Number.parseInt( deleteFee.target.member_count ) ||
								0
						) }
					</p>
					{ Number.parseInt( deleteFee.target.paid_count ) > 0 && (
						<p>
							{ sprintf(
								/* translators: %d: number of payment records marked paid */
								_n(
									'%d of them is marked paid.',
									'%d of them are marked paid.',
									Number.parseInt(
										deleteFee.target.paid_count
									),
									'fair-audience-experimental'
								),
								Number.parseInt( deleteFee.target.paid_count )
							) }
						</p>
					) }
					<p>
						{ __(
							'Payments already received are not refunded, and their transactions stay in Payments. This cannot be undone.',
							'fair-audience-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			<Card>
				<CardBody>
					<div style={ { marginBottom: '16px' } }>
						<Button variant="primary" onClick={ openCreateModal }>
							{ __( 'Create Fee', 'fair-audience-experimental' ) }
						</Button>
					</div>

					<DataViews
						data={ fees }
						fields={ fields }
						view={ view }
						onChangeView={ setView }
						actions={ actions }
						paginationInfo={ paginationInfo }
						defaultLayouts={ DEFAULT_LAYOUTS }
						isLoading={ isLoading }
						getItemId={ ( item ) => item.id }
					/>
				</CardBody>
			</Card>

			{ /* Create Fee Modal */ }
			{ isCreateModalOpen && (
				<Modal
					title={ __( 'Create Fee', 'fair-audience-experimental' ) }
					onRequestClose={ () => setIsCreateModalOpen( false ) }
					style={ { maxWidth: '500px', width: '100%' } }
				>
					<TextControl
						label={ __( 'Name', 'fair-audience-experimental' ) }
						value={ feeName }
						onChange={ setFeeName }
						placeholder={ __(
							'Enter fee name...',
							'fair-audience-experimental'
						) }
					/>

					<TextareaControl
						label={ __(
							'Description',
							'fair-audience-experimental'
						) }
						value={ feeDescription }
						onChange={ setFeeDescription }
						placeholder={ __(
							'Enter description (optional)...',
							'fair-audience-experimental'
						) }
					/>

					<SelectControl
						label={ __( 'Group', 'fair-audience-experimental' ) }
						value={ feeGroupId }
						options={ groupOptions }
						onChange={ setFeeGroupId }
					/>

					<TextControl
						label={ __( 'Amount', 'fair-audience-experimental' ) }
						type="number"
						value={ feeAmount }
						onChange={ setFeeAmount }
						min="0"
						step="0.01"
						placeholder="0.00"
					/>

					<TextControl
						label={ __( 'Due Date', 'fair-audience-experimental' ) }
						type="date"
						value={ feeDueDate }
						onChange={ setFeeDueDate }
					/>

					{ ! budgetsUnavailable && (
						<>
							<SelectControl
								label={ __(
									'Budget',
									'fair-audience-experimental'
								) }
								value={ selectedBudgetId }
								options={ budgetOptions }
								onChange={ setFeeBudgetId }
								disabled={ budgetsStatus === 'loading' }
								help={ __(
									'Optionally link to a budget for financial tracking.',
									'fair-audience-experimental'
								) }
							/>

							<BudgetLoadStatus
								status={ budgetsStatus }
								budgets={ activeBudgets }
								onRetry={ loadBudgets }
								failureMessage={ __(
									'You can still create this fee without a budget.',
									'fair-audience-experimental'
								) }
								emptyMessage={ __(
									'There are no active budgets. Add or reactivate one in Fair Finance to link fees to it.',
									'fair-audience-experimental'
								) }
							/>
						</>
					) }

					{ saveError && (
						<Notice status="error" isDismissible={ false }>
							{ saveError }
						</Notice>
					) }

					<div
						style={ {
							display: 'flex',
							justifyContent: 'flex-end',
							gap: '8px',
							marginTop: '16px',
						} }
					>
						<Button
							variant="secondary"
							onClick={ () => setIsCreateModalOpen( false ) }
						>
							{ __( 'Cancel', 'fair-audience-experimental' ) }
						</Button>
						<Button
							variant="primary"
							onClick={ handleCreateFee }
							disabled={
								! feeName.trim() ||
								! feeGroupId ||
								! feeAmount ||
								isSaving
							}
							isBusy={ isSaving }
						>
							{ __( 'Create', 'fair-audience-experimental' ) }
						</Button>
					</div>
				</Modal>
			) }

			{ /* Edit Fee Modal */ }
			{ isEditModalOpen && editingFee && (
				<Modal
					title={ __( 'Edit Fee', 'fair-audience-experimental' ) }
					onRequestClose={ () => {
						setIsEditModalOpen( false );
						setEditingFee( null );
					} }
					style={ { maxWidth: '500px', width: '100%' } }
				>
					<TextControl
						label={ __( 'Name', 'fair-audience-experimental' ) }
						value={ feeName }
						onChange={ setFeeName }
					/>

					<TextareaControl
						label={ __(
							'Description',
							'fair-audience-experimental'
						) }
						value={ feeDescription }
						onChange={ setFeeDescription }
					/>

					<TextControl
						label={ __( 'Due Date', 'fair-audience-experimental' ) }
						type="date"
						value={ feeDueDate }
						onChange={ setFeeDueDate }
					/>

					<SelectControl
						label={ __( 'Status', 'fair-audience-experimental' ) }
						value={ editingFee.status }
						options={ [
							{
								label: __(
									'Draft',
									'fair-audience-experimental'
								),
								value: 'draft',
							},
							{
								label: __(
									'Active',
									'fair-audience-experimental'
								),
								value: 'active',
							},
							{
								label: __(
									'Closed',
									'fair-audience-experimental'
								),
								value: 'closed',
							},
						] }
						onChange={ ( value ) =>
							setEditingFee( { ...editingFee, status: value } )
						}
					/>

					{ ! budgetsUnavailable && (
						<>
							<SelectControl
								label={ __(
									'Budget',
									'fair-audience-experimental'
								) }
								value={ selectedEditBudgetId }
								options={ editBudgetOptions }
								onChange={ setEditBudgetId }
								disabled={ budgetsStatus === 'loading' }
								help={
									savedArchivedBudget
										? __(
												'The budget this fee is linked to is archived. The fee stays linked to it unless you choose another.',
												'fair-audience-experimental'
											)
										: budgetsStatus === 'success' &&
											  savedBudgetMissing
											? __(
													'The budget this fee is linked to is not in the list. The fee stays linked to it unless you choose another.',
													'fair-audience-experimental'
												)
											: __(
													'Optionally link to a budget for financial tracking.',
													'fair-audience-experimental'
												)
								}
							/>

							<BudgetLoadStatus
								status={ budgetsStatus }
								budgets={ activeBudgets }
								onRetry={ loadBudgets }
								failureMessage={ __(
									'The fee keeps its current budget unless you choose another.',
									'fair-audience-experimental'
								) }
								emptyMessage={ __(
									'There are no active budgets. Add or reactivate one in Fair Finance to link fees to it.',
									'fair-audience-experimental'
								) }
							/>
						</>
					) }

					{ saveError && (
						<Notice status="error" isDismissible={ false }>
							{ saveError }
						</Notice>
					) }

					<div
						style={ {
							display: 'flex',
							justifyContent: 'flex-end',
							gap: '8px',
							marginTop: '16px',
						} }
					>
						<Button
							variant="secondary"
							onClick={ () => {
								setIsEditModalOpen( false );
								setEditingFee( null );
							} }
						>
							{ __( 'Cancel', 'fair-audience-experimental' ) }
						</Button>
						<Button
							variant="primary"
							onClick={ handleUpdateFee }
							disabled={ ! feeName.trim() || isSaving }
							isBusy={ isSaving }
						>
							{ __( 'Update', 'fair-audience-experimental' ) }
						</Button>
					</div>
				</Modal>
			) }
		</div>
	);
}
