/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { Button, Dashicon } from '@wordpress/components';

/**
 * Internal dependencies
 */
import BudgetBalance from './BudgetBalance.js';

/**
 * Summary of all archived budgets that shows or hides their rows.
 *
 * @param {Object}   props
 * @param {number}   props.count     Number of archived budgets.
 * @param {Object}   props.stats     Their statistics added up.
 * @param {boolean}  props.isOpen    Whether their rows are shown.
 * @param {Function} props.onToggle  Called to show or hide them.
 * @param {string}   props.controls  ID of the element that holds their rows.
 * @param {Object}   props.toggleRef Ref to the disclosure button.
 * @return {JSX.Element} The table row.
 */
export default function ArchivedBudgetsRow( {
	count,
	stats,
	isOpen,
	onToggle,
	controls,
	toggleRef,
} ) {
	return (
		// The whole row is a click target. The button's own clicks, including
		// Enter and Space, bubble up to it, so it needs no handler.
		<tr className="fair-finance-archived-summary" onClick={ onToggle }>
			<td colSpan={ 2 } data-label={ __( 'Name', 'fair-finance' ) }>
				<Button
					ref={ toggleRef }
					className="fair-finance-archived-toggle"
					aria-expanded={ isOpen }
					aria-controls={ isOpen ? controls : undefined }
				>
					{ /* Hidden: its glyph would be part of the button's name. */ }
					<Dashicon
						icon={ isOpen ? 'arrow-down-alt2' : 'arrow-right-alt2' }
						aria-hidden="true"
					/>
					{ sprintf(
						/* translators: %d: number of archived budgets */
						__( 'Archived budgets (%d)', 'fair-finance' ),
						count
					) }
				</Button>
			</td>
			<td data-label={ __( 'Balance', 'fair-finance' ) }>
				<BudgetBalance stats={ stats } />
			</td>
			<td></td>
		</tr>
	);
}
