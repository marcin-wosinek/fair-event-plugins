/**
 * WordPress dependencies
 */
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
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
import { formatSiteLocalDatetime } from 'fair-events-shared/src/dateTime.js';
import { budgetChoices } from '../../components/budgetChoices.js';
import { archiveTransferNote } from '../entryDisplay.js';
import EventUrlField from './EventUrlField.js';
import ParticipantField from './ParticipantField.js';
import TagField from './TagField.js';

const SITE_LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Creation time of a transfer in the site's timezone and format.
 *
 * @param {string|null|undefined} datetime Naive site-local datetime from the API.
 * @return {string} Formatted datetime, or "Unknown" when unusable.
 */
const formatCreatedAt = ( datetime ) =>
	datetime && SITE_LOCAL_DATETIME.test( datetime )
		? formatSiteLocalDatetime( datetime )
		: __( 'Unknown', 'fair-finance' );

const metadataRowStyle = {
	display: 'flex',
	flexWrap: 'wrap',
	gap: '0 8px',
	margin: 0,
};

const metadataValueStyle = { margin: 0, overflowWrap: 'anywhere' };

/**
 * Read-only record of who created a transfer and when.
 *
 * @param {Object} props       Component props.
 * @param {Object} props.entry Transfer entry from the API.
 * @return {Element} Creation metadata.
 */
const CreationMetadata = ( { entry } ) => (
	<dl
		className="fair-finance-transfer-created"
		style={ { margin: 0, display: 'grid', gap: '4px' } }
	>
		<div style={ metadataRowStyle }>
			<dt style={ { fontWeight: 600 } }>
				{ __( 'Created by', 'fair-finance' ) }
			</dt>
			<dd style={ metadataValueStyle }>
				{ entry.created_by_name || __( 'Unknown', 'fair-finance' ) }
			</dd>
		</div>
		<div style={ metadataRowStyle }>
			<dt style={ { fontWeight: 600 } }>
				{ __( 'Created at', 'fair-finance' ) }
			</dt>
			<dd style={ metadataValueStyle }>
				{ formatCreatedAt( entry.created_at_local ) }
			</dd>
		</div>
	</dl>
);

const TransferModal = ( {
	entry,
	budgets,
	tags,
	eventsEnabled,
	onSave,
	onCancel,
} ) => {
	const isEditMode = !! entry;
	// A transfer that settles a cash sale is corrected on the event; only its
	// note, tag and participant are edited here.
	const settledSale = entry?.settled_sale;

	// When editing, find the cost child (source) and income child (target).
	const costChild = isEditMode
		? entry.children?.find( ( c ) => c.entry_type === 'cost' )
		: null;
	const incomeChild = isEditMode
		? entry.children?.find( ( c ) => c.entry_type === 'income' )
		: null;

	const [ formData, setFormData ] = useState( {
		amount: isEditMode ? entry.amount?.toString() : '',
		entry_date: isEditMode
			? entry.entry_date
			: new Date().toISOString().split( 'T' )[ 0 ],
		description: isEditMode ? entry.description || '' : '',
		source_budget_id: costChild
			? costChild.budget_id?.toString() || ''
			: '',
		target_budget_id: incomeChild
			? incomeChild.budget_id?.toString() || ''
			: '',
		event_url: costChild ? costChild.event_url || '' : '',
		event_date_id: costChild ? costChild.event_date_id || null : null,
		participant_id: isEditMode ? entry.participant_id || null : null,
		tag: isEditMode ? entry.tag || '' : '',
	} );
	const [ participant, setParticipant ] = useState(
		isEditMode && entry.participant ? entry.participant : null
	);
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );

	// Merge into the latest state rather than a render-time snapshot.
	const updateFormData = ( changes ) =>
		setFormData( ( current ) => ( { ...current, ...changes } ) );

	const budgetOptions = ( savedId ) => [
		{
			label: __( '-- Select Budget --', 'fair-finance' ),
			value: '',
		},
		...budgetChoices( budgets, savedId ),
	];

	const isSameBudget =
		formData.source_budget_id &&
		formData.target_budget_id &&
		formData.source_budget_id === formData.target_budget_id;

	const handleSubmit = async ( e ) => {
		e.preventDefault();
		setIsSaving( true );
		setError( null );

		try {
			const data = {
				amount: Number.parseFloat( formData.amount ),
				entry_date: formData.entry_date,
				source_budget_id: Number.parseInt(
					formData.source_budget_id,
					10
				),
				target_budget_id: Number.parseInt(
					formData.target_budget_id,
					10
				),
				description: formData.description || null,
				participant_id: formData.participant_id || null,
				// Always sent, so clearing the field removes a saved tag.
				tag: formData.tag.trim() || null,
			};
			// Event fields are only sent while the form shows them, so a
			// site with them disabled keeps a transfer's saved event.
			if ( eventsEnabled ) {
				data.event_url = formData.event_url || null;
				data.event_date_id = formData.event_date_id || null;
			}

			if ( isEditMode ) {
				await apiFetch( {
					path: `/fair-finance/v1/financial-entries/transfer/${ entry.id }`,
					method: 'PUT',
					data,
				} );
			} else {
				await apiFetch( {
					path: '/fair-finance/v1/financial-entries/transfer',
					method: 'POST',
					data,
				} );
			}
			onSave();
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to save transfer.', 'fair-finance' )
			);
		} finally {
			setIsSaving( false );
		}
	};

	return (
		<Modal
			title={
				isEditMode
					? __( 'Edit Transfer', 'fair-finance' )
					: __( 'New Transfer', 'fair-finance' )
			}
			onRequestClose={ onCancel }
			className="fair-finance-entry-dialog"
			style={ { maxWidth: '500px', width: '100%' } }
		>
			<form onSubmit={ handleSubmit }>
				<VStack spacing={ 4 }>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }

					{ isEditMode && <CreationMetadata entry={ entry } /> }

					{ isEditMode && !! entry.archive_budget_id && (
						<p style={ { margin: 0 } }>
							{ archiveTransferNote( entry, budgets ) }
						</p>
					) }

					{ settledSale && (
						<Notice
							status="info"
							isDismissible={ false }
							actions={
								settledSale.event_finance_url
									? [
											{
												label: __(
													'Open the event’s finances',
													'fair-finance'
												),
												url: settledSale.event_finance_url,
											},
										]
									: []
							}
						>
							{ __(
								'This transfer settles a cash sale of an event. Change its amount, date or budgets, or delete it, on the event’s Finance tab.',
								'fair-finance'
							) }
						</Notice>
					) }

					<TextControl
						label={ __( 'Amount', 'fair-finance' ) }
						disabled={ !! settledSale }
						value={ formData.amount }
						onChange={ ( value ) =>
							updateFormData( { amount: value } )
						}
						type="number"
						step="0.01"
						min="0.01"
						required
						help={ __( 'Enter amount in EUR', 'fair-finance' ) }
					/>

					<TextControl
						label={ __( 'Accounting date', 'fair-finance' ) }
						disabled={ !! settledSale }
						value={ formData.entry_date }
						onChange={ ( value ) =>
							updateFormData( { entry_date: value } )
						}
						type="date"
						required
					/>

					<TextareaControl
						label={ __( 'Description', 'fair-finance' ) }
						value={ formData.description }
						onChange={ ( value ) =>
							updateFormData( { description: value } )
						}
						help={ __(
							'Optional description for this transfer',
							'fair-finance'
						) }
					/>

					<SelectControl
						label={ __( 'From Budget (Source)', 'fair-finance' ) }
						disabled={ !! settledSale }
						value={ formData.source_budget_id }
						options={ budgetOptions( costChild?.budget_id ) }
						onChange={ ( value ) =>
							updateFormData( { source_budget_id: value } )
						}
					/>

					<SelectControl
						label={ __( 'To Budget (Target)', 'fair-finance' ) }
						disabled={ !! settledSale }
						value={ formData.target_budget_id }
						options={ budgetOptions( incomeChild?.budget_id ) }
						onChange={ ( value ) =>
							updateFormData( { target_budget_id: value } )
						}
					/>

					{ isSameBudget && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'Source and target budgets must be different.',
								'fair-finance'
							) }
						</Notice>
					) }

					{ eventsEnabled && (
						<EventUrlField
							value={ formData.event_url }
							disabled={ isSaving || !! settledSale }
							onChange={ ( url, dateId ) =>
								updateFormData( {
									event_url: url,
									event_date_id: dateId,
								} )
							}
						/>
					) }

					<ParticipantField
						participantId={ formData.participant_id }
						participant={ participant }
						disabled={ isSaving }
						onChange={ ( id, p ) => {
							updateFormData( { participant_id: id } );
							setParticipant( p );
						} }
					/>

					<TagField
						value={ formData.tag }
						tags={ tags }
						onChange={ ( value ) =>
							updateFormData( { tag: value } )
						}
					/>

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
								! formData.amount ||
								! formData.entry_date ||
								! formData.source_budget_id ||
								! formData.target_budget_id ||
								isSameBudget
							}
						>
							{ isEditMode
								? __( 'Update Transfer', 'fair-finance' )
								: __( 'Create Transfer', 'fair-finance' ) }
						</Button>
					</HStack>
				</VStack>
			</form>
		</Modal>
	);
};

export default TransferModal;
