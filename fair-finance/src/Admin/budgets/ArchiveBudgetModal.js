/**
 * WordPress dependencies
 */
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import {
	RadioControl,
	SelectControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import { budgetChoices } from '../components/budgetChoices.js';
import { formatAmount } from '../entries/entryDisplay.js';

/**
 * Confirms archiving a budget and decides what happens to its balance.
 *
 * The choices live here, so they survive a failed attempt and a balance that
 * changed in the meantime; the caller passes the balance to confirm.
 *
 * @param {Object}      props
 * @param {Object}      props.budget    Budget to archive.
 * @param {number}      props.balance   Balance the administrator confirms.
 * @param {Array}       props.budgets   All budgets.
 * @param {boolean}     props.isBusy    Whether the request is running.
 * @param {string|null} props.error     Error of the last attempt.
 * @param {Function}    props.onConfirm Called with the receiving budget, or null to keep the balance.
 * @param {Function}    props.onCancel  Called when the dialog is dismissed.
 * @return {JSX.Element} The dialog.
 */
export default function ArchiveBudgetModal( {
	budget,
	balance,
	budgets,
	isBusy,
	error,
	onConfirm,
	onCancel,
} ) {
	const [ choice, setChoice ] = useState( 'keep' );
	const [ targetId, setTargetId ] = useState( '' );

	const others = budgets.filter( ( { id } ) => id !== budget.id );
	const targets = budgetChoices( others );
	const hasBalance = Math.round( balance * 100 ) !== 0;
	const isTransfer = hasBalance && choice === 'transfer';
	// A target archived or deleted since it was chosen is no longer offered.
	const target = targets.some( ( { value } ) => value === targetId )
		? others.find( ( { id } ) => String( id ) === targetId )
		: null;

	const direction = () => {
		const [ from, to ] =
			balance > 0 ? [ budget, target ] : [ target, budget ];
		return sprintf(
			/* translators: 1: amount of money, 2: budget the money leaves, 3: budget that receives it */
			__( '%1$s moves from “%2$s” to “%3$s”.', 'fair-finance' ),
			formatAmount( Math.abs( balance ) ),
			from.name,
			to.name
		);
	};

	return (
		<ConfirmActionModal
			title={ sprintf(
				/* translators: %s: budget name */
				__( 'Archive budget — %s', 'fair-finance' ),
				budget.name
			) }
			confirmLabel={ __( 'Archive budget', 'fair-finance' ) }
			busyLabel={ __( 'Archiving…', 'fair-finance' ) }
			isBusy={ isBusy }
			confirmDisabled={ isTransfer && ! target }
			error={ error }
			onConfirm={ () => onConfirm( isTransfer ? target : null ) }
			onCancel={ onCancel }
		>
			<VStack spacing={ 4 }>
				<p style={ { margin: 0 } }>
					{ __( 'Outstanding balance:', 'fair-finance' ) }{ ' ' }
					<strong>{ formatAmount( balance ) }</strong>
				</p>
				<p style={ { margin: 0 } }>
					{ __(
						'Its entries and statistics stay available. Until you reactivate it, the budget accepts no new entries and its balance cannot change.',
						'fair-finance'
					) }
				</p>
				{ hasBalance && targets.length === 0 && (
					<p style={ { margin: 0 } }>
						{ __(
							'The balance stays in the archived budget: there is no other active budget to transfer it to.',
							'fair-finance'
						) }
					</p>
				) }
				{ hasBalance && targets.length > 0 && (
					<RadioControl
						label={ __(
							'What to do with the balance',
							'fair-finance'
						) }
						selected={ choice }
						options={ [
							{
								label: __(
									'Keep it in the archived budget',
									'fair-finance'
								),
								value: 'keep',
							},
							{
								label: __(
									'Transfer it to another active budget',
									'fair-finance'
								),
								value: 'transfer',
							},
						] }
						onChange={ setChoice }
						disabled={ isBusy }
					/>
				) }
				{ isTransfer && targets.length > 0 && (
					<SelectControl
						label={
							balance > 0
								? __(
										'Budget that receives it',
										'fair-finance'
									)
								: __( 'Budget that covers it', 'fair-finance' )
						}
						value={ target ? targetId : '' }
						options={ [
							{
								label: __(
									'-- Select Budget --',
									'fair-finance'
								),
								value: '',
							},
							...targets,
						] }
						onChange={ setTargetId }
						help={ target ? direction() : undefined }
						disabled={ isBusy }
					/>
				) }
			</VStack>
		</ConfirmActionModal>
	);
}
