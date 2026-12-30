/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import { formatAmount } from '../entries/entryDisplay.js';

/**
 * A balance with the income and costs behind it.
 *
 * @param {Object} props
 * @param {Object} props.stats Statistics of one budget, or of several added up.
 * @return {JSX.Element} The amounts.
 */
export default function BudgetBalance( { stats } ) {
	return (
		<div className="fair-finance-budget-balance">
			<span
				style={ {
					color: stats.balance >= 0 ? '#007017' : '#d63638',
					fontWeight: 'bold',
				} }
			>
				{ formatAmount( stats.balance || 0 ) }
			</span>
			<span className="fair-finance-budget-statistics">
				{ sprintf(
					/* translators: %s: amount of money */
					__( 'Income: %s', 'fair-finance' ),
					formatAmount( stats.total_income || 0 )
				) }
				<br />
				{ sprintf(
					/* translators: %s: amount of money */
					__( 'Costs: %s', 'fair-finance' ),
					formatAmount( stats.total_cost || 0 )
				) }
			</span>
		</div>
	);
}
