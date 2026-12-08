/**
 * Checkout Diagnostics page: blocked checkout attempts and the protection
 * that rejected each one (#2583).
 *
 * @package FairEvents
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Notice,
	SelectControl,
	TextControl,
} from '@wordpress/components';
import {
	AdminTable,
	AdminTableHeaderCell,
	AdminTableCell,
	ItemIdentity,
	TableMessage,
	ListHeader,
	ListToolbar,
	ListToolbarField,
	ResultCount,
	AppliedFilters,
	ListPagination,
	pageRange,
} from 'fair-events-shared/src/admin-table/index.js';
import {
	reasons,
	reasonLabel,
	stageLabel,
	periods,
	formatTime,
	describeEvent,
} from './labels.js';
import { eventDateLabel } from '../components/eventDateLabel.js';

export const PER_PAGE = 50;

const DEFAULT_FILTERS = {
	period: '7d',
	from: '',
	to: '',
	eventDateId: 0,
	reason: '',
};

/**
 * Why the custom dates can't be applied, if they can't.
 *
 * @param {Object} filters Filters.
 * @return {string|null} Message.
 */
export function dateRangeError( filters ) {
	if (
		'custom' === filters.period &&
		filters.from &&
		filters.to &&
		filters.from > filters.to
	) {
		return __(
			'The start date must be on or before the end date.',
			'fair-events'
		);
	}
	return null;
}

/**
 * Query string of a request for these filters and page.
 *
 * @param {Object} filters Filters.
 * @param {number} page    Page.
 * @return {string} Query string.
 */
export function requestQuery( filters, page ) {
	const params = new URLSearchParams( {
		page: String( page ),
		per_page: String( PER_PAGE ),
		period: filters.period,
	} );
	if ( 'custom' === filters.period ) {
		if ( filters.from ) {
			params.set( 'from', filters.from );
		}
		if ( filters.to ) {
			params.set( 'to', filters.to );
		}
	}
	if ( filters.eventDateId ) {
		params.set( 'event_date_id', String( filters.eventDateId ) );
	}
	if ( filters.reason ) {
		params.set( 'reason', filters.reason );
	}
	return params.toString();
}

/**
 * Count text for the toolbar.
 *
 * @param {number} page  Page.
 * @param {number} total Matching attempts.
 * @return {string} Text.
 */
function countText( page, total ) {
	if ( total <= PER_PAGE ) {
		return sprintf(
			/* translators: %d: number of blocked checkout attempts */
			_n(
				'%d blocked attempt',
				'%d blocked attempts',
				total,
				'fair-events'
			),
			total
		);
	}
	const { first, last } = pageRange( page, PER_PAGE, total );
	return sprintf(
		/* translators: 1: first shown position, 2: last shown position, 3: number of blocked attempts */
		_n(
			'%1$d–%2$d of %3$d blocked attempt',
			'%1$d–%2$d of %3$d blocked attempts',
			total,
			'fair-events'
		),
		first,
		last,
		total
	);
}

/**
 * Counts per reason for the selected period and event. Choosing a reason
 * filters the list; the counts stay as they are.
 *
 * @param {Object}   props
 * @param {Object}   props.counts   Count per reason code.
 * @param {string}   props.active   Reason filtered on, or ''.
 * @param {Function} props.onSelect Called with a reason code, or '' to clear.
 * @return {JSX.Element} Summary.
 */
function ReasonSummary( { counts, active, onSelect } ) {
	return (
		<section
			className="fair-events-checkout-diagnostics__summary"
			aria-labelledby="fair-events-checkout-diagnostics-summary-title"
		>
			<h2 id="fair-events-checkout-diagnostics-summary-title">
				{ __( 'Blocked attempts by reason', 'fair-events' ) }
			</h2>
			<ul>
				{ reasons().map( ( reason ) => {
					const count = counts?.[ reason.value ] || 0;
					const isActive = active === reason.value;
					return (
						<li
							key={ reason.value }
							className={
								isActive
									? 'fair-events-checkout-diagnostics__reason is-active'
									: 'fair-events-checkout-diagnostics__reason'
							}
						>
							<Button
								variant="link"
								aria-pressed={ isActive }
								onClick={ () =>
									onSelect( isActive ? '' : reason.value )
								}
							>
								<span className="fair-events-checkout-diagnostics__reason-count">
									{ count }
								</span>{ ' ' }
								<span className="fair-events-checkout-diagnostics__reason-label">
									{ reason.label }
								</span>
							</Button>
							<p className="fair-events-checkout-diagnostics__reason-description">
								{ reason.description }
							</p>
						</li>
					);
				} ) }
			</ul>
		</section>
	);
}

/**
 * Options of the event filter: events with blocked attempts in the period,
 * plus the selected one when it has none.
 *
 * @param {Array}  events     Event facets from the API.
 * @param {number} selectedId Selected event date ID.
 * @return {Array} Options.
 */
function eventOptions( events, selectedId ) {
	const options = [
		{ value: '0', label: __( 'All events', 'fair-events' ) },
	];
	for ( const facet of events ) {
		options.push( {
			value: String( facet.id ),
			label: sprintf(
				/* translators: 1: event name and date, 2: number of blocked attempts */
				__( '%1$s (%2$d)', 'fair-events' ),
				facet.event
					? eventDateLabel( facet.event )
					: sprintf(
							/* translators: %d: event ID */
							__( 'Deleted event (ID %d)', 'fair-events' ),
							facet.id
						),
				facet.count
			),
		} );
	}
	if ( selectedId && ! events.some( ( facet ) => facet.id === selectedId ) ) {
		options.push( {
			value: String( selectedId ),
			label: sprintf(
				/* translators: %d: event ID */
				__( 'Event ID %d', 'fair-events' ),
				selectedId
			),
		} );
	}
	return options;
}

/**
 * The page.
 *
 * @return {JSX.Element} Page.
 */
export default function CheckoutDiagnosticsPage() {
	const [ filters, setFilters ] = useState( DEFAULT_FILTERS );
	const [ page, setPage ] = useState( 1 );
	const [ data, setData ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ error, setError ] = useState( null );
	const [ reloadCount, setReloadCount ] = useState( 0 );
	const latestRequest = useRef( 0 );
	const periodField = useRef();

	const rangeError = dateRangeError( filters );

	useEffect( () => {
		if ( rangeError ) {
			return;
		}
		const requestId = ++latestRequest.current;
		setIsLoading( true );
		setError( null );
		apiFetch( {
			path: `/fair-events/v1/checkout-diagnostics?${ requestQuery(
				filters,
				page
			) }`,
		} )
			.then( ( response ) => {
				if ( requestId === latestRequest.current ) {
					setData( response );
				}
			} )
			.catch( ( err ) => {
				if ( requestId === latestRequest.current ) {
					setError(
						err?.message ||
							__(
								'The blocked checkout attempts could not be loaded. Try again.',
								'fair-events'
							)
					);
				}
			} )
			.finally( () => {
				if ( requestId === latestRequest.current ) {
					setIsLoading( false );
				}
			} );
	}, [ filters, page, rangeError, reloadCount ] );

	const updateFilters = ( changes ) => {
		setFilters( ( current ) => ( { ...current, ...changes } ) );
		setPage( 1 );
	};

	const hasCriteria =
		filters.period !== DEFAULT_FILTERS.period ||
		!! filters.eventDateId ||
		!! filters.reason;
	const clearFilters = () => {
		setFilters( DEFAULT_FILTERS );
		setPage( 1 );
		periodField.current?.focus();
	};

	const items = data?.items || [];
	const total = data?.total || 0;
	const totalPages = data?.total_pages || 1;
	const events = data?.events || [];
	const periodLabel =
		periods().find( ( period ) => period.value === filters.period )
			?.label || '';

	const applied = [];
	if ( 'custom' === filters.period ) {
		applied.push(
			sprintf(
				/* translators: 1: start date, 2: end date */
				__( 'Dates: %1$s to %2$s', 'fair-events' ),
				filters.from || __( 'oldest kept', 'fair-events' ),
				filters.to || __( 'today', 'fair-events' )
			)
		);
	} else {
		applied.push(
			sprintf(
				/* translators: %s: selected period, e.g. "Last 7 days" */
				__( 'Period: %s', 'fair-events' ),
				periodLabel
			)
		);
	}
	if ( filters.eventDateId ) {
		const facet = events.find(
			( item ) => item.id === filters.eventDateId
		);
		applied.push(
			sprintf(
				/* translators: %s: event name and date */
				__( 'Event: %s', 'fair-events' ),
				facet?.event
					? eventDateLabel( facet.event )
					: String( filters.eventDateId )
			)
		);
	}
	if ( filters.reason ) {
		applied.push(
			sprintf(
				/* translators: %s: reason a checkout was blocked */
				__( 'Reason: %s', 'fair-events' ),
				reasonLabel( filters.reason )
			)
		);
	}

	const isFirstLoad = ! data && ! error;

	return (
		<div className="wrap fair-events-checkout-diagnostics">
			<ListHeader title={ __( 'Checkout Diagnostics', 'fair-events' ) } />
			<p className="fair-events-checkout-diagnostics__intro">
				{ sprintf(
					/* translators: %d: number of days blocked attempts are kept */
					_n(
						'Checkout attempts blocked by a protection in the last %d day, to help with buyers’ reports. No buyer details are kept. The event is the one the request named. Attempts stopped by the browser, an ad blocker or anything before WordPress leave no record.',
						'Checkout attempts blocked by a protection in the last %d days, to help with buyers’ reports. No buyer details are kept. The event is the one the request named. Attempts stopped by the browser, an ad blocker or anything before WordPress leave no record.',
						data?.retention_days || 30,
						'fair-events'
					),
					data?.retention_days || 30
				) }
			</p>

			{ data && (
				<ReasonSummary
					counts={ data.counts }
					active={ filters.reason }
					onSelect={ ( reason ) => updateFilters( { reason } ) }
				/>
			) }

			<ListToolbar
				actions={
					hasCriteria && (
						<Button variant="tertiary" onClick={ clearFilters }>
							{ __( 'Clear filters', 'fair-events' ) }
						</Button>
					)
				}
				count={
					data &&
					0 < total && (
						<ResultCount>{ countText( page, total ) }</ResultCount>
					)
				}
			>
				<ListToolbarField>
					<SelectControl
						ref={ periodField }
						label={ __( 'Period', 'fair-events' ) }
						value={ filters.period }
						options={ periods() }
						onChange={ ( period ) => updateFilters( { period } ) }
						__nextHasNoMarginBottom
					/>
				</ListToolbarField>
				{ 'custom' === filters.period && (
					<>
						<ListToolbarField>
							<TextControl
								type="date"
								label={ __( 'From', 'fair-events' ) }
								value={ filters.from }
								onChange={ ( from ) =>
									updateFilters( { from } )
								}
								__nextHasNoMarginBottom
							/>
						</ListToolbarField>
						<ListToolbarField>
							<TextControl
								type="date"
								label={ __( 'To', 'fair-events' ) }
								value={ filters.to }
								onChange={ ( to ) => updateFilters( { to } ) }
								__nextHasNoMarginBottom
							/>
						</ListToolbarField>
					</>
				) }
				<ListToolbarField>
					<SelectControl
						label={ __( 'Event', 'fair-events' ) }
						value={ String( filters.eventDateId ) }
						options={ eventOptions( events, filters.eventDateId ) }
						onChange={ ( value ) =>
							updateFilters( {
								eventDateId: Number.parseInt( value, 10 ) || 0,
							} )
						}
						__nextHasNoMarginBottom
					/>
				</ListToolbarField>
				<ListToolbarField>
					<SelectControl
						label={ __( 'Reason', 'fair-events' ) }
						value={ filters.reason }
						options={ [
							{
								value: '',
								label: __( 'All reasons', 'fair-events' ),
							},
							...reasons().map( ( reason ) => ( {
								value: reason.value,
								label: reason.label,
							} ) ),
						] }
						onChange={ ( reason ) => updateFilters( { reason } ) }
						__nextHasNoMarginBottom
					/>
				</ListToolbarField>
			</ListToolbar>

			{ rangeError && (
				<Notice status="error" isDismissible={ false }>
					{ rangeError }
				</Notice>
			) }

			<AppliedFilters
				label={ __( 'Applied filters:', 'fair-events' ) }
				items={ applied }
			/>

			{ error && (
				<TableMessage
					status="error"
					onRetry={ () => setReloadCount( ( count ) => count + 1 ) }
					retryLabel={ __( 'Try again', 'fair-events' ) }
				>
					{ error }
				</TableMessage>
			) }

			{ isFirstLoad && isLoading && (
				<TableMessage status="loading">
					{ __(
						'Loading blocked checkout attempts…',
						'fair-events'
					) }
				</TableMessage>
			) }

			{ data && 0 === items.length && (
				<TableMessage
					status={ hasCriteria ? 'no-results' : 'empty' }
					onClear={ clearFilters }
					clearLabel={ __( 'Clear filters', 'fair-events' ) }
				>
					{ hasCriteria
						? __(
								'No blocked checkout attempts match these filters.',
								'fair-events'
							)
						: __(
								'No checkout attempts were blocked in the last 7 days. Blocked attempts appear here as they happen.',
								'fair-events'
							) }
				</TableMessage>
			) }

			{ 0 < items.length && (
				<AdminTable
					caption={ __( 'Blocked checkout attempts', 'fair-events' ) }
					className="fair-events-checkout-diagnostics__table"
				>
					<thead>
						<tr>
							<AdminTableHeaderCell variant="identity">
								{ __( 'Time', 'fair-events' ) }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell>
								{ __( 'Reason', 'fair-events' ) }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell>
								{ __( 'Stopped at', 'fair-events' ) }
							</AdminTableHeaderCell>
							<AdminTableHeaderCell>
								{ __( 'Event', 'fair-events' ) }
							</AdminTableHeaderCell>
						</tr>
					</thead>
					<tbody>
						{ items.map( ( item ) => {
							const event = describeEvent( item );
							return (
								<tr key={ item.id }>
									<AdminTableCell variant="identity">
										<ItemIdentity
											title={ formatTime(
												item.created_at
											) }
										/>
									</AdminTableCell>
									<AdminTableCell
										label={ __( 'Reason', 'fair-events' ) }
									>
										{ reasonLabel( item.reason ) }
									</AdminTableCell>
									<AdminTableCell
										label={ __(
											'Stopped at',
											'fair-events'
										) }
									>
										{ stageLabel( item.stage ) }
									</AdminTableCell>
									<AdminTableCell
										label={ __( 'Event', 'fair-events' ) }
									>
										<span
											className={
												event.known
													? 'fair-events-checkout-diagnostics__event'
													: 'fair-events-checkout-diagnostics__event is-unknown'
											}
										>
											{ event.title }
										</span>
										{ event.meta && (
											<span className="fair-events-checkout-diagnostics__event-meta">
												{ event.meta }
											</span>
										) }
									</AdminTableCell>
								</tr>
							);
						} ) }
					</tbody>
				</AdminTable>
			) }

			<ListPagination
				page={ page }
				totalPages={ totalPages }
				label={ __( 'Blocked attempt pages', 'fair-events' ) }
				positionLabel={ sprintf(
					/* translators: 1: current page number, 2: number of pages */
					__( 'Page %1$d of %2$d', 'fair-events' ),
					page,
					totalPages
				) }
				previousLabel={ __( 'Previous page', 'fair-events' ) }
				nextLabel={ __( 'Next page', 'fair-events' ) }
				onChange={ setPage }
			/>
		</div>
	);
}
