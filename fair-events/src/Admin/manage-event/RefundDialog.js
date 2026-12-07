/**
 * Layout of a refund confirmation dialog, shared by the ticket (#2469) and
 * session (#2637) refunds: who holds the ticket, the loading, unavailable
 * and failed states, and a details list once the refund can be confirmed.
 * What differs (wording, the detail rows, the explanation) comes from props.
 */

/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';
import { Notice, Spinner } from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import useRefundDialog from './useRefundDialog.js';
import { formatPaymentAmount } from './PurchasePayments.js';

const flush = { margin: 0 };

/**
 * @param {Object}   props
 * @param {string}   props.path          REST path of the refund (preview and request).
 * @param {string}   props.title         Dialog title.
 * @param {string}   props.confirmLabel  Label of the confirming button.
 * @param {string}   props.heldBy        "Held by …" sentence.
 * @param {string}   props.loadingText   Shown while the preview loads.
 * @param {string}   props.unavailable   Heading of the unavailable notice.
 * @param {Function} props.renderDetails Gets the preview; returns the `dt`/`dd` rows.
 * @param {Element}  props.children      Explanation shown under the details.
 * @param {Function} props.onClose       Dismissed without refunding.
 * @param {Function} props.onRefunded    Called with the refund once requested.
 * @return {Element} The dialog
 */
export default function RefundDialog( {
	path,
	title,
	confirmLabel,
	heldBy,
	loadingText,
	unavailable,
	renderDetails,
	children,
	onClose,
	onRefunded,
} ) {
	const { phase, preview, error, confirm } = useRefundDialog(
		path,
		onRefunded
	);

	return (
		<ConfirmActionModal
			title={ title }
			confirmLabel={ confirmLabel }
			busyLabel={ __( 'Requesting refund…', 'fair-events' ) }
			isDestructive
			isBusy={ phase === 'sending' }
			confirmDisabled={ phase !== 'ready' }
			error={ error }
			onConfirm={ confirm }
			onCancel={ onClose }
		>
			<p style={ flush }>{ heldBy }</p>

			{ phase === 'loading' && (
				<p style={ flush }>
					<Spinner />
					{ loadingText }
				</p>
			) }

			{ phase === 'unavailable' && preview && (
				<Notice status="warning" isDismissible={ false }>
					<strong>{ unavailable }</strong> { preview.message }
				</Notice>
			) }

			{ ( phase === 'ready' || phase === 'sending' ) && preview && (
				<>
					<dl
						className="fair-events-ticket-refund__details"
						style={ {
							display: 'grid',
							gridTemplateColumns: 'max-content 1fr',
							gap: '4px 16px',
							margin: 0,
						} }
					>
						{ renderDetails( preview ) }
					</dl>
					{ children }
				</>
			) }

			{ phase === 'load_failed' && (
				<Notice status="error" isDismissible={ false }>
					{ __(
						'The refund details could not be loaded, so nothing can be refunded yet. Close this dialog and try again.',
						'fair-events'
					) }
				</Notice>
			) }
		</ConfirmActionModal>
	);
}

/**
 * The "Original payment" row of the details list.
 *
 * @param {Object}  props
 * @param {Object}  props.transaction Payment the refund goes back to.
 * @param {boolean} props.withDate    Whether to name the payment's date.
 * @return {Element} The `dt`/`dd` pair
 */
export function OriginalPaymentRow( { transaction, withDate = false } ) {
	const total = formatPaymentAmount(
		transaction.amount,
		transaction.currency
	);
	const paidOn =
		withDate && transaction.created_at
			? dateI18n( getSettings().formats.date, transaction.created_at )
			: '—';
	return (
		<>
			<dt>{ __( 'Original payment', 'fair-events' ) }</dt>
			<dd style={ flush }>
				{ withDate
					? sprintf(
							/* translators: 1: payment number, 2: payment total, 3: payment date */
							__( '#%1$d — %2$s on %3$s', 'fair-events' ),
							transaction.id,
							total,
							paidOn
						)
					: sprintf(
							/* translators: 1: payment number, 2: payment total */
							__( '#%1$d — %2$s', 'fair-events' ),
							transaction.id,
							total
						) }
				{ transaction.mode === 'test' && (
					<>
						{ ' ' }
						<em>{ __( '(test payment)', 'fair-events' ) }</em>
					</>
				) }
			</dd>
		</>
	);
}
