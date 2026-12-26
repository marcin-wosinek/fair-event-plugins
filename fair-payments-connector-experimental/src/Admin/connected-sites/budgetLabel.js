/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * @param {Object} budget Fair Finance budget; releases without archiving send no is_active.
 * @return {string} Name, marked when the budget is archived.
 */
export const budgetLabel = ( budget ) =>
	budget.is_active === false
		? sprintf(
				/* translators: %s: budget name */
				__( '%s (archived)', 'fair-payments-connector-experimental' ),
				budget.name
			)
		: budget.name;
