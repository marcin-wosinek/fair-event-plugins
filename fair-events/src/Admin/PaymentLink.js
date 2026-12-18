import { connectorTransactionUrl } from './connector-transaction-url.js';

/**
 * A payment's number or label, linked to its page when there is one.
 *
 * @param {Object}        props
 * @param {number|string} props.transactionId Payment number.
 * @param {*}             props.children      Content.
 * @return {JSX.Element} Link, or the plain content without the Connector.
 */
export default function PaymentLink( { transactionId, children } ) {
	const url = connectorTransactionUrl( transactionId );

	return url ? <a href={ url }>{ children }</a> : <>{ children }</>;
}
