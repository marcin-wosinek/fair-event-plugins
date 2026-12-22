/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import {
	act,
	configure,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventStatistics, { wrapLabel } from '../EventStatistics.js';
import { downloadElementAsPng } from '../exportChartImage.js';

jest.mock( '@wordpress/api-fetch' );

// WordPress Notice speaks its text into a shared live region that outlives
// each test; queries look at the rendered statistics only.
configure( { defaultIgnore: 'script, style, .a11y-speak-region' } );

// Image generation is covered in exportChartImage.test.js; here we only care
// which card is captured and under which filename.
jest.mock( '../exportChartImage.js', () => ( {
	...jest.requireActual( '../exportChartImage.js' ),
	downloadElementAsPng: jest.fn(),
} ) );

// recharts needs ResizeObserver / a sized container that jsdom doesn't provide,
// and renders SVG internals that aren't this component's concern. Stub the
// chart primitives so the test can focus on our headings, notice, and states.
jest.mock( 'recharts', () => {
	const Passthrough = ( { children } ) => <div>{ children }</div>;
	const AreaChart = ( { children, data } ) => (
		<div data-testid="area-chart" data-series={ JSON.stringify( data ) }>
			{ children }
		</div>
	);
	const Area = ( props ) => (
		<div
			data-testid={ `${ props.dataKey }-area` }
			data-props={ JSON.stringify( props ) }
		/>
	);
	const ReferenceLine = ( props ) => (
		<div
			data-testid="future-reference-line"
			data-props={ JSON.stringify( props ) }
		/>
	);
	const BarChart = ( { children, data } ) => (
		<div data-testid="bar-chart" data-series={ JSON.stringify( data ) }>
			{ children }
		</div>
	);
	const Bar = ( { children, ...props } ) => (
		<div
			data-testid={ `${ props.dataKey }-bar` }
			data-props={ JSON.stringify( props ) }
		>
			{ children }
		</div>
	);
	const LabelList = ( { dataKey } ) => (
		<div data-testid={ `${ dataKey }-labels` } />
	);
	const Empty = () => null;
	return {
		ResponsiveContainer: Passthrough,
		BarChart,
		AreaChart,
		Bar,
		Area,
		LabelList,
		ReferenceLine,
		XAxis: Empty,
		YAxis: Empty,
		Tooltip: Empty,
		CartesianGrid: Empty,
	};
} );

describe( 'EventStatistics component', () => {
	beforeEach( () => {
		jest.resetAllMocks();
	} );

	function mockApi( statistics = {} ) {
		apiFetch.mockImplementation( () =>
			Promise.resolve( {
				total_tickets: 3,
				total_sales: 3,
				currency: 'EUR',
				total_sales_amount: 12.5,
				excluded_currencies: [],
				days_until_start: 5,
				series: [
					{ date: '2026-06-14', label: '1 day before', total: 0 },
					{ date: '2026-06-15', label: 'Day of event', total: 3 },
				],
				amount_series: [
					{ date: '2026-06-14', label: '1 day before', amount: 0 },
					{ date: '2026-06-15', label: 'Day of event', amount: 12.5 },
				],
				tickets_per_activity: [
					{ id: 1, name: 'Yoga', count: 2 },
					{ id: 7, name: '', count: 1 },
				],
				activities_per_ticket: [
					{ activities: 0, tickets: 1 },
					{ activities: 1, tickets: 1 },
					{ activities: 2, tickets: 1 },
				],
				incomplete_ticket_backfills: 0,
				...statistics,
			} )
		);
	}

	it( 'renders ticket totals and both activity charts from one request', async () => {
		mockApi();

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '3 tickets' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Tickets per activity' )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Activities per ticket' )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Cumulative tickets sold' )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'Cumulative sales amount' )
		).toBeInTheDocument();
		expect( screen.getByText( /€\s?12[.,]50/ ) ).toBeInTheDocument();
		expect(
			screen.getByText( '5 days until the event' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/event-dates/42/statistics?history_days=30',
		} );
		expect(
			screen.getByText( /Counts confirmed tickets only/ )
		).toBeInTheDocument();

		const [ activityChart, distributionChart ] =
			screen.getAllByTestId( 'bar-chart' );
		expect( JSON.parse( activityChart.dataset.series ) ).toEqual( [
			{ name: 'Yoga', count: 2 },
			{ name: '#7', count: 1 },
		] );
		expect( JSON.parse( distributionChart.dataset.series ) ).toEqual( [
			{ activities: 0, tickets: 1 },
			{ activities: 1, tickets: 1 },
			{ activities: 2, tickets: 1 },
		] );
		expect(
			JSON.parse( screen.getByTestId( 'count-bar' ).dataset.props )
		).toMatchObject( { name: 'Tickets' } );
		expect(
			JSON.parse( screen.getByTestId( 'tickets-bar' ).dataset.props )
		).toMatchObject( { name: 'Tickets' } );
		expect(
			JSON.parse( screen.getByTestId( 'total-area' ).dataset.props )
		).toMatchObject( { name: 'Tickets' } );
		expect( screen.queryByText( /fewer ticket records/ ) ).toBeNull();
	} );

	it( 'falls back to the older total_sales field', async () => {
		mockApi( { total_tickets: undefined, total_sales: 1 } );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '1 ticket' ) ).toBeInTheDocument();
	} );

	it( 'renders zero tickets with activity empty states', async () => {
		mockApi( {
			total_tickets: 0,
			total_sales: 0,
			total_sales_amount: 0,
			days_until_start: null,
			series: [ { date: '2026-06-15', label: 'Day of event', total: 0 } ],
			amount_series: [
				{ date: '2026-06-15', label: 'Day of event', amount: 0 },
			],
			tickets_per_activity: [],
			activities_per_ticket: [],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '0 tickets' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'No activities recorded for confirmed tickets.' )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'No confirmed tickets to chart.' )
		).toBeInTheDocument();
		expect( screen.queryByTestId( 'bar-chart' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByText( /until the event/ )
		).not.toBeInTheDocument();
		expect(
			screen.getByText(
				/No tickets have been confirmed for this date yet/
			)
		).toBeInTheDocument();
	} );

	it( 'shows the empty-state line only while no ticket is confirmed', async () => {
		mockApi();

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '3 tickets' ) ).toBeInTheDocument();
		expect(
			screen.queryByText( /No tickets have been confirmed/ )
		).not.toBeInTheDocument();
	} );

	it( 'shows a zero-activity bucket while no ticket chose an activity', async () => {
		mockApi( {
			tickets_per_activity: [],
			activities_per_ticket: [ { activities: 0, tickets: 3 } ],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		const [ distributionChart ] =
			await screen.findAllByTestId( 'bar-chart' );
		expect( JSON.parse( distributionChart.dataset.series ) ).toEqual( [
			{ activities: 0, tickets: 3 },
		] );
		expect(
			screen.getByText( 'No activities recorded for confirmed tickets.' )
		).toBeInTheDocument();
	} );

	it( 'warns about purchases with missing ticket records', async () => {
		mockApi( { incomplete_ticket_backfills: 1 } );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect(
			(
				await screen.findAllByText(
					'1 purchase has fewer ticket records than tickets bought. Its missing tickets are not counted until their records are created.'
				)
			).length
		).toBeGreaterThan( 0 );
	} );

	it( 'renders future points with a dashed horizon after the solid area', async () => {
		const series = [
			{ date: '2026-06-12', label: '4 days before the event', total: 1 },
			{ date: '2026-06-13', label: '3 days before the event', total: 2 },
			{
				date: '2026-06-14',
				label: '2 days before the event',
				total: null,
			},
			{ date: '2026-06-16', label: 'Day of the event', total: null },
		];
		mockApi( {
			total_sales: 2,
			days_until_start: 3,
			series,
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		const chart = ( await screen.findAllByTestId( 'area-chart' ) )[ 0 ];
		const chartSeries = JSON.parse( chart.dataset.series );
		expect( chartSeries ).toEqual( series );
		expect( chartSeries.at( -1 ).date ).toBe( '2026-06-16' );
		expect(
			JSON.parse( screen.getByTestId( 'total-area' ).dataset.props )
		).toMatchObject( { dataKey: 'total' } );
		expect(
			JSON.parse(
				screen.getAllByTestId( 'future-reference-line' )[ 0 ].dataset
					.props
			)
		).toMatchObject( {
			segment: [
				{ x: '3 days before the event', y: 2 },
				{ x: 'Day of the event', y: 2 },
			],
			strokeDasharray: '5 5',
		} );
	} );

	it( 'omits the dashed horizon for a completed series', async () => {
		mockApi( {
			days_until_start: null,
			series: [
				{ date: '2026-06-15', label: '1st day', total: 1 },
				{ date: '2026-06-16', label: '2nd day', total: 2 },
			],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		await screen.findAllByTestId( 'area-chart' );
		expect(
			screen.queryByTestId( 'future-reference-line' )
		).not.toBeInTheDocument();
	} );

	it( 'renders the amount series, zero, and currency warning', async () => {
		const amountSeries = [
			{ date: '2026-06-14', label: '1 day before', amount: 0 },
			{ date: '2026-06-15', label: 'Day of event', amount: null },
		];
		mockApi( {
			total_sales_amount: 0,
			amount_series: amountSeries,
			excluded_currencies: [ 'USD' ],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( /€\s?0[.,]00/ ) ).toBeInTheDocument();
		expect(
			screen.getByText( /different currencies: USD/ )
		).toBeInTheDocument();
		expect(
			JSON.parse( screen.getByTestId( 'amount-area' ).dataset.props )
		).toMatchObject( { dataKey: 'amount', name: 'Net sales amount' } );
		expect(
			JSON.parse(
				screen.getAllByTestId( 'area-chart' )[ 1 ].dataset.series
			)
		).toEqual( amountSeries );
	} );

	it( 'shows unavailable revenue without an amount, distinct from zero', async () => {
		mockApi( {
			revenue_state: 'unavailable',
			total_sales_amount: null,
			amount_series: [
				{ date: '2026-06-14', label: '1 day before', amount: null },
			],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect(
			await screen.findByText( 'Revenue unavailable' )
		).toBeInTheDocument();
		expect( screen.queryByText( /€/ ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( /the payment tables are missing/ )
		).toBeInTheDocument();
		expect( screen.queryByTestId( 'amount-area' ) ).not.toBeInTheDocument();
		expect( screen.getByText( '3 tickets' ) ).toBeInTheDocument();
		const [ ticketsDownload, amountDownload ] = screen.getAllByRole(
			'button',
			{ name: 'Download PNG' }
		);
		expect( ticketsDownload ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( amountDownload ).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'marks incomplete revenue with the unresolved count and a review link', async () => {
		mockApi( {
			revenue_state: 'incomplete',
			total_sales_amount: 12.5,
			unresolved_payments: 2,
			reconciliation_url:
				'http://example.com/wp-admin/admin.php?page=fair-events-payment-history',
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect(
			await screen.findByText( /2 paid payments aren’t linked/ )
		).toBeInTheDocument();
		expect( screen.getByText( '(incomplete)' ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Review payment history' } )
		).toHaveAttribute(
			'href',
			'http://example.com/wp-admin/admin.php?page=fair-events-payment-history'
		);
		expect(
			screen.getByText(
				'Incomplete: only payments linked to this event’s purchases are included.'
			)
		).toBeInTheDocument();
	} );

	it( 'shows covering series pass revenue apart from the total', async () => {
		mockApi( {
			revenue_state: 'available',
			total_sales_amount: 12.5,
			series_pass_revenue: 80,
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect(
			await screen.findByText( /Plus €\s?80[.,]00 from series passes/ )
		).toBeInTheDocument();
		expect( screen.getByText( /€\s?12[.,]50/ ) ).toBeInTheDocument();
	} );

	// What a site with Fair Events alone answers for an empty event (#2112):
	// Events readers, no payment information, nothing configured.
	it( 'renders an empty event on a Fair Events-only site', async () => {
		mockApi( {
			total_tickets: 0,
			total_sales: 0,
			total_sales_amount: null,
			revenue_state: 'unavailable',
			series: [ { date: '2026-06-15', label: 'Day of event', total: 0 } ],
			amount_series: [
				{ date: '2026-06-15', label: 'Day of event', amount: null },
			],
			tickets_per_activity: [],
			activities_per_ticket: [],
			event_capacity: {
				taken: 0,
				capacity: null,
				remaining: null,
				over: 0,
			},
			ticket_type_capacity: [],
			activity_capacity: [],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '0 tickets' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Revenue unavailable' ) ).toBeInTheDocument();
		expect( screen.queryByText( /€/ ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( /No tickets have been confirmed/ )
		).toBeInTheDocument();
		expect( screen.getByText( 'Event capacity' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'This event has no ticket types.' )
		).toBeInTheDocument();
		expect(
			screen.getByText( 'This event has no activities.' )
		).toBeInTheDocument();
		const [ ticketsDownload, amountDownload ] = screen.getAllByRole(
			'button',
			{ name: 'Download PNG' }
		);
		expect( ticketsDownload ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( amountDownload ).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'shows zero revenue as an amount when payment information is readable', async () => {
		mockApi( {
			total_tickets: 0,
			total_sales: 0,
			total_sales_amount: 0,
			revenue_state: 'available',
			amount_series: [
				{ date: '2026-06-15', label: 'Day of event', amount: 0 },
			],
		} );

		render( <EventStatistics eventDateId={ 42 } /> );

		expect( await screen.findByText( '0 tickets' ) ).toBeInTheDocument();
		expect( screen.getByText( /€\s?0[.,]00/ ) ).toBeInTheDocument();
		expect(
			screen.queryByText( 'Revenue unavailable' )
		).not.toBeInTheDocument();
		expect(
			screen.queryByText( /the payment tables are missing/ )
		).not.toBeInTheDocument();
	} );

	it( 'retries a failed first load and then shows the statistics', async () => {
		apiFetch.mockRejectedValueOnce( new Error( 'Statistics unavailable' ) );
		mockApi();

		render( <EventStatistics eventDateId={ 42 } /> );

		const retry = await screen.findByRole( 'button', {
			name: 'Try again',
		} );
		expect( screen.queryByText( '3 tickets' ) ).toBeNull();
		await act( async () => {
			fireEvent.click( retry );
		} );

		expect( await screen.findByText( '3 tickets' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Try again' } )
		).toBeNull();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'names the event and its date only when asked to', async () => {
		mockApi( { event_name: 'Spring Dance', start_date: '2026-06-15' } );

		const { unmount } = render(
			<EventStatistics eventDateId={ 42 } showEventHeading />
		);

		expect(
			await screen.findByText( /^Spring Dance, .*2026/ )
		).toBeInTheDocument();
		unmount();

		render( <EventStatistics eventDateId={ 42 } /> );
		expect( await screen.findByText( '3 tickets' ) ).toBeInTheDocument();
		expect( screen.queryByText( /^Spring Dance, / ) ).toBeNull();
	} );

	it( 'shows statistics failures', async () => {
		apiFetch.mockRejectedValue( new Error( 'Statistics unavailable' ) );

		render( <EventStatistics eventDateId={ 42 } /> );

		await waitFor( () =>
			expect(
				screen.getAllByText( 'Statistics unavailable' ).length
			).toBeGreaterThan( 0 )
		);
		expect( screen.queryByText( 'Tickets per activity' ) ).toBeNull();
	} );
} );

describe( 'EventStatistics chart downloads', () => {
	const salesResponse = {
		event_name: 'Summer Retreat',
		total_tickets: 1,
		total_sales: 1,
		currency: 'EUR',
		total_sales_amount: 12.5,
		tickets_per_activity: [ { id: 1, name: 'Yoga', count: 1 } ],
		activities_per_ticket: [ { activities: 1, tickets: 1 } ],
		excluded_currencies: [],
		days_until_start: 5,
		series: [
			{ date: '2026-06-14', label: '1 day before', total: 0 },
			{ date: '2026-06-15', label: 'Day of event', total: 1 },
		],
		amount_series: [
			{ date: '2026-06-14', label: '1 day before', amount: 0 },
			{ date: '2026-06-15', label: 'Day of event', amount: 12.5 },
		],
	};

	beforeEach( () => {
		jest.resetAllMocks();
		downloadElementAsPng.mockResolvedValue( undefined );
	} );

	function mockApi( statistics = {} ) {
		apiFetch.mockImplementation( () =>
			Promise.resolve( { ...salesResponse, ...statistics } )
		);
	}

	const cardFor = ( title ) =>
		screen
			.getByRole( 'heading', { name: title } )
			.closest( '.fair-event-statistics__chart-card' );

	async function renderStatistics( props = {} ) {
		render( <EventStatistics eventDateId={ 42 } { ...props } /> );
		await screen.findByText( 'Cumulative tickets sold' );
	}

	it( 'labels both sales charts with the live event title', async () => {
		mockApi();
		await renderStatistics( { eventTitle: 'Live Edited Title' } );

		expect(
			within( cardFor( 'Cumulative tickets sold' ) ).getByText(
				'Live Edited Title'
			)
		).toBeInTheDocument();
		expect(
			within( cardFor( 'Cumulative sales amount' ) ).getByText(
				'Live Edited Title'
			)
		).toBeInTheDocument();
	} );

	it( 'falls back to the API event name, then to the untitled label', async () => {
		mockApi();
		const { unmount } = render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Cumulative tickets sold' );
		expect( screen.getAllByText( 'Summer Retreat' ) ).toHaveLength( 2 );
		unmount();

		mockApi( { event_name: '' } );
		render( <EventStatistics eventDateId={ 42 } eventTitle="   " /> );
		await screen.findByText( 'Cumulative tickets sold' );
		expect( screen.getAllByText( '(untitled event)' ) ).toHaveLength( 2 );
	} );

	it( 'offers exactly two independent downloads, on the sales charts only', async () => {
		mockApi();
		await renderStatistics();

		expect(
			screen.getAllByRole( 'button', { name: 'Download PNG' } )
		).toHaveLength( 2 );
		[ 'Cumulative tickets sold', 'Cumulative sales amount' ].forEach(
			( title ) => {
				expect(
					within( cardFor( title ) ).getAllByRole( 'button', {
						name: 'Download PNG',
					} )
				).toHaveLength( 1 );
			}
		);
		[ 'Tickets per activity', 'Activities per ticket' ].forEach(
			( title ) => {
				const card = cardFor( title );
				expect(
					within( card ).queryByRole( 'button' )
				).not.toBeInTheDocument();
				expect(
					within( card ).queryByText( 'Summer Retreat' )
				).toBeNull();
			}
		);
	} );

	it( 'downloads only the selected card under a safe filename', async () => {
		mockApi();
		await renderStatistics( { eventTitle: 'Clase de Cerámica / 2026' } );

		fireEvent.click(
			within( cardFor( 'Cumulative sales amount' ) ).getByRole(
				'button',
				{
					name: 'Download PNG',
				}
			)
		);

		await waitFor( () =>
			expect( downloadElementAsPng ).toHaveBeenCalledTimes( 1 )
		);
		const [ element, filename ] = downloadElementAsPng.mock.calls[ 0 ];
		expect( element ).toBe( cardFor( 'Cumulative sales amount' ) );
		expect( element ).not.toBe( cardFor( 'Cumulative tickets sold' ) );
		expect( filename ).toBe(
			'clase-de-ceramica-2026-cumulative-sales-amount.png'
		);

		fireEvent.click(
			within( cardFor( 'Cumulative tickets sold' ) ).getByRole(
				'button',
				{
					name: 'Download PNG',
				}
			)
		);
		await waitFor( () =>
			expect( downloadElementAsPng ).toHaveBeenCalledTimes( 2 )
		);
		expect( downloadElementAsPng.mock.calls[ 1 ][ 0 ] ).toBe(
			cardFor( 'Cumulative tickets sold' )
		);
		expect( downloadElementAsPng.mock.calls[ 1 ][ 1 ] ).toBe(
			'clase-de-ceramica-2026-cumulative-tickets-sold.png'
		);
	} );

	it( 'marks the download control so it is left out of the image', async () => {
		mockApi();
		await renderStatistics();

		screen
			.getAllByRole( 'button', { name: 'Download PNG' } )
			.forEach( ( button ) => {
				expect( button ).toHaveAttribute( 'data-chart-export-ignore' );
			} );
	} );

	it( 'exports zero-ticket charts with their identifying labels', async () => {
		mockApi( {
			total_tickets: 0,
			total_sales: 0,
			total_sales_amount: 0,
			days_until_start: null,
			series: [ { date: '2026-06-15', label: 'Day of event', total: 0 } ],
			amount_series: [
				{ date: '2026-06-15', label: 'Day of event', amount: 0 },
			],
		} );
		await renderStatistics();

		const card = cardFor( 'Cumulative tickets sold' );
		expect(
			within( card ).getByText( 'Summer Retreat' )
		).toBeInTheDocument();
		fireEvent.click(
			within( card ).getByRole( 'button', { name: 'Download PNG' } )
		);

		await waitFor( () =>
			expect( downloadElementAsPng ).toHaveBeenCalledWith(
				card,
				'summer-retreat-cumulative-tickets-sold.png'
			)
		);
	} );

	it( 'reports a failed export without leaving the page', async () => {
		mockApi();
		downloadElementAsPng.mockRejectedValue( new Error( 'canvas tainted' ) );
		const originalHref = window.location.href;
		await renderStatistics();

		fireEvent.click(
			within( cardFor( 'Cumulative tickets sold' ) ).getByRole(
				'button',
				{
					name: 'Download PNG',
				}
			)
		);

		expect(
			( await screen.findAllByText( /could not be downloaded/ ) ).length
		).toBeGreaterThan( 0 );
		expect( window.location.href ).toBe( originalHref );
		// The tab stays usable: charts remain and another attempt is possible.
		expect(
			screen.getByText( 'Tickets per activity' )
		).toBeInTheDocument();
		screen
			.getAllByRole( 'button', { name: 'Download PNG' } )
			.forEach( ( button ) => expect( button ).not.toBeDisabled() );
	} );

	it( 'clears the error after a later successful export', async () => {
		mockApi();
		downloadElementAsPng.mockRejectedValueOnce(
			new Error( 'first fails' )
		);
		await renderStatistics();
		const button = within( cardFor( 'Cumulative tickets sold' ) ).getByRole(
			'button',
			{ name: 'Download PNG' }
		);

		fireEvent.click( button );
		await screen.findAllByText( /could not be downloaded/ );

		fireEvent.click( button );
		// Query the notice itself: Notice mirrors its text into a persistent
		// a11y live region that outlives the visible message.
		await waitFor( () =>
			expect(
				document.querySelector( '.components-notice.is-error' )
			).toBeNull()
		);
	} );

	it( 'ignores repeated activation while an export is running', async () => {
		mockApi();
		let finishExport;
		downloadElementAsPng.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishExport = resolve;
				} )
		);
		await renderStatistics();
		const [ first, second ] = screen.getAllByRole( 'button', {
			name: 'Download PNG',
		} );

		fireEvent.click( first );
		fireEvent.click( first );
		fireEvent.click( second );

		expect( downloadElementAsPng ).toHaveBeenCalledTimes( 1 );
		await waitFor( () =>
			expect( first ).toHaveAttribute( 'aria-disabled' )
		);
		expect( second ).toHaveAttribute( 'aria-disabled' );

		await act( async () => finishExport() );

		await waitFor( () =>
			expect( first ).not.toHaveAttribute( 'aria-disabled', 'true' )
		);
		fireEvent.click( second );
		expect( downloadElementAsPng ).toHaveBeenCalledTimes( 2 );
	} );
} );

describe( 'EventStatistics weekly view', () => {
	const weeklySeries = [
		{
			start_date: '2026-06-01',
			end_date: '2026-06-07',
			label: '1–7 Jun 2026',
			is_event_week: false,
			sale_periods: [],
			tickets: 2,
			amount: 12.5,
		},
		{
			start_date: '2026-06-08',
			end_date: '2026-06-14',
			label: '8–14 Jun 2026',
			is_event_week: false,
			sale_periods: [ 'Regular' ],
			tickets: 0,
			amount: 0,
		},
		{
			start_date: '2026-06-15',
			end_date: '2026-06-21',
			label: '15–21 Jun 2026',
			is_event_week: true,
			sale_periods: [ 'Regular', 'Event day' ],
			tickets: 1,
			amount: 5,
		},
	];
	const response = {
		event_name: 'Summer Retreat',
		total_tickets: 3,
		currency: 'EUR',
		total_sales_amount: 17.5,
		revenue_state: 'available',
		excluded_currencies: [],
		days_until_start: null,
		series: [ { date: '2026-06-15', label: 'Day of event', total: 3 } ],
		amount_series: [
			{ date: '2026-06-15', label: 'Day of event', amount: 17.5 },
		],
		weekly_series: weeklySeries,
		tickets_per_activity: [],
		activities_per_ticket: [],
	};

	beforeEach( () => {
		jest.resetAllMocks();
		downloadElementAsPng.mockResolvedValue( undefined );
	} );

	const mockApi = ( statistics = {} ) =>
		apiFetch.mockImplementation( () =>
			Promise.resolve( { ...response, ...statistics } )
		);
	const viewButton = ( name ) => screen.getByRole( 'button', { name } );
	const historySelect = () =>
		screen.getByRole( 'combobox', { name: 'Sales history' } );
	const cardFor = ( title ) =>
		screen
			.getByRole( 'heading', { name: title } )
			.closest( '.fair-event-statistics__chart-card' );
	const rowsOf = ( title ) =>
		within( cardFor( title ) )
			.getAllByRole( 'row' )
			.map( ( row ) =>
				[ ...row.children ].map( ( cell ) => cell.textContent )
			);

	async function renderWeekly() {
		render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Cumulative tickets sold' );
		fireEvent.click( viewButton( 'Weekly' ) );
	}

	it( 'opens on the cumulative view', async () => {
		mockApi();
		render( <EventStatistics eventDateId={ 42 } /> );

		await screen.findByText( 'Cumulative tickets sold' );
		expect(
			screen.getByRole( 'group', { name: 'Sales view' } )
		).toBeInTheDocument();
		expect( viewButton( 'Cumulative' ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect( viewButton( 'Weekly' ) ).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		expect( screen.queryByText( 'Tickets sold per week' ) ).toBeNull();
	} );

	it( 'shows each week’s range, sale periods, tickets and amount', async () => {
		mockApi();
		await renderWeekly();

		expect( rowsOf( 'Tickets sold per week' ) ).toEqual( [
			[ 'Week', 'Tickets' ],
			[ '1–7 Jun 2026', '2' ],
			[ '8–14 Jun 2026 (Regular)', '0' ],
			[ '15–21 Jun 2026 (Regular / Event day)', '1' ],
		] );
		expect( screen.queryByText( /event week/i ) ).toBeNull();
		const amounts = rowsOf( 'Sales amount per week' );
		expect( amounts.map( ( [ week ] ) => week ) ).toEqual(
			rowsOf( 'Tickets sold per week' ).map( ( [ week ] ) => week )
		);
		expect( amounts[ 1 ][ 1 ] ).toMatch( /€\s?12[.,]50/ );
		expect( amounts[ 2 ][ 1 ] ).toMatch( /€\s?0[.,]00/ );
		const chart = within( cardFor( 'Tickets sold per week' ) ).getByTestId(
			'bar-chart'
		);
		expect( JSON.parse( chart.dataset.series ) ).toEqual( weeklySeries );
		expect( screen.queryByTestId( 'area-chart' ) ).toBeNull();
		// The data came with the cumulative series.
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps the selected period when switching both ways', async () => {
		mockApi();
		await renderWeekly();
		await act( async () => {
			fireEvent.change( historySelect(), { target: { value: '90' } } );
		} );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/event-dates/42/statistics?history_days=90',
		} );
		expect(
			within( cardFor( 'Tickets sold per week' ) ).getByText(
				'From 90 days before the event'
			)
		).toBeInTheDocument();

		fireEvent.click( viewButton( 'Cumulative' ) );
		expect( historySelect() ).toHaveValue( '90' );
		expect(
			within( cardFor( 'Cumulative tickets sold' ) ).getByText(
				'From 90 days before the event'
			)
		).toBeInTheDocument();
		fireEvent.click( viewButton( 'Weekly' ) );
		expect( historySelect() ).toHaveValue( '90' );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'ignores a slower answer for an earlier period', async () => {
		mockApi();
		await renderWeekly();
		const pending = {};
		apiFetch.mockImplementation(
			( { path } ) =>
				new Promise( ( resolve ) => {
					pending[ path.split( '=' ).pop() ] = resolve;
				} )
		);
		fireEvent.change( historySelect(), { target: { value: '60' } } );
		// No weeks of the old period while the new one loads.
		expect( screen.queryByRole( 'table' ) ).toBeNull();
		fireEvent.change( historySelect(), { target: { value: '180' } } );
		await act( async () =>
			pending[ 180 ]( {
				...response,
				weekly_series: [ weeklySeries[ 2 ] ],
			} )
		);
		await act( async () => pending[ 60 ]( response ) );

		expect( rowsOf( 'Tickets sold per week' ) ).toHaveLength( 2 );
	} );

	it( 'keeps the weekly view through a failed period and its retry', async () => {
		mockApi();
		await renderWeekly();
		apiFetch.mockRejectedValueOnce( new Error( 'Period unavailable' ) );
		await act( async () => {
			fireEvent.change( historySelect(), { target: { value: '60' } } );
		} );
		expect( screen.queryByText( 'Tickets sold per week' ) ).toBeNull();

		await act( async () => {
			fireEvent.click( viewButton( 'Try again' ) );
		} );
		expect( rowsOf( 'Tickets sold per week' ) ).toHaveLength( 4 );
	} );

	it( 'shows no weekly amounts while revenue is unavailable', async () => {
		mockApi( {
			revenue_state: 'unavailable',
			total_sales_amount: null,
			weekly_series: weeklySeries.map( ( week ) => ( {
				...week,
				amount: null,
			} ) ),
		} );
		await renderWeekly();

		const card = within( cardFor( 'Sales amount per week' ) );
		expect(
			card.getByText( /Revenue isn’t available/ )
		).toBeInTheDocument();
		expect( card.queryByRole( 'table' ) ).toBeNull();
		expect(
			card.getByRole( 'button', { name: 'Download PNG' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect( rowsOf( 'Tickets sold per week' ) ).toHaveLength( 4 );
	} );

	it( 'marks incomplete weekly revenue', async () => {
		mockApi( { revenue_state: 'incomplete', unresolved_payments: 1 } );
		await renderWeekly();

		expect(
			within( cardFor( 'Sales amount per week' ) ).getByText(
				/^Incomplete: only payments linked/
			)
		).toBeInTheDocument();
	} );

	it( 'downloads a weekly chart and fixes the view and period meanwhile', async () => {
		mockApi();
		let finishExport;
		downloadElementAsPng.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishExport = resolve;
				} )
		);
		await renderWeekly();
		const card = cardFor( 'Sales amount per week' );
		fireEvent.click(
			within( card ).getByRole( 'button', { name: 'Download PNG' } )
		);

		expect( downloadElementAsPng ).toHaveBeenCalledWith(
			card,
			'summer-retreat-sales-amount-per-week.png'
		);
		expect(
			within( card ).getByText( 'Summer Retreat' )
		).toBeInTheDocument();
		expect( historySelect() ).toBeDisabled();
		expect( viewButton( 'Cumulative' ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		fireEvent.click( viewButton( 'Cumulative' ) );
		expect( card ).toBeInTheDocument();

		await act( async () => finishExport() );
		expect( historySelect() ).toBeEnabled();
		fireEvent.click( viewButton( 'Cumulative' ) );
		expect(
			screen.getByText( 'Cumulative sales amount' )
		).toBeInTheDocument();
	} );
} );

describe( 'EventStatistics capacity', () => {
	const baseResponse = {
		event_name: 'Summer Retreat',
		total_tickets: 3,
		total_sales: 3,
		currency: 'EUR',
		total_sales_amount: 12.5,
		excluded_currencies: [],
		days_until_start: 5,
		series: [ { date: '2026-06-15', label: 'Day of event', total: 3 } ],
		amount_series: [
			{ date: '2026-06-15', label: 'Day of event', amount: 12.5 },
		],
		tickets_per_activity: [ { id: 1, name: 'Yoga', count: 2 } ],
		activities_per_ticket: [ { activities: 1, tickets: 3 } ],
		incomplete_ticket_backfills: 0,
		event_capacity: { taken: 29, capacity: 40, remaining: 11, over: 0 },
		ticket_type_capacity: [
			{
				id: 1,
				name: 'Standard',
				series_wide: false,
				taken: 5,
				capacity: 5,
				remaining: 0,
				over: 0,
			},
			{
				id: 2,
				name: 'VIP',
				series_wide: false,
				taken: 7,
				capacity: 5,
				remaining: 0,
				over: 2,
			},
			{
				id: 3,
				name: 'Volunteer',
				series_wide: false,
				taken: 4,
				capacity: null,
				remaining: null,
				over: 0,
			},
		],
		activity_capacity: [
			{
				id: 11,
				name: 'Yoga',
				taken: 3,
				capacity: 12,
				remaining: 9,
				over: 0,
			},
			{
				id: 12,
				name: '',
				taken: 2,
				capacity: 1,
				remaining: 0,
				over: 1,
			},
		],
	};

	beforeEach( () => {
		jest.resetAllMocks();
	} );

	function mockApi( statistics = {} ) {
		apiFetch.mockImplementation( () =>
			Promise.resolve( { ...baseResponse, ...statistics } )
		);
	}

	const cardFor = ( title ) =>
		screen
			.getByRole( 'heading', { name: title } )
			.closest( '.fair-event-statistics__chart-card' );

	const rowFor = ( title, name ) => {
		const card = cardFor( title );
		return name
			? within( card ).getByText( name ).closest( 'li' )
			: card.querySelector( 'li' );
	};

	// Reads a row's labelled figures back as { label: value }.
	const figuresOf = ( row ) =>
		Object.fromEntries(
			[ ...row.querySelectorAll( 'dl > div' ) ].map( ( pair ) => [
				pair.querySelector( 'dt' ).textContent,
				pair.querySelector( 'dd' ).textContent,
			] )
		);

	async function renderStatistics() {
		render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Cumulative tickets sold' );
	}

	it( 'orders sales, activity, then capacity, each with its explanation', async () => {
		mockApi();
		await renderStatistics();

		expect(
			screen
				.getAllByRole( 'heading', { level: 3 } )
				.map( ( heading ) => heading.textContent )
		).toEqual( [
			'Cumulative tickets sold',
			'Cumulative sales amount',
			'Tickets per activity',
			'Activities per ticket',
			'Event capacity',
			'Capacity by ticket type',
			'Capacity by activity',
		] );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		// The confirmed-tickets note leads the sales and activity charts; the
		// payment-hold note sits after them, leading the capacity cards.
		const follows = ( first, second ) =>
			first.compareDocumentPosition( second ) &
			Node.DOCUMENT_POSITION_FOLLOWING;
		const confirmedNote = screen.getByText(
			/Counts confirmed tickets only/
		);
		const holdNote = screen.getByText(
			/tickets held while their payment is in progress/
		);
		const heading = ( name ) => screen.getByRole( 'heading', { name } );
		expect(
			follows( confirmedNote, heading( 'Cumulative tickets sold' ) )
		).toBeTruthy();
		expect(
			follows( heading( 'Activities per ticket' ), holdNote )
		).toBeTruthy();
		expect( follows( holdNote, heading( 'Event capacity' ) ) ).toBeTruthy();

		// Capacity cards are not exported as images.
		expect(
			screen.getAllByRole( 'button', { name: 'Download PNG' } )
		).toHaveLength( 2 );
	} );

	it( 'pairs the sales charts and the activity charts in one grid pattern', async () => {
		mockApi();
		await renderStatistics();

		const pairs = document.querySelectorAll(
			'.fair-event-statistics__chart-pair'
		);
		expect(
			[ ...pairs ].map( ( pair ) =>
				[ ...pair.querySelectorAll( 'h3' ) ].map(
					( heading ) => heading.textContent
				)
			)
		).toEqual( [
			[ 'Cumulative tickets sold', 'Cumulative sales amount' ],
			[ 'Tickets per activity', 'Activities per ticket' ],
		] );
		// Capacity cards stay full width, outside any pair.
		expect(
			cardFor( 'Event capacity' ).closest(
				'.fair-event-statistics__chart-pair'
			)
		).toBeNull();
	} );

	it( 'shows places taken, capacity and remaining for the event', async () => {
		mockApi();
		await renderStatistics();

		const row = rowFor( 'Event capacity' );
		expect( row ).toHaveAttribute( 'data-capacity-state', 'available' );
		expect( figuresOf( row ) ).toEqual( {
			'Places taken': '29',
			Capacity: '40',
			Remaining: '11',
		} );
		expect(
			row.querySelector( '.fair-event-statistics__capacity-fill' )
		).toHaveStyle( { width: '72.5%' } );
		expect( within( row ).queryByText( 'Full' ) ).toBeNull();
		expect( within( row ).queryByText( /Over capacity/ ) ).toBeNull();
	} );

	it( 'marks full and over-capacity ticket types differently', async () => {
		mockApi();
		await renderStatistics();

		const full = rowFor( 'Capacity by ticket type', 'Standard' );
		expect( full ).toHaveAttribute( 'data-capacity-state', 'full' );
		expect( within( full ).getByText( 'Full' ) ).toBeInTheDocument();
		expect( figuresOf( full ) ).toEqual( {
			'Places taken': '5',
			Capacity: '5',
			Remaining: '0',
		} );

		const over = rowFor( 'Capacity by ticket type', 'VIP' );
		expect( over ).toHaveAttribute( 'data-capacity-state', 'over' );
		expect(
			within( over ).getByText( 'Over capacity by 2 places' )
		).toBeInTheDocument();
		expect( within( over ).queryByText( 'Full' ) ).toBeNull();
		expect( figuresOf( over ) ).toEqual( {
			'Places taken': '7',
			Capacity: '5',
			Remaining: '0',
		} );
		expect(
			over.querySelector( '.fair-event-statistics__capacity-fill' )
		).toHaveStyle( { width: '100%' } );
	} );

	it( 'shows an unlimited scope without a bar or remaining count', async () => {
		mockApi( {
			event_capacity: {
				taken: 8,
				capacity: null,
				remaining: null,
				over: 0,
			},
		} );
		await renderStatistics();

		for ( const row of [
			rowFor( 'Event capacity' ),
			rowFor( 'Capacity by ticket type', 'Volunteer' ),
		] ) {
			expect( row ).toHaveAttribute( 'data-capacity-state', 'unlimited' );
			expect( figuresOf( row ) ).toEqual( {
				'Places taken': expect.any( String ),
				Capacity: 'Unlimited',
			} );
			expect(
				row.querySelector( '.fair-event-statistics__capacity-bar' )
			).toBeNull();
			expect( row.textContent ).not.toMatch( /%|NaN|Infinity/ );
		}
		expect(
			figuresOf( rowFor( 'Event capacity' ) )[ 'Places taken' ]
		).toBe( '8' );
	} );

	it( 'lists activities, with singular overflow and a fallback name', async () => {
		mockApi();
		await renderStatistics();

		expect( figuresOf( rowFor( 'Capacity by activity', 'Yoga' ) ) ).toEqual(
			{
				'Places taken': '3',
				Capacity: '12',
				Remaining: '9',
			}
		);
		const unnamed = rowFor( 'Capacity by activity', '#12' );
		expect(
			within( unnamed ).getByText( 'Over capacity by 1 place' )
		).toBeInTheDocument();
	} );

	it( 'treats a zero limit as full, not as a division by zero', async () => {
		mockApi( {
			event_capacity: { taken: 0, capacity: 0, remaining: 0, over: 0 },
		} );
		await renderStatistics();

		const row = rowFor( 'Event capacity' );
		expect( row ).toHaveAttribute( 'data-capacity-state', 'full' );
		expect(
			row.querySelector( '.fair-event-statistics__capacity-fill' )
		).toHaveStyle( { width: '100%' } );
		expect( row.textContent ).not.toMatch( /NaN|Infinity/ );
	} );

	it( 'renders empty ticket-type and activity lists with no sales', async () => {
		mockApi( {
			total_tickets: 0,
			total_sales: 0,
			total_sales_amount: 0,
			tickets_per_activity: [],
			activities_per_ticket: [],
			event_capacity: { taken: 0, capacity: 20, remaining: 20, over: 0 },
			ticket_type_capacity: [],
			activity_capacity: [],
		} );
		await renderStatistics();

		expect( figuresOf( rowFor( 'Event capacity' ) ) ).toEqual( {
			'Places taken': '0',
			Capacity: '20',
			Remaining: '20',
		} );
		expect(
			within( cardFor( 'Capacity by ticket type' ) ).getByText(
				'This event has no ticket types.'
			)
		).toBeInTheDocument();
		expect(
			within( cardFor( 'Capacity by activity' ) ).getByText(
				'This event has no activities.'
			)
		).toBeInTheDocument();
		expect(
			cardFor( 'Capacity by ticket type' ).querySelector( 'li' )
		).toBeNull();
	} );

	it( 'explains series-wide ticket type limits only for a series', async () => {
		mockApi();
		const { unmount } = render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Capacity by ticket type' );
		expect(
			screen.queryByText( /one limit for the whole series/ )
		).toBeNull();
		unmount();

		mockApi( {
			ticket_type_capacity: baseResponse.ticket_type_capacity.map(
				( row ) => ( { ...row, series_wide: true } )
			),
		} );
		render( <EventStatistics eventDateId={ 42 } /> );
		expect(
			await screen.findByText( /one limit for the whole series/ )
		).toBeInTheDocument();
	} );

	it( 'shows no capacity cards while loading or after a failed request', async () => {
		let fail;
		apiFetch.mockImplementation(
			() =>
				new Promise( ( resolve, reject ) => {
					fail = reject;
				} )
		);
		render( <EventStatistics eventDateId={ 42 } /> );

		expect(
			document.querySelector( '.components-spinner' )
		).toBeInTheDocument();
		expect( screen.queryByText( 'Event capacity' ) ).toBeNull();

		await act( async () => fail( new Error( 'Statistics unavailable' ) ) );

		expect(
			screen.getAllByText( 'Statistics unavailable' ).length
		).toBeGreaterThan( 0 );
		expect( screen.queryByText( 'Event capacity' ) ).toBeNull();
		expect( screen.queryByText( 'Capacity by activity' ) ).toBeNull();
	} );

	it( 'omits the capacity cards for a response without capacity data', async () => {
		mockApi( {
			event_capacity: undefined,
			ticket_type_capacity: undefined,
			activity_capacity: undefined,
		} );
		await renderStatistics();

		expect( screen.queryByText( 'Event capacity' ) ).toBeNull();
		expect( screen.queryByText( 'Capacity by ticket type' ) ).toBeNull();
		expect(
			screen.getByText( 'Tickets per activity' )
		).toBeInTheDocument();
	} );
} );

describe( 'EventStatistics sales history range', () => {
	const pointsFor = ( days ) => [
		{
			date: '2026-03-17',
			label: `${ days } days before the event`,
			total: 2,
		},
		{ date: '2026-03-18', label: 'Quiet day', total: 2 },
		{ date: '2026-06-15', label: 'Day of the event', total: 5 },
	];
	const responseFor = ( days ) => ( {
		event_name: 'Summer Retreat',
		total_tickets: 5,
		total_sales: 5,
		currency: 'EUR',
		total_sales_amount: 50,
		excluded_currencies: [],
		days_until_start: 5,
		history_days: days,
		series: pointsFor( days ),
		amount_series: pointsFor( days ).map( ( { total, ...point } ) => ( {
			...point,
			amount: total * 10,
		} ) ),
		tickets_per_activity: [],
		activities_per_ticket: [],
	} );
	const requestedDays = ( call ) =>
		Number(
			new URLSearchParams( call[ 0 ].path.split( '?' )[ 1 ] ).get(
				'history_days'
			)
		);
	const select = () =>
		screen.getByRole( 'combobox', { name: 'Sales history' } );
	const chartSeries = () =>
		screen
			.getAllByTestId( 'area-chart' )
			.map( ( chart ) => JSON.parse( chart.dataset.series ) );

	// Each request stays pending until the test settles it.
	function deferApi() {
		const pending = [];
		apiFetch.mockImplementation(
			( options ) =>
				new Promise( ( resolve, reject ) => {
					pending.push( { options, resolve, reject } );
				} )
		);
		return pending;
	}

	beforeEach( () => {
		jest.resetAllMocks();
		downloadElementAsPng.mockResolvedValue( undefined );
	} );

	it( 'offers four ranges and starts with 30 days', async () => {
		apiFetch.mockImplementation( ( options ) =>
			Promise.resolve( responseFor( requestedDays( [ options ] ) ) )
		);
		render( <EventStatistics eventDateId={ 42 } /> );

		await screen.findByText( 'Cumulative tickets sold' );
		expect( select() ).toHaveValue( '30' );
		expect(
			within( select() )
				.getAllByRole( 'option' )
				.map( ( option ) => option.textContent )
		).toEqual( [
			'From 30 days before the event',
			'From 60 days before the event',
			'From 90 days before the event',
			'From 180 days before the event',
		] );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( requestedDays( apiFetch.mock.calls[ 0 ] ) ).toBe( 30 );
	} );

	it( 'reloads both charts together for the selected range', async () => {
		const pending = deferApi();
		render( <EventStatistics eventDateId={ 42 } /> );
		await act( async () => pending[ 0 ].resolve( responseFor( 30 ) ) );

		fireEvent.change( select(), { target: { value: '90' } } );

		expect( requestedDays( [ pending[ 1 ].options ] ) ).toBe( 90 );
		// While loading, neither chart shows the 30-day data or offers a
		// download of it.
		expect( screen.queryAllByTestId( 'area-chart' ) ).toHaveLength( 0 );
		const downloads = screen.getAllByRole( 'button', {
			name: 'Download PNG',
		} );
		expect( downloads ).toHaveLength( 2 );
		downloads.forEach( ( button ) =>
			expect( button ).toHaveAttribute( 'aria-disabled', 'true' )
		);
		expect(
			document.querySelector( '.fair-event-statistics__sales-charts' )
		).toHaveAttribute( 'aria-busy', 'true' );
		// The rest of the page stays visible.
		expect( screen.getByText( '5 tickets' ) ).toBeInTheDocument();

		await act( async () => pending[ 1 ].resolve( responseFor( 90 ) ) );

		const [ tickets, amounts ] = chartSeries();
		expect( tickets ).toEqual( pointsFor( 90 ) );
		// Each card names its period, so an exported image does too.
		document
			.querySelectorAll(
				'.fair-event-statistics__sales-charts .fair-event-statistics__chart-card'
			)
			.forEach( ( card ) =>
				expect(
					within( card ).getByText( 'From 90 days before the event' )
				).toBeInTheDocument()
			);
		expect( amounts.map( ( point ) => point.label ) ).toEqual(
			pointsFor( 90 ).map( ( point ) => point.label )
		);
		// The opening balance and the day without sales come through as sent.
		expect( amounts.map( ( point ) => point.amount ) ).toEqual( [
			20, 20, 50,
		] );
		screen
			.getAllByRole( 'button', { name: 'Download PNG' } )
			.forEach( ( button ) =>
				expect( button ).not.toHaveAttribute( 'aria-disabled', 'true' )
			);
	} );

	it( 'ignores a slower response for an earlier range', async () => {
		const pending = deferApi();
		render( <EventStatistics eventDateId={ 42 } /> );
		await act( async () => pending[ 0 ].resolve( responseFor( 30 ) ) );

		fireEvent.change( select(), { target: { value: '60' } } );
		fireEvent.change( select(), { target: { value: '180' } } );
		await act( async () => pending[ 2 ].resolve( responseFor( 180 ) ) );
		await act( async () => pending[ 1 ].resolve( responseFor( 60 ) ) );

		expect( select() ).toHaveValue( '180' );
		expect( chartSeries()[ 0 ] ).toEqual( pointsFor( 180 ) );
	} );

	it( 'ignores a late failure for an earlier range', async () => {
		const pending = deferApi();
		render( <EventStatistics eventDateId={ 42 } /> );
		await act( async () => pending[ 0 ].resolve( responseFor( 30 ) ) );

		fireEvent.change( select(), { target: { value: '60' } } );
		fireEvent.change( select(), { target: { value: '90' } } );
		await act( async () => pending[ 2 ].resolve( responseFor( 90 ) ) );
		await act( async () =>
			pending[ 1 ].reject( new Error( 'Late failure' ) )
		);

		expect( screen.queryByText( 'Late failure' ) ).toBeNull();
		expect( chartSeries()[ 0 ] ).toEqual( pointsFor( 90 ) );
	} );

	it( 'hides the charts after a failed range and retries it', async () => {
		const pending = deferApi();
		render( <EventStatistics eventDateId={ 42 } /> );
		await act( async () => pending[ 0 ].resolve( responseFor( 30 ) ) );

		fireEvent.change( select(), { target: { value: '90' } } );
		await act( async () =>
			pending[ 1 ].reject( new Error( 'Statistics unavailable' ) )
		);

		expect(
			screen.getAllByText( 'Statistics unavailable' ).length
		).toBeGreaterThan( 0 );
		expect( screen.queryByText( 'Cumulative tickets sold' ) ).toBeNull();
		expect( select() ).toHaveValue( '90' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect( requestedDays( [ pending[ 2 ].options ] ) ).toBe( 90 );
		await act( async () => pending[ 2 ].resolve( responseFor( 90 ) ) );

		// The a11y live region keeps the announced text; the notice is gone.
		expect(
			document.querySelector( '.components-notice.is-error' )
		).toBeNull();
		expect( chartSeries()[ 0 ] ).toEqual( pointsFor( 90 ) );
	} );

	it( 'keeps the range fixed while a chart is exported', async () => {
		apiFetch.mockImplementation( ( options ) =>
			Promise.resolve( responseFor( requestedDays( [ options ] ) ) )
		);
		let finishExport;
		downloadElementAsPng.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishExport = resolve;
				} )
		);
		render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Cumulative tickets sold' );
		fireEvent.change( select(), { target: { value: '60' } } );
		await waitFor( () =>
			expect( chartSeries()[ 0 ] ).toEqual( pointsFor( 60 ) )
		);

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Download PNG' } )[ 0 ]
		);

		await waitFor( () => expect( select() ).toBeDisabled() );
		expect( downloadElementAsPng ).toHaveBeenCalledWith(
			expect.any( HTMLElement ),
			expect.stringMatching( /summer-retreat/i )
		);
		await act( async () => finishExport() );
		expect( select() ).toBeEnabled();
		expect( select() ).toHaveValue( '60' );
	} );
} );

describe( 'EventStatistics activity labels', () => {
	it( 'wraps a label at spaces within the line length', () => {
		expect(
			wrapLabel(
				'Contemporary dance workshop with live percussion accompaniment',
				22
			)
		).toEqual( [
			'Contemporary dance',
			'workshop with live',
			'percussion',
			'accompaniment',
		] );
	} );

	it( 'keeps a short label on one line', () => {
		expect( wrapLabel( 'Yoga', 22 ) ).toEqual( [ 'Yoga' ] );
	} );

	it( 'splits a word longer than a whole line', () => {
		expect( wrapLabel( 'Ab Supercalifragilistic', 8 ) ).toEqual( [
			'Ab',
			'Supercal',
			'ifragili',
			'stic',
		] );
	} );

	it( 'sizes activity rows for the longest wrapped name', async () => {
		apiFetch.mockImplementation( () =>
			Promise.resolve( {
				total_tickets: 2,
				series: [],
				amount_series: [],
				total_sales_amount: 0,
				tickets_per_activity: [
					{ id: 1, name: 'Yoga', count: 1 },
					{
						id: 2,
						name: 'Contemporary dance workshop with live percussion accompaniment',
						count: 1,
					},
				],
				activities_per_ticket: [ { activities: 1, tickets: 2 } ],
			} )
		);
		render( <EventStatistics eventDateId={ 42 } /> );
		await screen.findByText( 'Tickets per activity' );

		// Without a measured width the name column is 160px: 22 characters.
		expect(
			document.querySelector( '.fair-event-statistics__activity-chart' )
				.dataset.labelLines
		).toBe( '4' );
	} );
} );
