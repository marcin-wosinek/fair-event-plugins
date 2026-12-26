/**
 * WordPress dependencies
 */
import { useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import apiFetch from '@wordpress/api-fetch';
import {
	Modal,
	TextControl,
	TextareaControl,
	SelectControl,
	Button,
	Notice,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import { bankOriginLabel } from './bankOrigin.js';
import { budgetChoices } from '../../components/budgetChoices.js';
import EventUrlField from './EventUrlField.js';
import TagField from './TagField.js';

const SplitModal = ( {
	entry,
	budgets,
	tags = [],
	eventsEnabled,
	onSplit,
	onCancel,
	onUnsplit,
	confirmation = null,
} ) => {
	const isEditMode = entry.children && entry.children.length > 0;
	const nextRow = useRef( 0 );
	// Identifies a row while the dialog is open, so removing one never moves
	// its search or unapplied URL to another. Not saved.
	const rowKey = () => `row-${ nextRow.current++ }`;
	// A new allocation starts with the original entry's tag; each one can
	// then be changed or cleared on its own.
	const newAllocation = () => ( {
		key: rowKey(),
		budget_id: '',
		amount: '',
		description: entry.description || '',
		event_url: '',
		event_date_id: null,
		tag: entry.tag || '',
	} );
	const [ allocations, setAllocations ] = useState( () =>
		isEditMode
			? entry.children.map( ( child ) => ( {
					key: rowKey(),
					// The ID keeps the allocation, and everything the editor
					// does not show (its payment link and reconciliation
					// identity), when the split is saved.
					id: child.id,
					// An archived budget stays a choice only for the
					// allocation already saved with it.
					saved_budget_id: child.budget_id,
					budget_id: child.budget_id
						? child.budget_id.toString()
						: '',
					amount: child.amount.toString(),
					description: child.description || '',
					event_url: child.event_url || '',
					event_date_id: child.event_date_id || null,
					tag: child.tag || '',
				} ) )
			: [ newAllocation(), newAllocation() ]
	);
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );

	const budgetOptions = ( savedId ) => [
		{
			label: __( '-- No Budget --', 'fair-finance' ),
			value: '',
		},
		...budgetChoices( budgets, savedId ),
	];

	const updateAllocation = ( key, changes ) =>
		setAllocations( ( prev ) =>
			prev.map( ( allocation ) =>
				allocation.key === key
					? { ...allocation, ...changes }
					: allocation
			)
		);

	const addRow = () => {
		const added = newAllocation();
		setAllocations( ( prev ) => [ ...prev, added ] );
	};

	const removeRow = ( key ) => {
		setAllocations( ( prev ) => prev.filter( ( a ) => a.key !== key ) );
	};

	const totalAllocated = allocations.reduce(
		( sum, a ) => sum + ( Number.parseFloat( a.amount ) || 0 ),
		0
	);
	const remaining = entry.amount - totalAllocated;
	const isBalanced = Math.abs( remaining ) < 0.01;
	const allAmountsNonzero = allocations.every(
		( a ) =>
			! Number.isNaN( Number.parseFloat( a.amount ) ) &&
			Number.parseFloat( a.amount ) !== 0
	);

	const handleSubmit = async ( e ) => {
		e.preventDefault();
		setIsSaving( true );
		setError( null );

		try {
			await apiFetch( {
				path: `/fair-finance/v1/financial-entries/${ entry.id }/split`,
				method: isEditMode ? 'PUT' : 'POST',
				data: {
					allocations: allocations.map( ( a ) => ( {
						...( isEditMode && a.id ? { id: a.id } : {} ),
						budget_id: a.budget_id
							? Number.parseInt( a.budget_id, 10 )
							: null,
						amount: Number.parseFloat( a.amount ),
						description: a.description,
						event_url: a.event_url || null,
						event_date_id: a.event_date_id || null,
						// Always sent, so a cleared tag stays cleared.
						tag: a.tag.trim() || null,
					} ) ),
				},
			} );
			onSplit();
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to split entry.', 'fair-finance' )
			);
		} finally {
			setIsSaving( false );
		}
	};

	const formatAmount = ( amount ) => {
		return new Intl.NumberFormat( 'en-US', {
			style: 'currency',
			currency: 'EUR',
		} ).format( amount );
	};

	return (
		<Modal
			title={
				isEditMode
					? __( 'Edit Split', 'fair-finance' )
					: __( 'Split Entry', 'fair-finance' )
			}
			onRequestClose={ onCancel }
			className="fair-finance-entry-dialog"
			style={ { maxWidth: '640px', width: '100%' } }
		>
			<form onSubmit={ handleSubmit }>
				<VStack spacing={ 4 }>
					{ /* Original entry info */ }
					<div
						style={ {
							padding: '12px',
							background: '#f0f0f1',
							borderRadius: '4px',
						} }
					>
						<HStack spacing={ 4 }>
							<div>
								<strong>
									{ __( 'Amount:', 'fair-finance' ) }
								</strong>{ ' ' }
								{ formatAmount( entry.amount ) }
							</div>
							<div>
								<strong>
									{ __( 'Type:', 'fair-finance' ) }
								</strong>{ ' ' }
								{ entry.entry_type === 'cost'
									? __( 'Cost', 'fair-finance' )
									: __( 'Income', 'fair-finance' ) }
							</div>
							<div>
								<strong>
									{ __( 'Date:', 'fair-finance' ) }
								</strong>{ ' ' }
								{ entry.entry_date }
							</div>
						</HStack>
						{ entry.description && (
							<div style={ { marginTop: '4px' } }>
								<strong>
									{ __( 'Description:', 'fair-finance' ) }
								</strong>{ ' ' }
								{ decodeEntityText( entry.description ) }
							</div>
						) }
						{ entry.bank_origin && (
							<div
								style={ {
									marginTop: '4px',
									overflowWrap: 'anywhere',
								} }
							>
								<strong>
									{ __( 'Paid from:', 'fair-finance' ) }
								</strong>{ ' ' }
								{ bankOriginLabel( entry.bank_origin ) }{ ' ' }
								{ __(
									'Every allocation keeps this bank origin.',
									'fair-finance'
								) }
							</div>
						) }
					</div>

					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }

					{ /* Allocation rows */ }
					{ allocations.map( ( allocation ) => (
						<div
							key={ allocation.key }
							style={ {
								padding: '12px',
								border: '1px solid #ddd',
								borderRadius: '4px',
							} }
						>
							<HStack spacing={ 2 } alignment="top" wrap>
								<div
									style={ {
										flex: 1,
										minWidth: '150px',
									} }
								>
									<SelectControl
										label={ __( 'Budget', 'fair-finance' ) }
										value={ allocation.budget_id }
										options={ budgetOptions(
											allocation.saved_budget_id
										) }
										onChange={ ( value ) =>
											updateAllocation( allocation.key, {
												budget_id: value,
											} )
										}
									/>
								</div>
								<div style={ { width: '120px' } }>
									<TextControl
										label={ __( 'Amount', 'fair-finance' ) }
										value={ allocation.amount }
										onChange={ ( value ) =>
											updateAllocation( allocation.key, {
												amount: value,
											} )
										}
										type="number"
										step="0.01"
										required
									/>
								</div>
								{ allocations.length > 2 && (
									<div style={ { paddingTop: '24px' } }>
										<Button
											variant="tertiary"
											isDestructive
											size="small"
											onClick={ () =>
												removeRow( allocation.key )
											}
										>
											{ __( 'Remove', 'fair-finance' ) }
										</Button>
									</div>
								) }
							</HStack>
							<TextareaControl
								label={ __( 'Description', 'fair-finance' ) }
								value={ allocation.description }
								onChange={ ( value ) =>
									updateAllocation( allocation.key, {
										description: value,
									} )
								}
								rows={ 2 }
							/>
							<div style={ { marginTop: '8px' } }>
								<TagField
									value={ allocation.tag }
									tags={ tags }
									onChange={ ( value ) =>
										updateAllocation( allocation.key, {
											tag: value,
										} )
									}
								/>
							</div>
							{ eventsEnabled && (
								<div style={ { marginTop: '8px' } }>
									<EventUrlField
										value={ allocation.event_url }
										disabled={ isSaving }
										onChange={ ( url, dateId ) =>
											updateAllocation( allocation.key, {
												event_url: url,
												event_date_id: dateId,
											} )
										}
									/>
								</div>
							) }
						</div>
					) ) }

					<Button variant="secondary" onClick={ addRow }>
						{ __( '+ Add Row', 'fair-finance' ) }
					</Button>

					{ /* Running total */ }
					<div
						style={ {
							padding: '8px 12px',
							background: isBalanced ? '#edfaef' : '#fcf0f1',
							borderRadius: '4px',
							fontWeight: 'bold',
						} }
					>
						{ __( 'Allocated:', 'fair-finance' ) }{ ' ' }
						{ formatAmount( totalAllocated ) } /{ ' ' }
						{ formatAmount( entry.amount ) }
						{ ! isBalanced && (
							<span
								style={ {
									marginLeft: '12px',
									color: '#d63638',
								} }
							>
								{ __( 'Remaining:', 'fair-finance' ) }{ ' ' }
								{ formatAmount( remaining ) }
							</span>
						) }
					</div>

					<HStack
						justify={ isEditMode ? 'space-between' : 'flex-end' }
						spacing={ 2 }
					>
						{ isEditMode && (
							<Button
								variant="tertiary"
								isDestructive
								onClick={ onUnsplit }
								disabled={ isSaving }
							>
								{ __( 'Unsplit', 'fair-finance' ) }
							</Button>
						) }
						<HStack justify="flex-end" spacing={ 2 }>
							<Button
								variant="tertiary"
								onClick={ onCancel }
								disabled={ isSaving }
							>
								{ __( 'Cancel', 'fair-finance' ) }
							</Button>
							<Button
								variant="primary"
								type="submit"
								isBusy={ isSaving }
								disabled={
									isSaving ||
									! isBalanced ||
									! allAmountsNonzero
								}
							>
								{ isEditMode
									? __( 'Update Split', 'fair-finance' )
									: __( 'Split Entry', 'fair-finance' ) }
							</Button>
						</HStack>
					</HStack>
				</VStack>
			</form>
			{ confirmation }
		</Modal>
	);
};

export default SplitModal;
