/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * @param {Object} budget Budget from the API.
 * @return {boolean} Whether the budget is archived.
 */
export const isArchived = ( budget ) => budget.is_active === false;

/**
 * @param {Object} budget Budget from the API.
 * @return {string} Name, marked when the budget is archived.
 */
export const budgetLabel = ( budget ) =>
	isArchived( budget )
		? /* translators: %s: budget name */
			sprintf( __( '%s (archived)', 'fair-finance' ), budget.name )
		: budget.name;

/**
 * Select options for choosing a budget: active ones, and the one a record is
 * already saved with, so editing the rest of the record keeps it.
 *
 * @param {Array}              budgets Budgets, archived ones included.
 * @param {number|string|null} savedId Budget saved on the edited record.
 * @return {Array} Options, without an empty one.
 */
export const budgetChoices = ( budgets, savedId = null ) =>
	budgets
		.filter(
			( budget ) =>
				! isArchived( budget ) ||
				( savedId && String( budget.id ) === String( savedId ) )
		)
		.map( ( budget ) => ( {
			label: budgetLabel( budget ),
			value: String( budget.id ),
		} ) );
