/**
 * WordPress dependencies
 */
import { useEffect, useMemo, useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { SelectControl } from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';

/**
 * Internal dependencies
 */
import {
	completenessBadge,
	formatDatetime,
	formatMoney,
	settlementName,
	settlementUrl,
	sourcesLabel,
} from '../format.js';
import { PER_PAGE } from '../settlements-api.js';

/**
 * Small status label.
 *
 * @param {Object} props
 * @param {string} props.tone     `good`, `neutral` or `warning`.
 * @param {string} props.children Label.
 * @return {JSX.Element} Badge.
 */
export const Badge = ( { tone, children } ) => (
	<span className={ `fair-finance-settlements-badge is-${ tone }` }>
		{ children }
	</span>
);

const DEFAULT_LAYOUTS = {
	table: {},
};

// No `sort`: the server returns the most recent payout first.
const BASE_VIEW = {
	type: 'table',
	perPage: PER_PAGE,
	filters: [],
	titleField: 'settlement',
	fields: [ 'account', 'paid_out', 'payout', 'status', 'source', 'data' ],
	layout: {
		enableMoving: false,
		styles: {
			account: { width: '24%' },
			paid_out: { width: '17%' },
			payout: { align: 'end' },
		},
	},
};

// What the list never offered stays off.
const FIXED = {
	enableSorting: false,
	enableHiding: false,
	filterBy: false,
};

const statusText = ( item ) => item.status || __( 'Unknown', 'fair-finance' );

const FIELDS = [
	{
		...FIXED,
		id: 'settlement',
		label: __( 'Settlement', 'fair-finance' ),
		getValue: ( { item } ) => settlementName( item ),
		render: ( { item } ) => (
			<a href={ settlementUrl( item.id ) }>{ settlementName( item ) }</a>
		),
	},
	{
		...FIXED,
		id: 'account',
		label: __( 'Account', 'fair-finance' ),
		getValue: ( { item } ) => item.account?.label || '',
		render: ( { item } ) => (
			<>
				{ item.account?.label }
				{ item.account && ! item.account.verified && (
					<>
						{ ' ' }
						<Badge tone="neutral">
							{ __( 'Not confirmed', 'fair-finance' ) }
						</Badge>
					</>
				) }
			</>
		),
	},
	{
		...FIXED,
		id: 'paid_out',
		label: __( 'Paid out', 'fair-finance' ),
		getValue: ( { item } ) => item.settled_at || '',
		render: ( { item } ) =>
			formatDatetime( item.settled_at, __( 'Unknown', 'fair-finance' ) ),
	},
	{
		...FIXED,
		id: 'payout',
		label: __( 'Payout', 'fair-finance' ),
		getValue: ( { item } ) => formatMoney( item.amount, item.currency ),
		render: ( { item } ) => formatMoney( item.amount, item.currency ),
	},
	{
		...FIXED,
		id: 'status',
		label: __( 'Mollie status', 'fair-finance' ),
		getValue: ( { item } ) => statusText( item ),
		render: ( { item } ) => statusText( item ),
	},
	{
		...FIXED,
		id: 'source',
		label: __( 'Source', 'fair-finance' ),
		getValue: ( { item } ) => sourcesLabel( item.sources ),
		render: ( { item } ) => sourcesLabel( item.sources ),
	},
	{
		...FIXED,
		id: 'data',
		label: __( 'Data', 'fair-finance' ),
		getValue: ( { item } ) => completenessBadge( item.completeness ).label,
		render: ( { item } ) => <DataBadges item={ item } />,
	},
];

// DataViews identifies rows by string.
const getSettlementId = ( item ) => String( item.id );

/**
 * How far one settlement's saved data can be relied on.
 *
 * @param {Object} props
 * @param {Object} props.item Settlement.
 * @return {JSX.Element} Badges.
 */
function DataBadges( { item } ) {
	const badge = completenessBadge( item.completeness );

	return (
		<>
			<Badge tone={ badge.tone }>{ badge.label }</Badge>
			{ item.discrepancy_count > 0 && (
				<>
					{ ' ' }
					<Badge tone="warning">
						{ sprintf(
							/* translators: %d: number of points to review */
							_n(
								'%d point to review',
								'%d points to review',
								item.discrepancy_count,
								'fair-finance'
							),
							item.discrepancy_count
						) }
					</Badge>
				</>
			) }
			{ item.last_failure && (
				<>
					{ ' ' }
					<Badge tone="warning">
						{ __( 'Last load failed', 'fair-finance' ) }
					</Badge>
				</>
			) }
		</>
	);
}

/**
 * The saved settlements, most recent payout first.
 *
 * @param {Object}   props
 * @param {Object}   props.result          Loaded `{ items, total, pages, accountId }`,
 *                                         where `accountId` is the account it was loaded for.
 * @param {Object[]} props.accounts        Accounts to filter by.
 * @param {number}   props.accountId       Selected account, or 0 for all.
 * @param {number}   props.page            Requested page.
 * @param {boolean}  props.isLoading       Whether other rows are on their way.
 * @param {Function} props.onAccountChange Called with the chosen account ID.
 * @param {Function} props.onPageChange    Called with the page to show.
 * @return {JSX.Element} List.
 */
export default function SettlementList( {
	result,
	accounts,
	accountId,
	page,
	isLoading,
	onAccountChange,
	onPageChange,
} ) {
	const { items, total, pages } = result;

	const view = useMemo( () => ( { ...BASE_VIEW, page } ), [ page ] );
	const paginationInfo = useMemo(
		() => ( { totalItems: total, totalPages: pages } ),
		[ total, pages ]
	);

	// DataViews makes the pagination inert while a page loads, which drops
	// keyboard focus. The control that asked for the page gets it back.
	const listRef = useRef( null );
	const pagingControl = useRef( null );

	const changePage = ( next ) => {
		const { activeElement } = listRef.current.ownerDocument;
		pagingControl.current = listRef.current.contains( activeElement )
			? activeElement
			: listRef.current.querySelector( '.dataviews-footer button' );
		onPageChange( next.page ?? 1 );
	};

	useEffect( () => {
		const control = pagingControl.current;
		if ( isLoading || ! control ) {
			return;
		}
		pagingControl.current = null;
		const { activeElement, body } = control.ownerDocument;
		if ( ! activeElement || activeElement === body ) {
			control.focus();
		}
	}, [ isLoading ] );

	return (
		<section
			ref={ listRef }
			className="fair-finance-settlements-list"
			aria-label={ __( 'Saved settlements', 'fair-finance' ) }
		>
			{ accounts.length > 1 && (
				<div className="fair-finance-settlements-filter">
					<SelectControl
						__next40pxDefaultSize
						label={ __( 'Mollie account', 'fair-finance' ) }
						value={ String( accountId ) }
						options={ [
							{
								value: '0',
								label: __( 'All accounts', 'fair-finance' ),
							},
							...accounts.map( ( account ) => ( {
								value: String( account.id ),
								label: account.label,
							} ) ),
						] }
						onChange={ ( value ) =>
							onAccountChange( Number( value ) )
						}
					/>
				</div>
			) }

			{ total === 0 && result.accountId === 0 ? (
				<p>
					{ __(
						'No settlements are saved yet. Load them from Mollie or import a settlement CSV.',
						'fair-finance'
					) }
				</p>
			) : (
				<DataViews
					data={ items }
					fields={ FIELDS }
					view={ view }
					onChangeView={ changePage }
					paginationInfo={ paginationInfo }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ getSettlementId }
					isLoading={ isLoading }
					empty={
						<p>
							{ __(
								'No settlements are saved for this account. Choose “All accounts” above to see the others.',
								'fair-finance'
							) }
						</p>
					}
				>
					<DataViews.Layout />
					<DataViews.Footer />
				</DataViews>
			) }
		</section>
	);
}
