/**
 * Fair Payments Connector's page for one payment.
 *
 * Both plugins share the payments, but only the Connector has a page for
 * one. PHP says on each screen whether it is active; a screen that doesn't
 * say is treated as having it.
 *
 * @param {number|string} transactionId Payment number.
 * @return {string|null} Admin URL relative to wp-admin, or null without the Connector.
 */
export function connectorTransactionUrl( transactionId ) {
	const { connectorActive = true } =
		window.fairPaymentsConnector ??
		window.fairEventsPaymentHistoryData ??
		{};

	// wp_localize_script turns false into ''.
	return connectorActive
		? `admin.php?page=fair-payments-connector-transaction&transaction_id=${ Number(
				transactionId
			) }`
		: null;
}
