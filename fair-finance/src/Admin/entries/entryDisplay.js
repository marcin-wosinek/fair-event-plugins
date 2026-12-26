/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Shared dependencies
 */
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';

/**
 * Short name of an event link: the last part of its path, or its host.
 *
 * @param {string} url Event URL.
 * @return {string} Label.
 */
export const getEventUrlLabel = ( url ) => {
	try {
		const parsed = new URL( url );
		const path = parsed.pathname.replace( /\/$/, '' );
		const segment = path.split( '/' ).pop();
		return segment ? segment.replace( /-/g, ' ' ) : parsed.hostname;
	} catch {
		return url;
	}
};

/**
 * @param {number} amount Amount in euros.
 * @return {string} Amount with its currency.
 */
export const formatAmount = ( amount ) =>
	new Intl.NumberFormat( 'en-US', {
		style: 'currency',
		currency: 'EUR',
	} ).format( amount );

/**
 * The entry's name. Display text only: descriptions stay raw in state,
 * forms and payloads.
 *
 * @param {Object} entry Financial entry.
 * @return {string} Decoded description, or the entry's number without one.
 */
export const entryLabel = ( entry ) =>
	decodeEntityText( entry.description ) ||
	/* translators: %d: financial entry ID */
	sprintf( __( 'Entry #%d', 'fair-finance' ), entry.id );

/**
 * Says that a transfer moved a balance out of a budget being archived.
 *
 * @param {Object} entry   Transfer with an `archive_budget_id`.
 * @param {Array}  budgets Budgets.
 * @return {string} Note naming the budget while it still exists.
 */
export const archiveTransferNote = ( entry, budgets ) => {
	const budget = budgets.find( ( { id } ) => id === entry.archive_budget_id );
	return budget
		? sprintf(
				/* translators: %s: budget name */
				__( 'Balance transfer from archiving “%s”', 'fair-finance' ),
				budget.name
			)
		: __( 'Balance transfer from archiving a budget', 'fair-finance' );
};

/**
 * @param {Array}       budgets  Budgets.
 * @param {number|null} budgetId Budget ID.
 * @return {string} Budget name, or a dash without a known budget.
 */
export const getBudgetName = ( budgets, budgetId ) =>
	budgets.find( ( budget ) => budget.id === budgetId )?.name ?? '—';
