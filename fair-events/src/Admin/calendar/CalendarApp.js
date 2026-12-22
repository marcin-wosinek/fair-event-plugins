/**
 * Calendar App - Main Component
 *
 * @package FairEvents
 */

import { useState, useEffect, useRef } from '@wordpress/element';
import {
	Button,
	Spinner,
	Notice,
	Card,
	CardHeader,
	CardBody,
	SelectControl,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { formatLocalDate } from 'fair-events-shared/src/calendarUtils.js';
import { getEventDisplayTitle } from 'fair-events-shared/src/event-utils.js';
import {
	CalendarHeader,
	CalendarGrid,
	addMonths,
	getVisibleRange,
	resolveIntlLocale,
} from 'fair-events-shared/src/calendar/index.js';
import { getCalendarLabels } from './calendarLabels.js';
import CalendarLegend from './components/CalendarLegend.js';
import QuickEventModal from './components/QuickEventModal.js';
import ScheduleMessage, {
	LookaheadErrorNotice,
} from './components/ScheduleMessage.js';
import {
	getLookaheadRange,
	hasEventsInMonth,
	summarizeSchedule,
} from './scheduleLookahead.js';
import {
	parseView,
	buildViewUrl,
	isSameView,
	startOfMonth,
	formatMonthParam,
} from './calendarView.js';

// The events endpoint caps per_page at 500 and reports only the returned
// page's size in meta.total, so a short page is the only end-of-results signal.
export const EVENTS_PER_PAGE = 500;

function currentUrlView() {
	return parseView( window.location.search );
}

function viewUrl( view ) {
	return buildViewUrl(
		window.location.pathname,
		window.location.search,
		view
	);
}

// Get start_of_week setting (0 = Sunday, 1 = Monday)
function getStartOfWeek() {
	return window.fairEventsCalendarData?.startOfWeek ?? 1;
}

// Month and weekday names follow the user's wp-admin language, not the
// browser's (#2523).
function getCalendarLocale() {
	return resolveIntlLocale( window.fairEventsCalendarData?.locale );
}

/**
 * Fetch every event in the range, following pages until a short one.
 *
 * @param {Date}        startDate    Range start.
 * @param {Date}        endDate      Range end.
 * @param {string|null} categorySlug Category slug to filter by, or null.
 * @return {Promise<Object[]>} All events.
 */
async function fetchAllEvents( startDate, endDate, categorySlug ) {
	const events = [];
	for ( let page = 1; ; page++ ) {
		const params = new URLSearchParams( {
			start_date: formatLocalDate( startDate ),
			end_date: formatLocalDate( endDate ),
			context: 'edit',
			per_page: String( EVENTS_PER_PAGE ),
			page: String( page ),
		} );
		if ( categorySlug ) {
			params.set( 'categories', categorySlug );
		}
		const response = await apiFetch( {
			path: `/fair-events/v1/events?${ params.toString() }`,
		} );
		const batch = response.events || [];
		events.push( ...batch );
		if ( batch.length < EVENTS_PER_PAGE ) {
			return events;
		}
	}
}

function getCategoryLabel( category ) {
	return category.language
		? sprintf(
				/* translators: 1: category name, 2: language name */
				__( '%1$s — %2$s', 'fair-events' ),
				category.name,
				category.language
			)
		: category.name;
}

export default function CalendarApp() {
	const [ view, setView ] = useState( currentUrlView );
	const [ categories, setCategories ] = useState( {
		status: 'loading',
		items: [],
		error: null,
	} );
	// Each result carries the key of the view it was loaded for, so a result
	// for an earlier month, category or refresh is never read as current,
	// not even in the render before the new request starts.
	const [ eventsState, setEventsState ] = useState( {
		key: null,
		status: 'loading',
		events: [],
		error: null,
	} );
	const [ lookahead, setLookahead ] = useState( {
		key: null,
		status: 'loading',
		events: [],
		error: null,
	} );
	const [ refreshKey, setRefreshKey ] = useState( 0 );
	const [ lookaheadAttempt, setLookaheadAttempt ] = useState( 0 );
	const [ showMonthGrid, setShowMonthGrid ] = useState( false );
	const latestRequest = useRef( 0 );
	const latestLookahead = useRef( 0 );
	const [ modalDate, setModalDate ] = useState( null );
	// The control that opened Quick Add. Its first field takes focus before
	// Modal records the trigger, so Modal can't return focus by itself.
	const quickAddTrigger = useRef( null );
	const [ successNotice, setSuccessNotice ] = useState( null );
	const [ relink, setRelink ] = useState( { busy: false, error: null } );
	const relinkInFlight = useRef( false );

	const currentDate = view.month;
	const monthKey = formatMonthParam( view.month );
	const selectedCategory =
		view.categoryId && categories.status === 'ready'
			? categories.items.find( ( cat ) => cat.id === view.categoryId ) ||
				null
			: null;
	const selectedSlug = selectedCategory?.slug ?? null;
	// What the events request filters by. Without a category the categories
	// request is irrelevant, so its completion must not trigger a refetch.
	let categoryFilter = 'all';
	if ( selectedSlug ) {
		categoryFilter = `slug:${ selectedSlug }`;
	} else if ( view.categoryId ) {
		categoryFilter =
			categories.status === 'error' ? 'unavailable' : 'pending';
	}
	const viewKey = `${ monthKey }|${ categoryFilter }|${ refreshKey }`;
	const canFetch =
		'pending' !== categoryFilter && 'unavailable' !== categoryFilter;

	// Normalize the initial URL (missing month, malformed category) in place.
	useEffect( () => {
		window.history.replaceState(
			window.history.state,
			'',
			viewUrl( currentUrlView() )
		);
	}, [] );

	// Browser back/forward restores month and category without a new entry.
	useEffect( () => {
		const handlePopState = () => {
			const restored = currentUrlView();
			window.history.replaceState(
				window.history.state,
				'',
				viewUrl( restored )
			);
			setView( restored );
		};
		window.addEventListener( 'popstate', handlePopState );
		return () => window.removeEventListener( 'popstate', handlePopState );
	}, [] );

	useEffect( () => {
		apiFetch( {
			path: '/fair-events/v1/sources/categories?all_languages=true',
		} )
			.then( ( items ) => {
				setCategories( {
					status: 'ready',
					items: items || [],
					error: null,
				} );
			} )
			.catch( ( err ) => {
				setCategories( {
					status: 'error',
					items: [],
					error:
						err.message ||
						__( 'Failed to load categories.', 'fair-events' ),
				} );
			} );
	}, [] );

	// A category that no longer exists falls back to All categories. A failed
	// categories request proves nothing, so it keeps the selection.
	useEffect( () => {
		if (
			categories.status !== 'ready' ||
			! view.categoryId ||
			categories.items.some( ( cat ) => cat.id === view.categoryId )
		) {
			return;
		}
		const fallback = { ...view, categoryId: null };
		window.history.replaceState(
			window.history.state,
			'',
			viewUrl( fallback )
		);
		setView( fallback );
	}, [ categories, view ] );

	useEffect( () => {
		// Every run supersedes earlier requests, including runs that don't
		// fetch, so a late response can't overwrite the current view.
		const requestId = ++latestRequest.current;

		if ( ! canFetch ) {
			// Waiting for categories, about to fall back, or unable to
			// resolve the category's slug after a failed categories request.
			setEventsState( {
				key: viewKey,
				status:
					'pending' === categoryFilter ? 'loading' : 'unavailable',
				events: [],
				error: null,
			} );
			return;
		}

		setEventsState( {
			key: viewKey,
			status: 'loading',
			events: [],
			error: null,
		} );
		const { startDate, endDate } = getVisibleRange(
			currentDate,
			getStartOfWeek()
		);

		fetchAllEvents( startDate, endDate, selectedSlug )
			.then( ( events ) => {
				if ( requestId === latestRequest.current ) {
					setEventsState( {
						key: viewKey,
						status: 'success',
						events,
						error: null,
					} );
				}
			} )
			.catch( ( err ) => {
				if ( requestId === latestRequest.current ) {
					setEventsState( {
						key: viewKey,
						status: 'error',
						events: [],
						error:
							err.message ||
							__( 'Failed to load events.', 'fair-events' ),
					} );
				}
			} );
		// currentDate, selectedSlug and canFetch are represented by viewKey.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ viewKey ] );

	// The lookahead is a separate, bounded request, so the month renders as
	// soon as its own request finishes and stays usable if this one fails.
	useEffect( () => {
		const requestId = ++latestLookahead.current;
		if ( ! canFetch ) {
			setLookahead( {
				key: viewKey,
				status: 'idle',
				events: [],
				error: null,
			} );
			return;
		}

		setLookahead( {
			key: viewKey,
			status: 'loading',
			events: [],
			error: null,
		} );
		const { startDate, endDate } = getLookaheadRange( currentDate );
		fetchAllEvents( startDate, endDate, selectedSlug )
			.then( ( events ) => {
				if ( requestId === latestLookahead.current ) {
					setLookahead( {
						key: viewKey,
						status: 'success',
						events,
						error: null,
					} );
				}
			} )
			.catch( ( err ) => {
				if ( requestId === latestLookahead.current ) {
					setLookahead( {
						key: viewKey,
						status: 'error',
						events: [],
						error: err.message || '',
					} );
				}
			} );
		// currentDate, selectedSlug and canFetch are represented by viewKey.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ viewKey, lookaheadAttempt ] );

	const navigate = ( next ) => {
		if ( isSameView( next, view ) ) {
			return;
		}
		window.history.pushState( null, '', viewUrl( next ) );
		setView( next );
	};

	const handlePrevMonth = () => {
		navigate( { ...view, month: addMonths( currentDate, -1 ) } );
	};

	const handleNextMonth = () => {
		navigate( { ...view, month: addMonths( currentDate, 1 ) } );
	};

	const handleToday = () => {
		navigate( { ...view, month: startOfMonth( new Date() ) } );
	};

	const handleCategoryChange = ( value ) => {
		navigate( { ...view, categoryId: value ? Number( value ) : null } );
	};

	// Jumping keeps the category; clearing the category keeps the month.
	// Both go through navigate, so Back and Forward undo them.
	const handleJumpToMonth = ( date ) => {
		navigate( { ...view, month: startOfMonth( date ) } );
	};

	const handleShowAllCategories = () => {
		navigate( { ...view, categoryId: null } );
	};

	const handleAddEvent = ( date ) => {
		quickAddTrigger.current = window.document.activeElement;
		setModalDate( date );
	};

	// After Quick Add closes, return focus to its trigger if it is still on
	// the page (a reload after creating an event replaces the grid's days).
	useEffect( () => {
		if ( modalDate || ! quickAddTrigger.current ) {
			return;
		}
		const trigger = quickAddTrigger.current;
		quickAddTrigger.current = null;
		if ( trigger.isConnected && trigger !== window.document.body ) {
			trigger.focus();
		}
	}, [ modalDate ] );

	const handleHeaderAddEvent = () => {
		const today = new Date();
		const sameMonth =
			today.getFullYear() === currentDate.getFullYear() &&
			today.getMonth() === currentDate.getMonth();
		handleAddEvent(
			sameMonth
				? today
				: new Date(
						currentDate.getFullYear(),
						currentDate.getMonth(),
						1
					)
		);
	};

	const handleModalClose = () => {
		setModalDate( null );
	};

	// A failed post link after a successful create keeps the created event's
	// ID, so retrying links that event instead of creating another one.
	const handleModalSuccess = ( eventDate, { linkFailure = null } = {} ) => {
		setModalDate( null );
		setRefreshKey( ( key ) => key + 1 );

		const manageEventUrl = window.fairEventsCalendarData?.manageEventUrl;
		setRelink( { busy: false, error: null } );
		setSuccessNotice( {
			title: getEventDisplayTitle( eventDate.title ),
			id: eventDate.id,
			manageUrl: manageEventUrl
				? `${ manageEventUrl }&event_date_id=${ eventDate.id }`
				: null,
			linkFailure,
		} );
	};

	const handleRetryLink = async () => {
		const notice = successNotice;
		if ( relinkInFlight.current || ! notice?.linkFailure ) {
			return;
		}
		relinkInFlight.current = true;
		setRelink( { busy: true, error: null } );
		try {
			await apiFetch( {
				path: `/fair-events/v1/event-dates/${ notice.id }/link-post`,
				method: 'POST',
				data: { post_id: notice.linkFailure.postId },
			} );
			setSuccessNotice( ( current ) =>
				current?.id === notice.id
					? { ...current, linkFailure: null }
					: current
			);
			setRelink( { busy: false, error: null } );
			setRefreshKey( ( key ) => key + 1 );
		} catch ( err ) {
			setRelink( {
				busy: false,
				error:
					err.message ||
					__(
						'The event could not be linked to the post. Try again.',
						'fair-events'
					),
			} );
		} finally {
			relinkInFlight.current = false;
		}
	};

	const categoryOptions = [
		{ label: __( 'All categories', 'fair-events' ), value: '' },
		...categories.items.map( ( cat ) => ( {
			label: getCategoryLabel( cat ),
			value: String( cat.id ),
		} ) ),
	];
	if ( view.categoryId && categories.status === 'error' ) {
		// Keep the unresolved selection visible so the select doesn't claim
		// All categories while nothing is shown.
		categoryOptions.push( {
			label: __( 'Selected category', 'fair-events' ),
			value: String( view.categoryId ),
		} );
	}

	const calendarLabels = getCalendarLabels();
	const calendarLocale = getCalendarLocale();

	// Schedule claims come only from successful responses for this view.
	const isMonthLoaded =
		eventsState.key === viewKey && eventsState.status === 'success';
	const isMonthLoading =
		eventsState.key !== viewKey || eventsState.status === 'loading';
	const monthHasEvents =
		isMonthLoaded && hasEventsInMonth( currentDate, eventsState.events );
	let lookaheadView = { status: 'idle' };
	if ( lookahead.key !== viewKey || lookahead.status === 'loading' ) {
		lookaheadView = { status: 'loading' };
	} else if ( lookahead.status === 'error' ) {
		lookaheadView = { status: 'error', error: lookahead.error };
	} else if ( lookahead.status === 'success' && isMonthLoaded ) {
		lookaheadView = {
			status: 'success',
			summary: summarizeSchedule(
				currentDate,
				eventsState.events,
				lookahead.events
			),
		};
	}
	// Phones keep the compact agenda for months with events unless the
	// organizer asks for the grid; an empty month shows its dated grid so
	// empty days stay reachable.
	const forceGrid = isMonthLoaded && ( ! monthHasEvents || showMonthGrid );

	return (
		<div className="wrap fair-events-calendar-wrap">
			<div className="fair-events-calendar-page-header">
				<h1>{ __( 'Events Calendar', 'fair-events' ) }</h1>
				<Button variant="primary" onClick={ handleHeaderAddEvent }>
					{ __( 'Add event', 'fair-events' ) }
				</Button>
			</div>

			<div className="fair-events-calendar-filter">
				<SelectControl
					__nextHasNoMarginBottom
					__next40pxDefaultSize
					label={ __( 'Category', 'fair-events' ) }
					value={ view.categoryId ? String( view.categoryId ) : '' }
					options={ categoryOptions }
					onChange={ handleCategoryChange }
					disabled={ categories.status === 'loading' }
				/>
			</div>

			{ successNotice?.linkFailure && (
				<Notice
					status="warning"
					isDismissible={ false }
					className="fair-events-calendar-link-failure"
				>
					<p>
						{ successNotice.linkFailure.postTitle
							? sprintf(
									/* translators: 1: event title, 2: post title */
									__(
										'Event "%1$s" was created, but it could not be linked to "%2$s".',
										'fair-events'
									),
									successNotice.title,
									successNotice.linkFailure.postTitle
								)
							: sprintf(
									/* translators: %s: event title */
									__(
										'Event "%s" was created, but it could not be linked to the selected post.',
										'fair-events'
									),
									successNotice.title
								) }{ ' ' }
						{ relink.error || successNotice.linkFailure.message }
					</p>
					<div className="fair-events-calendar-link-failure-actions">
						<Button
							variant="secondary"
							onClick={ handleRetryLink }
							isBusy={ relink.busy }
							disabled={ relink.busy }
						>
							{ __( 'Try linking again', 'fair-events' ) }
						</Button>
						{ successNotice.manageUrl && (
							<Button
								variant="tertiary"
								href={ successNotice.manageUrl }
							>
								{ __( 'Manage Event', 'fair-events' ) }
							</Button>
						) }
					</div>
				</Notice>
			) }

			{ successNotice && ! successNotice.linkFailure && (
				<Notice
					status="success"
					isDismissible
					onRemove={ () => setSuccessNotice( null ) }
				>
					{ sprintf(
						/* translators: %s: event title */
						__( 'Event "%s" created.', 'fair-events' ),
						successNotice.title
					) }{ ' ' }
					{ successNotice.manageUrl && (
						<a href={ successNotice.manageUrl }>
							{ __( 'Manage Event', 'fair-events' ) }
						</a>
					) }
				</Notice>
			) }

			{ categories.error && (
				<Notice status="error" isDismissible={ false }>
					{ categories.error }
				</Notice>
			) }

			{ eventsState.key === viewKey && eventsState.error && (
				<Notice status="error" isDismissible={ false }>
					{ eventsState.error }
				</Notice>
			) }

			<Card style={ { marginTop: '16px' } }>
				<CardHeader>
					<CalendarHeader
						currentDate={ currentDate }
						onPrevMonth={ handlePrevMonth }
						onNextMonth={ handleNextMonth }
						onToday={ handleToday }
						groupNavigation
						labels={ calendarLabels }
						locale={ calendarLocale }
					/>
				</CardHeader>
				<CardBody className="fair-events-calendar-card-body">
					<div
						className="fair-events-calendar-schedule"
						role="status"
					>
						{ isMonthLoaded && (
							<ScheduleMessage
								monthHasEvents={ monthHasEvents }
								lookahead={ lookaheadView }
								categoryName={
									selectedCategory
										? getCategoryLabel( selectedCategory )
										: null
								}
								locale={ calendarLocale }
								onJumpToMonth={ handleJumpToMonth }
								onAddEvent={ handleHeaderAddEvent }
								onShowAll={ handleShowAllCategories }
							/>
						) }
					</div>
					{ isMonthLoaded && lookaheadView.status === 'error' && (
						<LookaheadErrorNotice
							error={ lookaheadView.error }
							onRetry={ () =>
								setLookaheadAttempt(
									( attempt ) => attempt + 1
								)
							}
						/>
					) }
					{ isMonthLoading ? (
						<div className="fair-events-calendar-loading">
							<Spinner />
						</div>
					) : (
						<>
							{ monthHasEvents && (
								<div className="fair-events-calendar-grid-toggle">
									<Button
										variant="secondary"
										size="compact"
										isPressed={ showMonthGrid }
										onClick={ () =>
											setShowMonthGrid(
												( shown ) => ! shown
											)
										}
									>
										{ __(
											'Show month grid',
											'fair-events'
										) }
									</Button>
								</div>
							) }
							<CalendarGrid
								currentDate={ currentDate }
								events={ eventsState.events }
								startOfWeek={ getStartOfWeek() }
								locale={ calendarLocale }
								onAddEvent={ handleAddEvent }
								onSelectDate={ handleAddEvent }
								manageEventUrl={
									window.fairEventsCalendarData
										?.manageEventUrl
								}
								forceGrid={ forceGrid }
								showEmptyMessage={ isMonthLoaded }
								collapsePastDays
								revealHiddenEvents
								labels={ calendarLabels }
							/>
							<CalendarLegend />
						</>
					) }
				</CardBody>
			</Card>

			{ modalDate && (
				<QuickEventModal
					date={ modalDate }
					onClose={ handleModalClose }
					onSuccess={ handleModalSuccess }
				/>
			) }
		</div>
	);
}
