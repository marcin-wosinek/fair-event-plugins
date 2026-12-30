/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { Button, __experimentalHStack as HStack } from '@wordpress/components';

/**
 * Shared dependencies
 */
import RowActions from 'fair-events-shared/src/admin-table/RowActions.js';
import StatusLabel from 'fair-events-shared/src/admin-table/StatusLabel.js';

/**
 * Internal dependencies
 */
import BudgetBalance from './BudgetBalance.js';
import { isArchived } from '../components/budgetChoices.js';

/**
 * One budget with its statistics and actions.
 *
 * @param {Object}      props
 * @param {Object}      props.budget         The budget.
 * @param {Object}      props.stats          Its statistics.
 * @param {number|null} props.reactivatingId Budget being reactivated, if any.
 * @param {Function}    props.onEdit         Called with the budget.
 * @param {Function}    props.onArchive      Called with the budget.
 * @param {Function}    props.onReactivate   Called with the budget.
 * @param {Function}    props.onDelete       Called with the budget.
 * @return {JSX.Element} The table row.
 */
export default function BudgetRow( {
	budget,
	stats,
	reactivatingId,
	onEdit,
	onArchive,
	onReactivate,
	onDelete,
} ) {
	const archived = isArchived( budget );
	const menuActions = [
		{
			label: __( 'Delete', 'fair-finance' ),
			isDestructive: true,
			onClick: () => onDelete( budget ),
		},
	];
	if ( ! archived ) {
		menuActions.unshift( {
			label: __( 'Archive', 'fair-finance' ),
			onClick: () => onArchive( budget ),
		} );
	}

	return (
		<tr
			data-budget-id={ budget.id }
			className={ archived ? 'fair-finance-archived-budget' : undefined }
		>
			<td data-label={ __( 'Name', 'fair-finance' ) }>
				<span className="fair-finance-budget-name">
					<strong>{ budget.name }</strong>
					{ archived && (
						<StatusLabel>
							{ __( 'Archived', 'fair-finance' ) }
						</StatusLabel>
					) }
				</span>
			</td>
			<td data-label={ __( 'Description', 'fair-finance' ) }>
				{ budget.description || (
					<em>{ __( 'No description', 'fair-finance' ) }</em>
				) }
			</td>
			<td data-label={ __( 'Balance', 'fair-finance' ) }>
				<BudgetBalance stats={ stats } />
			</td>
			<td data-label={ __( 'Actions', 'fair-finance' ) }>
				<HStack spacing={ 2 } className="fair-finance-budget-actions">
					<Button
						variant="secondary"
						size="small"
						href={ `admin.php?page=fair-finance-entries&budget_id=${ budget.id }` }
					>
						{ __( 'View', 'fair-finance' ) }
					</Button>
					<Button
						variant="secondary"
						size="small"
						onClick={ () => onEdit( budget ) }
					>
						{ __( 'Edit', 'fair-finance' ) }
					</Button>
					{ archived && (
						<Button
							variant="secondary"
							size="small"
							isBusy={ reactivatingId === budget.id }
							disabled={ reactivatingId !== null }
							accessibleWhenDisabled
							aria-label={ sprintf(
								/* translators: %s: budget name */
								__( 'Reactivate “%s”', 'fair-finance' ),
								budget.name
							) }
							onClick={ () => onReactivate( budget ) }
						>
							{ __( 'Reactivate', 'fair-finance' ) }
						</Button>
					) }
					<RowActions
						moreLabel={ sprintf(
							/* translators: %s: budget name */
							__( 'More actions for “%s”', 'fair-finance' ),
							budget.name
						) }
						secondary={ menuActions }
					/>
				</HStack>
			</td>
		</tr>
	);
}
