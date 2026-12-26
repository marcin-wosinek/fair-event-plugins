/**
 * Settlement Fields
 *
 * Part of the income form (#2872): whether the cash stayed at the event, or
 * an organizer kept it and transferred the same amount from their budget to
 * the event's, in a new transfer or one already in Fair Finance.
 *
 * @package FairEvents
 */

import { useEffect, useState } from '@wordpress/element';
import {
	Button,
	Notice,
	RadioControl,
	SelectControl,
	Spinner,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

export const SETTLE_NONE = 'none';
export const SETTLE_CREATE = 'create';
export const SETTLE_LINK = 'link';

// Typing an amount shouldn't look transfers up on every key.
const LOOKUP_DELAY = 300;

export const formatEuro = ( amount ) =>
	new Intl.NumberFormat( 'en-US', {
		style: 'currency',
		currency: 'EUR',
	} ).format( amount || 0 );

/**
 * Name of a budget, marked when it is archived.
 *
 * @param {Object|null} budget Budget.
 * @return {string} Label.
 */
export const budgetName = ( budget ) => {
	if ( ! budget ) {
		return __( '(deleted budget)', 'fair-events' );
	}
	return budget.is_active === false
		? sprintf(
				/* translators: %s: budget name */
				__( '%s (archived)', 'fair-events' ),
				budget.name
			)
		: budget.name;
};

/**
 * Settlement values of a new or existing sale.
 *
 * @param {Object|null} entry            Sale being edited, or null.
 * @param {Array}       budgets          Budgets, archived ones included.
 * @param {string}      assignedBudgetId Budget assigned to the event, or ''.
 * @return {Object} Form values.
 */
export function initialSettlement( entry, budgets, assignedBudgetId ) {
	const settlement = entry?.settlement;
	if ( settlement ) {
		return {
			settlement:
				'created' === settlement.origin ? SETTLE_CREATE : SETTLE_LINK,
			source_budget_id: String( settlement.source_budget?.id ?? '' ),
			target_budget_id: String( settlement.target_budget?.id ?? '' ),
			transfer: settlement,
		};
	}
	const assigned = budgets.find(
		( { id } ) => String( id ) === assignedBudgetId
	);
	return {
		settlement: SETTLE_NONE,
		source_budget_id: '',
		target_budget_id:
			assigned && assigned.is_active !== false ? assignedBudgetId : '',
		transfer: null,
	};
}

/**
 * Whether a chosen transfer still fits the amount and destination, which can
 * be edited after choosing it.
 *
 * @param {Object}      values Form values.
 * @param {number|null} amount Parsed amount.
 * @return {boolean} The transfer matches.
 */
export const transferMatches = (
	{ transfer, target_budget_id: target },
	amount
) =>
	!! transfer &&
	null !== amount &&
	Math.round( transfer.amount * 100 ) === Math.round( amount * 100 ) &&
	String( transfer.target_budget?.id ?? '' ) === target;

/**
 * Settlement problems that keep the income from being saved.
 *
 * @param {Object}      values Form values.
 * @param {number|null} amount Parsed amount.
 * @return {Object} Message per field.
 */
export function validateSettlement( values, amount ) {
	const errors = {};
	const {
		settlement = SETTLE_NONE,
		source_budget_id: source,
		target_budget_id: target,
	} = values;
	if ( SETTLE_NONE === settlement ) {
		return errors;
	}
	if ( SETTLE_CREATE === settlement && ! source ) {
		errors.source_budget_id = __(
			'Choose the budget of the person who kept the cash.',
			'fair-events'
		);
	}
	if ( ! target ) {
		errors.target_budget_id = __(
			'Choose the budget that receives the money.',
			'fair-events'
		);
	} else if ( SETTLE_CREATE === settlement && source === target ) {
		errors.target_budget_id = __(
			'Choose two different budgets.',
			'fair-events'
		);
	}
	if (
		SETTLE_LINK === settlement &&
		target &&
		! transferMatches( values, amount )
	) {
		errors.transfer = __(
			'Choose the transfer that settles this income.',
			'fair-events'
		);
	}
	return errors;
}

/**
 * Transfers that match the amount and destination, loaded page by page.
 *
 * @param {Object}   props
 * @param {number}   props.eventDateId Event date.
 * @param {number}   props.amount      Amount.
 * @param {string}   props.target      Destination budget ID.
 * @param {number}   [props.saleId]    Sale being edited.
 * @param {Object}   props.selected    Chosen transfer.
 * @param {Function} props.onSelect    Receives the chosen transfer.
 * @param {boolean}  props.disabled    Whether the form is being saved.
 * @return {Element} The choice.
 */
function TransferChoice( {
	eventDateId,
	amount,
	target,
	saleId,
	selected,
	onSelect,
	disabled,
} ) {
	const [ page, setPage ] = useState( 1 );
	const [ attempt, setAttempt ] = useState( 0 );
	const [ state, setState ] = useState( { status: 'loading' } );

	useEffect( () => {
		let current = true;
		setState( ( previous ) => ( { ...previous, status: 'loading' } ) );
		const timer = setTimeout(
			async () => {
				const query = new URLSearchParams( {
					event_date_id: eventDateId,
					amount,
					target_budget_id: target,
					page,
					...( saleId ? { sale_id: saleId } : {} ),
				} );
				try {
					const data = await apiFetch( {
						path: `/fair-finance/v1/settled-sales/eligible-transfers?${ query }`,
					} );
					if ( current ) {
						setState( ( previous ) => ( {
							status: 'loaded',
							pages: data.pages,
							transfers:
								page > 1
									? [
											...( previous.transfers || [] ),
											...data.transfers,
										]
									: data.transfers,
						} ) );
					}
				} catch ( err ) {
					if ( current ) {
						setState( ( previous ) => ( {
							...previous,
							status: 'error',
							message: err?.message,
						} ) );
					}
				}
			},
			page > 1 ? 0 : LOOKUP_DELAY
		);
		return () => {
			current = false;
			clearTimeout( timer );
		};
	}, [ eventDateId, amount, target, saleId, page, attempt ] );

	const { status, transfers = [], pages = 1, message } = state;

	return (
		<VStack spacing={ 3 }>
			{ transfers.length > 0 && (
				<RadioControl
					label={ __( 'Transfer', 'fair-events' ) }
					selected={ selected ? String( selected.transfer_id ) : '' }
					disabled={ disabled }
					options={ transfers.map( ( transfer ) => ( {
						label: sprintf(
							/* translators: 1: transfer number, 2: amount, 3: date, 4: source budget, 5: destination budget */
							__(
								'#%1$d, %2$s on %3$s, %4$s → %5$s',
								'fair-events'
							),
							transfer.transfer_id,
							formatEuro( transfer.amount ),
							transfer.entry_date,
							budgetName( transfer.source_budget ),
							budgetName( transfer.target_budget )
						),
						description: transfer.description || undefined,
						value: String( transfer.transfer_id ),
					} ) ) }
					onChange={ ( value ) =>
						onSelect(
							transfers.find(
								( { transfer_id: id } ) =>
									String( id ) === value
							)
						)
					}
				/>
			) }
			{ 'loading' === status && (
				<div role="status">
					<Spinner />
					{ __( 'Looking for matching transfers…', 'fair-events' ) }
				</div>
			) }
			{ 'loaded' === status && 0 === transfers.length && (
				<p style={ { margin: 0 } } role="status">
					{ sprintf(
						/* translators: %s: amount */
						__(
							'No unlinked transfer of exactly %s into this budget was found. Transfers assigned to another event, or made by archiving a budget, are not offered.',
							'fair-events'
						),
						formatEuro( amount )
					) }
				</p>
			) }
			{ 'error' === status && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={ [
						{
							label: __( 'Try again', 'fair-events' ),
							onClick: () => setAttempt( attempt + 1 ),
						},
					] }
				>
					{ message ||
						__(
							'The transfers could not be loaded.',
							'fair-events'
						) }
				</Notice>
			) }
			{ 'loaded' === status && page < pages && (
				<div>
					<Button
						variant="secondary"
						onClick={ () => setPage( page + 1 ) }
						disabled={ disabled }
					>
						{ __( 'Show more transfers', 'fair-events' ) }
					</Button>
				</div>
			) }
		</VStack>
	);
}

/**
 * How the income was settled.
 *
 * @param {Object}      props
 * @param {number}      props.eventDateId      Event date.
 * @param {Object|null} props.entry            Income being edited, or null.
 * @param {Object}      props.values           Form values.
 * @param {number|null} props.amount           Parsed amount.
 * @param {Object}      props.shownErrors      Messages to show per field.
 * @param {Function}    props.onChange         Receives changed values.
 * @param {Array}       props.budgets          Budgets, archived ones included.
 * @param {string}      props.assignedBudgetId Budget assigned to the event, or ''.
 * @param {string|null} props.budgetsError     Why the budgets aren't available.
 * @param {boolean}     props.disabled         Whether the form is being saved.
 * @return {Element} The fields.
 */
export default function SettlementFields( {
	eventDateId,
	entry,
	values,
	amount,
	shownErrors,
	onChange,
	budgets,
	assignedBudgetId,
	budgetsError,
	disabled,
} ) {
	const { settlement } = values;
	const saved = entry?.settlement;
	const links = SETTLE_LINK === settlement;
	const assigned = budgets.find(
		( { id } ) => String( id ) === assignedBudgetId
	);

	// A new transfer needs active budgets. A saved archived one stays listed,
	// and a historical transfer may involve any budget.
	const options = ( savedBudget ) => [
		{ label: __( 'Choose a budget', 'fair-events' ), value: '' },
		...budgets
			.filter(
				( budget ) =>
					links ||
					budget.is_active !== false ||
					budget.id === savedBudget?.id
			)
			.map( ( budget ) => ( {
				label: budgetName( budget ),
				value: String( budget.id ),
			} ) ),
	];

	return (
		<VStack spacing={ 4 }>
			<RadioControl
				label={ __( 'Where is the cash?', 'fair-events' ) }
				selected={ settlement }
				disabled={ disabled }
				options={ [
					// A settled sale is corrected or deleted, not unsettled.
					...( saved
						? []
						: [
								{
									label: __(
										'Still with the event',
										'fair-events'
									),
									value: SETTLE_NONE,
								},
							] ),
					{
						label: __(
							'Kept by an organizer: create a transfer',
							'fair-events'
						),
						description: __(
							'Moves the same amount from their budget to the event’s.',
							'fair-events'
						),
						value: SETTLE_CREATE,
					},
					{
						label: __(
							'Kept by an organizer: link an existing transfer',
							'fair-events'
						),
						description: __(
							'For a transfer already recorded in Fair Finance. No balance changes.',
							'fair-events'
						),
						value: SETTLE_LINK,
					},
				] }
				onChange={ ( value ) => onChange( { settlement: value } ) }
			/>

			{ SETTLE_NONE !== settlement && (
				<>
					{ budgetsError && (
						<Notice status="error" isDismissible={ false }>
							{ budgetsError }
						</Notice>
					) }
					{ ! saved && assigned?.is_active === false && (
						<Notice status="info" isDismissible={ false }>
							{ sprintf(
								/* translators: %s: budget name */
								__(
									'The event’s budget “%s” is archived, so it is not selected.',
									'fair-events'
								),
								assigned.name
							) }
						</Notice>
					) }
					{ ! links && (
						<SelectControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							label={ __( 'From budget', 'fair-events' ) }
							value={ values.source_budget_id }
							options={ options( saved?.source_budget ) }
							onChange={ ( value ) =>
								onChange( { source_budget_id: value } )
							}
							help={
								shownErrors.source_budget_id ||
								__(
									'The budget of the person who kept the cash.',
									'fair-events'
								)
							}
							disabled={ disabled }
						/>
					) }
					<SelectControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'To budget', 'fair-events' ) }
						value={ values.target_budget_id }
						options={ options( saved?.target_budget ) }
						onChange={ ( value ) =>
							onChange( { target_budget_id: value } )
						}
						help={ shownErrors.target_budget_id }
						disabled={ disabled }
					/>
					{ links && values.target_budget_id && amount > 0 && (
						<TransferChoice
							// A different search starts from its first page.
							key={ `${ amount }-${ values.target_budget_id }` }
							eventDateId={ eventDateId }
							amount={ amount }
							target={ values.target_budget_id }
							saleId={ saved ? entry.id : undefined }
							selected={ values.transfer }
							onSelect={ ( transfer ) =>
								onChange( { transfer } )
							}
							disabled={ disabled }
						/>
					) }
				</>
			) }
		</VStack>
	);
}
