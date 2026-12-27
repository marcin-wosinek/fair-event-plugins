import {
	useState,
	useEffect,
	useMemo,
	useRef,
	useId,
} from '@wordpress/element';
import {
	Button,
	Card,
	CardHeader,
	CardBody,
	Notice,
	SelectControl,
	Spinner,
	VisuallyHidden,
} from '@wordpress/components';
import { download } from '@wordpress/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { getEventDisplayTitle, formatSiteLocalDate } from 'fair-events-shared';
import {
	EXPORT_IGNORE_ATTRIBUTE,
	buildChartFilename,
	downloadElementAsPng,
} from './exportChartImage.js';
// Not named style.css: wp-scripts would split a style.css shared by the
// manage-event and event-statistics entries into one chunk named after
// whichever entry comes first. Each entry extracts its own index.css instead.
import './statistics.css';
import {
	ResponsiveContainer,
	BarChart,
	Bar,
	AreaChart,
	Area,
	XAxis,
	YAxis,
	Tooltip,
	CartesianGrid,
	LabelList,
	ReferenceLine,
} from 'recharts';

const BAR_COLOR = '#3858e9'; // WordPress admin blue.

// Days before the event start that the cumulative charts can begin; the
// statistics endpoint accepts exactly these.
const HISTORY_DAYS = [ 30, 60, 90, 180 ];
const DEFAULT_HISTORY_DAYS = 30;

// How the sales charts present the selected period.
const VIEW_CUMULATIVE = 'cumulative';
const VIEW_WEEKLY = 'weekly';

function getHistoryLabel( days ) {
	return sprintf(
		/* translators: %d: number of calendar days before the event that the sales charts start. */
		_n(
			'From %d day before the event',
			'From %d days before the event',
			days,
			'fair-events'
		),
		days
	);
}

// A chart card. Passing `onDownload` adds the "Download PNG" action and the
// event-name subtitle, so the exported image stays self-explanatory outside the
// admin screen.
function ChartCard( {
	title,
	eventName,
	period,
	onDownload,
	isDownloadDisabled,
	isDownloading,
	children,
} ) {
	const cardRef = useRef( null );
	const headingId = useId();
	return (
		<Card ref={ cardRef } className="fair-event-statistics__chart-card">
			<CardHeader className="fair-event-statistics__chart-header">
				<div className="fair-event-statistics__chart-heading">
					<h3
						id={ headingId }
						className="fair-event-statistics__chart-title"
					>
						{ title }
					</h3>
					{ onDownload && eventName && (
						<p className="fair-event-statistics__chart-subtitle">
							{ eventName }
						</p>
					) }
					{ period && (
						<p className="fair-event-statistics__chart-subtitle">
							{ period }
						</p>
					) }
				</div>
				{ onDownload && (
					<Button
						{ ...{ [ EXPORT_IGNORE_ATTRIBUTE ]: 'true' } }
						className="fair-event-statistics__download"
						variant="secondary"
						size="compact"
						icon={ download }
						isBusy={ isDownloading }
						accessibleWhenDisabled
						disabled={ isDownloadDisabled }
						aria-describedby={ headingId }
						onClick={ () => onDownload( cardRef.current ) }
					>
						{ __( 'Download PNG', 'fair-events' ) }
					</Button>
				) }
			</CardHeader>
			<CardBody>{ children }</CardBody>
		</Card>
	);
}

function getFutureHorizon( series, dataKey ) {
	if ( ! Array.isArray( series ) || series.length < 2 ) return null;
	let recordedIndex = series.length - 1;
	while (
		recordedIndex >= 0 &&
		typeof series[ recordedIndex ][ dataKey ] !== 'number'
	) {
		recordedIndex--;
	}
	if ( recordedIndex < 0 || recordedIndex === series.length - 1 ) return null;
	return [
		{
			x: series[ recordedIndex ].label,
			y: series[ recordedIndex ][ dataKey ],
		},
		{
			x: series.at( -1 ).label,
			y: series[ recordedIndex ][ dataKey ],
		},
	];
}

function CumulativeChart( { series, dataKey, name, valueFormatter } ) {
	const futureHorizon = getFutureHorizon( series, dataKey );
	return (
		<ResponsiveContainer width="100%" height={ 280 }>
			<AreaChart data={ series } margin={ { left: 8, right: 24 } }>
				<CartesianGrid strokeDasharray="3 3" />
				<XAxis
					dataKey="label"
					interval="preserveStartEnd"
					minTickGap={ 48 }
				/>
				<YAxis
					allowDecimals={ dataKey !== 'total' }
					tickFormatter={ valueFormatter }
				/>
				<Tooltip formatter={ valueFormatter } filterNull />
				<Area
					type="monotone"
					dataKey={ dataKey }
					name={ name }
					stroke={ BAR_COLOR }
					fill={ BAR_COLOR }
					fillOpacity={ 0.18 }
					connectNulls={ false }
				/>
				{ futureHorizon && (
					<ReferenceLine
						segment={ futureHorizon }
						stroke={ BAR_COLOR }
						strokeDasharray="5 5"
					/>
				) }
			</AreaChart>
		</ResponsiveContainer>
	);
}

// Names on the category axis of the horizontal bar charts (activities, weeks)
// wrap onto as many lines as they need. Lines are estimated from an average
// character width of the 12px axis label, and every row is tall enough for
// the longest name.
const AXIS_LABEL_FONT_SIZE = 12;
const AXIS_LABEL_CHAR_WIDTH = 6.5;
const AXIS_LABEL_LINE_HEIGHT = 15;
const BAR_ROW_MIN_HEIGHT = 36;
const BAR_ROW_PADDING = 14;
const VALUE_AXIS_HEIGHT = 32;

/**
 * Split a label into lines of at most `maxChars` characters, breaking at
 * spaces and splitting a word only when it is longer than a whole line.
 *
 * @param {string} text     Label.
 * @param {number} maxChars Characters that fit on one line.
 * @return {string[]} Lines, at least one.
 */
export function wrapLabel( text, maxChars ) {
	const limit = Math.max( 1, maxChars );
	const lines = [];
	let current = '';
	for ( const word of String( text ).split( /\s+/ ).filter( Boolean ) ) {
		let rest = word;
		if ( current && current.length + 1 + rest.length <= limit ) {
			current = `${ current } ${ rest }`;
			continue;
		}
		if ( current ) {
			lines.push( current );
		}
		while ( rest.length > limit ) {
			lines.push( rest.slice( 0, limit ) );
			rest = rest.slice( limit );
		}
		current = rest;
	}
	lines.push( current );
	return lines;
}

// Width of an element's content box, following resizes. Zero until measured
// (and in environments without ResizeObserver).
function useContentWidth() {
	const ref = useRef( null );
	const [ width, setWidth ] = useState( 0 );
	useEffect( () => {
		const element = ref.current;
		if ( ! element || typeof window.ResizeObserver === 'undefined' ) {
			return undefined;
		}
		const observer = new window.ResizeObserver( ( [ entry ] ) =>
			setWidth( Math.round( entry.contentRect.width ) )
		);
		observer.observe( element );
		return () => observer.disconnect();
	}, [] );
	return [ ref, width ];
}

// One wrapped, vertically centred name on the category axis.
function CategoryAxisTick( { x, y, payload, labelLines } ) {
	const lines = labelLines.get( payload?.value ) || [
		String( payload?.value ?? '' ),
	];
	const firstLineOffset =
		( -( lines.length - 1 ) * AXIS_LABEL_LINE_HEIGHT ) / 2;
	return (
		<text
			x={ x }
			y={ y }
			textAnchor="end"
			dominantBaseline="central"
			fill="#50575e"
			fontSize={ AXIS_LABEL_FONT_SIZE }
		>
			{ lines.map( ( line, index ) => (
				<tspan
					key={ index }
					x={ x }
					dy={
						index === 0 ? firstLineOffset : AXIS_LABEL_LINE_HEIGHT
					}
				>
					{ line }
				</tspan>
			) ) }
		</text>
	);
}

/**
 * Size a horizontal bar chart to its container so every category name shows
 * in full.
 *
 * @param {Array<[string, string[]]>} categories Category keys with their texts;
 *                                               each text starts a new line.
 * @return {Object} Container ref, axis width, lines per category and height.
 */
function useCategoryAxis( categories ) {
	const [ containerRef, containerWidth ] = useContentWidth();
	// The name column takes a share of the card, within readable bounds; a
	// narrow card gives names half its width so they need fewer lines.
	const axisShare = containerWidth && containerWidth < 400 ? 0.5 : 0.4;
	const axisWidth = containerWidth
		? Math.min(
				240,
				Math.max( 96, Math.round( containerWidth * axisShare ) )
			)
		: 160;
	const charsPerLine = Math.floor(
		( axisWidth - 12 ) / AXIS_LABEL_CHAR_WIDTH
	);
	const labelLines = new Map(
		categories.map( ( [ key, texts ] ) => [
			key,
			texts.flatMap( ( text ) => wrapLabel( text, charsPerLine ) ),
		] )
	);
	const maxLines = Math.max(
		1,
		...[ ...labelLines.values() ].map( ( lines ) => lines.length )
	);
	const rowHeight = Math.max(
		BAR_ROW_MIN_HEIGHT,
		maxLines * AXIS_LABEL_LINE_HEIGHT + BAR_ROW_PADDING
	);
	return {
		containerRef,
		axisWidth,
		labelLines,
		maxLines,
		height: categories.length * rowHeight + VALUE_AXIS_HEIGHT,
	};
}

// Confirmed tickets per activity, as horizontal bars with full, wrapped names.
function TicketsPerActivityChart( { data } ) {
	const { containerRef, axisWidth, labelLines, maxLines, height } =
		useCategoryAxis( data.map( ( { name } ) => [ name, [ name ] ] ) );
	return (
		<div
			ref={ containerRef }
			className="fair-event-statistics__activity-chart"
			data-label-lines={ maxLines }
		>
			<ResponsiveContainer width="100%" height={ height }>
				<BarChart
					data={ data }
					layout="vertical"
					margin={ { left: 0, right: 24 } }
					barCategoryGap="20%"
				>
					<CartesianGrid strokeDasharray="3 3" />
					<XAxis type="number" allowDecimals={ false } />
					<YAxis
						type="category"
						dataKey="name"
						width={ axisWidth }
						interval={ 0 }
						tick={ ( tickProps ) => (
							<CategoryAxisTick
								{ ...tickProps }
								labelLines={ labelLines }
							/>
						) }
					/>
					<Tooltip />
					<Bar
						dataKey="count"
						name={ __( 'Tickets', 'fair-events' ) }
						fill={ BAR_COLOR }
						maxBarSize={ 32 }
					/>
				</BarChart>
			</ResponsiveContainer>
		</div>
	);
}

// The ticket sale periods running during a week, as one label; empty when none.
const getSalePeriodsLabel = ( week ) =>
	( week.sale_periods || [] ).join( ' / ' );

// A week's dates with its sale periods, for text on a single line.
function getWeekText( week ) {
	const periods = getSalePeriodsLabel( week );
	return periods
		? sprintf(
				/* translators: 1: date range of the week, for example 16–22 Jun 2026, 2: names of the ticket sale periods in that week. */
				__( '%1$s (%2$s)', 'fair-events' ),
				week.label,
				periods
			)
		: week.label;
}

// Sales per calendar week, oldest first, as horizontal bars: a row per week
// keeps every date range and value readable at any width, without hovering.
function WeeklyChart( { weeks, dataKey, name, formatValue = String } ) {
	const { containerRef, axisWidth, labelLines, height } = useCategoryAxis(
		weeks.map( ( week ) => [
			week.start_date,
			[ week.label, getSalePeriodsLabel( week ) ].filter( Boolean ),
		] )
	);
	const longestValue = Math.max(
		0,
		...weeks.map( ( week ) => formatValue( week[ dataKey ] ).length )
	);
	return (
		<div
			ref={ containerRef }
			className="fair-event-statistics__weekly-chart"
		>
			{ /* Screen readers get the same figures as a table. */ }
			<div aria-hidden="true">
				<ResponsiveContainer width="100%" height={ height }>
					<BarChart
						data={ weeks }
						layout="vertical"
						accessibilityLayer={ false }
						margin={ {
							left: 0,
							// Room for the value beside the longest bar.
							right: longestValue * AXIS_LABEL_CHAR_WIDTH + 16,
						} }
						barCategoryGap="20%"
					>
						<CartesianGrid
							strokeDasharray="3 3"
							horizontal={ false }
						/>
						<XAxis
							type="number"
							allowDecimals={ dataKey !== 'tickets' }
							tickFormatter={ formatValue }
							minTickGap={ 16 }
						/>
						<YAxis
							type="category"
							dataKey="start_date"
							width={ axisWidth }
							interval={ 0 }
							tick={ ( tickProps ) => (
								<CategoryAxisTick
									{ ...tickProps }
									labelLines={ labelLines }
								/>
							) }
						/>
						<Tooltip
							formatter={ formatValue }
							labelFormatter={ ( startDate ) => {
								const week = weeks.find(
									( { start_date: start } ) =>
										start === startDate
								);
								return week && getWeekText( week );
							} }
						/>
						<Bar
							dataKey={ dataKey }
							name={ name }
							fill={ BAR_COLOR }
							maxBarSize={ 32 }
							isAnimationActive={ false }
							// Recharts prints no value beside a bar without
							// a size; weeks without sales show their zero.
							minPointSize={ 1 }
						>
							<LabelList
								dataKey={ dataKey }
								position="right"
								formatter={ formatValue }
								fill="#1e1e1e"
								fontSize={ AXIS_LABEL_FONT_SIZE }
							/>
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
			<VisuallyHidden { ...{ [ EXPORT_IGNORE_ATTRIBUTE ]: 'true' } }>
				<table>
					<thead>
						<tr>
							<th scope="col">{ __( 'Week', 'fair-events' ) }</th>
							<th scope="col">{ name }</th>
						</tr>
					</thead>
					<tbody>
						{ weeks.map( ( week ) => (
							<tr key={ week.start_date }>
								<th scope="row">{ getWeekText( week ) }</th>
								<td>{ formatValue( week[ dataKey ] ) }</td>
							</tr>
						) ) }
					</tbody>
				</table>
			</VisuallyHidden>
		</div>
	);
}

// Switches the sales charts between their two views.
function SalesViewControl( { value, onChange, disabled } ) {
	const views = [
		{ id: VIEW_CUMULATIVE, label: __( 'Cumulative', 'fair-events' ) },
		{ id: VIEW_WEEKLY, label: __( 'Weekly', 'fair-events' ) },
	];
	return (
		<div
			className="fair-event-statistics__view"
			role="group"
			aria-label={ __( 'Sales view', 'fair-events' ) }
		>
			{ views.map( ( { id, label } ) => (
				<Button
					key={ id }
					__next40pxDefaultSize
					variant="secondary"
					isPressed={ value === id }
					accessibleWhenDisabled
					disabled={ disabled }
					onClick={ () => onChange( id ) }
				>
					{ label }
				</Button>
			) ) }
		</div>
	);
}

// Holds a sales chart's place while the selected range loads.
function ChartPlaceholder() {
	return (
		<div className="fair-event-statistics__chart-placeholder">
			<Spinner />
		</div>
	);
}

// Where a scope stands against its limit.
function getCapacityState( { capacity, taken } ) {
	if ( capacity === null || capacity === undefined ) {
		return 'unlimited';
	}
	if ( taken > capacity ) {
		return 'over';
	}
	return taken === capacity ? 'full' : 'available';
}

// One scope's places taken against its limit: a bar plus the same figures as
// text, so nothing depends on reading the bar or its color.
function CapacityRow( { name, figures } ) {
	const { taken, capacity, remaining, over } = figures;
	const state = getCapacityState( figures );
	const fill =
		capacity > 0 ? Math.min( 100, ( taken / capacity ) * 100 ) : 100;
	return (
		<li
			className={ `fair-event-statistics__capacity-row is-${ state }` }
			data-capacity-state={ state }
		>
			<div className="fair-event-statistics__capacity-heading">
				{ name && (
					<strong className="fair-event-statistics__capacity-name">
						{ name }
					</strong>
				) }
				{ state === 'full' && (
					<span className="fair-event-statistics__capacity-badge">
						{ __( 'Full', 'fair-events' ) }
					</span>
				) }
				{ state === 'over' && (
					<span className="fair-event-statistics__capacity-badge">
						{ sprintf(
							/* translators: %d: number of places taken beyond the capacity limit. */
							_n(
								'Over capacity by %d place',
								'Over capacity by %d places',
								over,
								'fair-events'
							),
							over
						) }
					</span>
				) }
			</div>
			{ state !== 'unlimited' && (
				<div
					className="fair-event-statistics__capacity-bar"
					aria-hidden="true"
				>
					<div
						className="fair-event-statistics__capacity-fill"
						style={ { width: `${ fill }%` } }
					/>
				</div>
			) }
			<dl className="fair-event-statistics__capacity-figures">
				<div>
					<dt>{ __( 'Places taken', 'fair-events' ) }</dt>
					<dd>{ taken }</dd>
				</div>
				<div>
					<dt>{ __( 'Capacity', 'fair-events' ) }</dt>
					<dd>
						{ state === 'unlimited'
							? __( 'Unlimited', 'fair-events' )
							: capacity }
					</dd>
				</div>
				{ state !== 'unlimited' && (
					<div>
						<dt>{ __( 'Remaining', 'fair-events' ) }</dt>
						<dd>{ remaining }</dd>
					</div>
				) }
			</dl>
		</li>
	);
}

function CapacityList( { rows } ) {
	return (
		<ul className="fair-event-statistics__capacity-list">
			{ rows.map( ( row ) => (
				<CapacityRow
					key={ row.id }
					name={ row.name || `#${ row.id }` }
					figures={ row }
				/>
			) ) }
		</ul>
	);
}

/**
 * Statistics for one event date.
 *
 * @param {Object}  props
 * @param {number}  props.eventDateId      Event date to report on.
 * @param {string}  [props.eventTitle]     Live title from Manage Event.
 * @param {boolean} [props.showEventHeading] Name the event and its date above
 *                                         the figures (the standalone page has
 *                                         no Manage Event header doing it).
 */
export default function EventStatistics( {
	eventDateId,
	eventTitle,
	showEventHeading = false,
} ) {
	const [ exportingChart, setExportingChart ] = useState( null );
	const [ exportError, setExportError ] = useState( '' );
	// Guards against a second activation landing before the busy state renders.
	const exportInFlight = useRef( false );
	const [ statistics, setStatistics ] = useState( null );
	const [ statisticsLoading, setStatisticsLoading ] = useState( true );
	const [ statisticsError, setStatisticsError ] = useState( '' );
	const [ historyDays, setHistoryDays ] = useState( DEFAULT_HISTORY_DAYS );
	const [ salesView, setSalesView ] = useState( VIEW_CUMULATIVE );
	const [ reloadCount, setReloadCount ] = useState( 0 );

	useEffect( () => {
		if ( ! eventDateId ) {
			setStatisticsLoading( false );
			return;
		}
		// Only the latest request may update the view: a slower response for
		// an earlier range or event must not replace the current one.
		let isCurrent = true;
		setStatisticsLoading( true );
		setStatisticsError( '' );
		apiFetch( {
			path: `/fair-events/v1/event-dates/${ eventDateId }/statistics?history_days=${ historyDays }`,
		} )
			.then( ( response ) => isCurrent && setStatistics( response ) )
			.catch(
				( error ) =>
					isCurrent &&
					setStatisticsError(
						error?.message ||
							__(
								'Event sales statistics could not be loaded.',
								'fair-events'
							)
					)
			)
			.finally( () => isCurrent && setStatisticsLoading( false ) );
		return () => {
			isCurrent = false;
		};
	}, [ eventDateId, historyDays, reloadCount ] );

	// The sales charts show data only once it matches the selected range;
	// while it loads, or after it failed, earlier data would misrepresent it.
	let salesHistoryState = 'ready';
	if ( statisticsLoading ) {
		salesHistoryState = 'loading';
	} else if ( statisticsError ) {
		salesHistoryState = 'error';
	}

	const totalTickets =
		statistics?.total_tickets ?? statistics?.total_sales ?? 0;
	const activityData = useMemo(
		() =>
			( statistics?.tickets_per_activity || [] ).map( ( activity ) => ( {
				name: activity.name || `#${ activity.id }`,
				count: activity.count,
			} ) ),
		[ statistics?.tickets_per_activity ]
	);
	const distributionData = statistics?.activities_per_ticket || [];
	const ticketTypeCapacity = statistics?.ticket_type_capacity || [];
	const activityCapacity = statistics?.activity_capacity || [];
	const incompleteBackfills = statistics?.incomplete_ticket_backfills || 0;
	const currencyFormatter = useMemo(
		() =>
			new Intl.NumberFormat( undefined, {
				style: 'currency',
				currency: statistics?.currency || 'EUR',
			} ),
		[ statistics?.currency ]
	);
	const formatCurrency = ( value ) => currencyFormatter.format( value );
	// Responses from before the revenue states had an amount whenever they
	// had a response.
	const revenueState = statistics?.revenue_state || 'available';
	const revenueAvailable =
		revenueState !== 'unavailable' &&
		statistics?.total_sales_amount !== null &&
		statistics?.total_sales_amount !== undefined;

	// Prefer the live Manage Event title; the standalone Statistics page has
	// only the value the API returned.
	const eventName = getEventDisplayTitle(
		eventTitle?.trim() || statistics?.event_name
	);
	const isWeekly = salesView === VIEW_WEEKLY;
	const salesChartTitle = isWeekly
		? __( 'Tickets sold per week', 'fair-events' )
		: __( 'Cumulative tickets sold', 'fair-events' );
	const salesAmountChartTitle = isWeekly
		? __( 'Sales amount per week', 'fair-events' )
		: __( 'Cumulative sales amount', 'fair-events' );
	const salesAmountName = __( 'Net sales amount', 'fair-events' );
	const weeklySeries = statistics?.weekly_series || [];

	const downloadChart = async ( chartTitle, cardElement ) => {
		if ( exportInFlight.current || ! cardElement ) {
			return;
		}
		exportInFlight.current = true;
		setExportingChart( chartTitle );
		setExportError( '' );
		try {
			await downloadElementAsPng(
				cardElement,
				buildChartFilename( eventName, chartTitle )
			);
		} catch ( error ) {
			setExportError(
				__(
					'The chart image could not be downloaded. Please try again.',
					'fair-events'
				)
			);
		} finally {
			exportInFlight.current = false;
			setExportingChart( null );
		}
	};

	if ( statisticsLoading && ! statistics ) {
		return (
			<div style={ { padding: '24px', textAlign: 'center' } }>
				<Spinner />
			</div>
		);
	}

	const eventStartDate = statistics?.start_date
		? formatSiteLocalDate( statistics.start_date )
		: '';

	return (
		<div className="fair-event-statistics">
			{ showEventHeading && statistics && (
				<p className="fair-event-statistics__event-heading">
					{ eventStartDate
						? sprintf(
								/* translators: 1: event title, 2: event date. */
								__( '%1$s, %2$s', 'fair-events' ),
								eventName,
								eventStartDate
							)
						: eventName }
				</p>
			) }
			{ statisticsError && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={ [
						{
							label: __( 'Try again', 'fair-events' ),
							onClick: () =>
								setReloadCount( ( count ) => count + 1 ),
						},
					] }
				>
					{ statisticsError }
				</Notice>
			) }
			{ statistics && (
				<>
					{ ! revenueAvailable && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'Revenue isn’t available because payment information can’t be read: the payment tables are missing.',
								'fair-events'
							) }
						</Notice>
					) }
					{ revenueState === 'incomplete' && (
						<Notice
							status="warning"
							isDismissible={ false }
							actions={
								statistics.reconciliation_url
									? [
											{
												label: __(
													'Review payment history',
													'fair-events'
												),
												url: statistics.reconciliation_url,
											},
										]
									: []
							}
						>
							{ sprintf(
								/* translators: %d: number of paid payments not yet linked to this event's purchases. */
								_n(
									'Revenue is incomplete: %d paid payment isn’t linked to this event’s purchases yet. The total shows only linked payments.',
									'Revenue is incomplete: %d paid payments aren’t linked to this event’s purchases yet. The total shows only linked payments.',
									statistics.unresolved_payments || 0,
									'fair-events'
								),
								statistics.unresolved_payments || 0
							) }
						</Notice>
					) }
					{ statistics.excluded_currencies?.length > 0 && (
						<Notice status="warning" isDismissible={ false }>
							{ sprintf(
								/* translators: %s: comma-separated currency codes excluded from event revenue. */
								__(
									'Some payments were excluded because they use different currencies: %s.',
									'fair-events'
								),
								statistics.excluded_currencies.join( ', ' )
							) }
						</Notice>
					) }
					<Card>
						<CardBody>
							<div className="fair-event-statistics__summary">
								<strong style={ { fontSize: '24px' } }>
									{ sprintf(
										/* translators: %d: number of confirmed tickets. */
										_n(
											'%d ticket',
											'%d tickets',
											totalTickets,
											'fair-events'
										),
										totalTickets
									) }
								</strong>
								{ revenueAvailable ? (
									<strong style={ { fontSize: '24px' } }>
										{ formatCurrency(
											statistics.total_sales_amount
										) }
										{ revenueState === 'incomplete' && (
											<span className="fair-event-statistics__revenue-flag">
												{ __(
													'(incomplete)',
													'fair-events'
												) }
											</span>
										) }
									</strong>
								) : (
									<span className="fair-event-statistics__revenue-unavailable">
										{ __(
											'Revenue unavailable',
											'fair-events'
										) }
									</span>
								) }
								{ revenueAvailable &&
									statistics.series_pass_revenue > 0 && (
										<span>
											{ sprintf(
												/* translators: %s: formatted amount of whole-series pass revenue covering this occurrence. */
												__(
													'Plus %s from series passes, counted on the series’ first date',
													'fair-events'
												),
												formatCurrency(
													statistics.series_pass_revenue
												)
											) }
										</span>
									) }
								{ statistics.days_until_start !== null && (
									<span>
										{ sprintf(
											/* translators: %d: calendar days until the event. */
											_n(
												'%d day until the event',
												'%d days until the event',
												statistics.days_until_start,
												'fair-events'
											),
											statistics.days_until_start
										) }
									</span>
								) }
							</div>
							{ totalTickets === 0 && (
								<p className="fair-event-statistics__empty">
									{ __(
										'No tickets have been confirmed for this date yet. The charts fill in as tickets are confirmed.',
										'fair-events'
									) }
								</p>
							) }
						</CardBody>
					</Card>

					<p className="fair-event-statistics__section-intro">
						{ __(
							'Counts confirmed tickets only. Pending, failed, expired and cancelled tickets are not included. A refunded ticket counts until it is cancelled.',
							'fair-events'
						) }
					</p>
					{ incompleteBackfills > 0 && (
						<Notice status="warning" isDismissible={ false }>
							{ sprintf(
								/* translators: %d: number of purchases with missing ticket records. */
								_n(
									'%d purchase has fewer ticket records than tickets bought. Its missing tickets are not counted until their records are created.',
									'%d purchases have fewer ticket records than tickets bought. Their missing tickets are not counted until their records are created.',
									incompleteBackfills,
									'fair-events'
								),
								incompleteBackfills
							) }
						</Notice>
					) }

					{ exportError && (
						<Notice
							status="error"
							onRemove={ () => setExportError( '' ) }
						>
							{ exportError }
						</Notice>
					) }
					<div className="fair-event-statistics__history">
						<SelectControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							label={ __( 'Sales history', 'fair-events' ) }
							value={ String( historyDays ) }
							options={ HISTORY_DAYS.map( ( days ) => ( {
								value: String( days ),
								label: getHistoryLabel( days ),
							} ) ) }
							// An export captures the charts on screen, so the
							// range and view stay fixed until it finishes.
							disabled={ exportingChart !== null }
							onChange={ ( value ) =>
								setHistoryDays( Number( value ) )
							}
						/>
						<SalesViewControl
							value={ salesView }
							onChange={ setSalesView }
							disabled={ exportingChart !== null }
						/>
					</div>
					{ isWeekly && (
						<p className="fair-event-statistics__section-intro">
							{ __(
								'Shows every completed week within the selected period, and the week the event ends in. Sales count in the week they were made.',
								'fair-events'
							) }
						</p>
					) }
					{ salesHistoryState !== 'error' && (
						<div
							className="fair-event-statistics__chart-pair fair-event-statistics__sales-charts"
							aria-busy={ salesHistoryState === 'loading' }
						>
							<ChartCard
								title={ salesChartTitle }
								eventName={ eventName }
								period={ getHistoryLabel( historyDays ) }
								onDownload={ ( card ) =>
									downloadChart( salesChartTitle, card )
								}
								isDownloadDisabled={
									exportingChart !== null ||
									salesHistoryState !== 'ready'
								}
								isDownloading={
									exportingChart === salesChartTitle
								}
							>
								{ salesHistoryState === 'ready' && isWeekly && (
									<WeeklyChart
										weeks={ weeklySeries }
										dataKey="tickets"
										name={ __( 'Tickets', 'fair-events' ) }
									/>
								) }
								{ salesHistoryState === 'ready' &&
									! isWeekly && (
										<CumulativeChart
											series={ statistics.series }
											dataKey="total"
											name={ __(
												'Tickets',
												'fair-events'
											) }
										/>
									) }
								{ salesHistoryState !== 'ready' && (
									<ChartPlaceholder />
								) }
							</ChartCard>
							<ChartCard
								title={ salesAmountChartTitle }
								eventName={ eventName }
								period={ getHistoryLabel( historyDays ) }
								onDownload={ ( card ) =>
									downloadChart( salesAmountChartTitle, card )
								}
								isDownloadDisabled={
									exportingChart !== null ||
									salesHistoryState !== 'ready' ||
									! revenueAvailable
								}
								isDownloading={
									exportingChart === salesAmountChartTitle
								}
							>
								{ salesHistoryState === 'ready' &&
									! revenueAvailable && (
										<p className="fair-event-statistics__chart-note">
											{ __(
												'Revenue isn’t available because payment information can’t be read.',
												'fair-events'
											) }
										</p>
									) }
								{ salesHistoryState === 'ready' &&
									revenueAvailable && (
										<>
											{ isWeekly ? (
												<WeeklyChart
													weeks={ weeklySeries }
													dataKey="amount"
													name={ salesAmountName }
													formatValue={
														formatCurrency
													}
												/>
											) : (
												<CumulativeChart
													series={
														statistics.amount_series
													}
													dataKey="amount"
													name={ salesAmountName }
													valueFormatter={
														formatCurrency
													}
												/>
											) }
											{ /* Inside the card so a download carries the caveat too. */ }
											{ revenueState === 'incomplete' && (
												<p className="fair-event-statistics__chart-note">
													{ __(
														'Incomplete: only payments linked to this event’s purchases are included.',
														'fair-events'
													) }
												</p>
											) }
										</>
									) }
								{ salesHistoryState !== 'ready' && (
									<ChartPlaceholder />
								) }
							</ChartCard>
						</div>
					) }

					<div className="fair-event-statistics__chart-pair fair-event-statistics__activity-charts">
						<ChartCard
							title={ __(
								'Tickets per activity',
								'fair-events'
							) }
						>
							{ activityData.length === 0 ? (
								<p>
									{ __(
										'No activities recorded for confirmed tickets.',
										'fair-events'
									) }
								</p>
							) : (
								<TicketsPerActivityChart
									data={ activityData }
								/>
							) }
						</ChartCard>

						<ChartCard
							title={ __(
								'Activities per ticket',
								'fair-events'
							) }
						>
							{ distributionData.length === 0 ? (
								<p>
									{ __(
										'No confirmed tickets to chart.',
										'fair-events'
									) }
								</p>
							) : (
								<ResponsiveContainer
									width="100%"
									height={ 280 }
								>
									<BarChart
										data={ distributionData }
										margin={ {
											left: 8,
											right: 24,
											bottom: 16,
										} }
									>
										<CartesianGrid strokeDasharray="3 3" />
										<XAxis
											dataKey="activities"
											allowDecimals={ false }
											label={ {
												value: __(
													'Activities per ticket',
													'fair-events'
												),
												position: 'insideBottom',
												offset: -4,
											} }
										/>
										<YAxis allowDecimals={ false } />
										<Tooltip />
										<Bar
											dataKey="tickets"
											name={ __(
												'Tickets',
												'fair-events'
											) }
											fill={ BAR_COLOR }
										/>
									</BarChart>
								</ResponsiveContainer>
							) }
						</ChartCard>
					</div>

					{ statistics.event_capacity && (
						<>
							<p className="fair-event-statistics__section-intro fair-event-statistics__capacity-intro">
								{ __(
									'Capacity shows the places taken right now: confirmed tickets and tickets held while their payment is in progress. This can be more than the confirmed tickets sold.',
									'fair-events'
								) }
							</p>
							<ChartCard
								title={ __( 'Event capacity', 'fair-events' ) }
							>
								<ul className="fair-event-statistics__capacity-list">
									<CapacityRow
										figures={ statistics.event_capacity }
									/>
								</ul>
							</ChartCard>
							<ChartCard
								title={ __(
									'Capacity by ticket type',
									'fair-events'
								) }
							>
								{ ticketTypeCapacity.length === 0 ? (
									<p>
										{ __(
											'This event has no ticket types.',
											'fair-events'
										) }
									</p>
								) : (
									<>
										{ ticketTypeCapacity.some(
											( row ) => row.series_wide
										) && (
											<p className="fair-event-statistics__capacity-note">
												{ __(
													'Each ticket type has one limit for the whole series, so these places are counted across all its dates.',
													'fair-events'
												) }
											</p>
										) }
										<CapacityList
											rows={ ticketTypeCapacity }
										/>
									</>
								) }
							</ChartCard>
							<ChartCard
								title={ __(
									'Capacity by activity',
									'fair-events'
								) }
							>
								{ activityCapacity.length === 0 ? (
									<p>
										{ __(
											'This event has no activities.',
											'fair-events'
										) }
									</p>
								) : (
									<CapacityList rows={ activityCapacity } />
								) }
							</ChartCard>
						</>
					) }
				</>
			) }
		</div>
	);
}
