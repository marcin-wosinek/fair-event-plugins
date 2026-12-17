/**
 * Manage Event App - Main Component
 *
 * Stage 2: Manage event details and link options.
 *
 * @package FairEvents
 */

import {
	Fragment,
	useState,
	useEffect,
	useMemo,
	useCallback,
	useRef,
} from '@wordpress/element';
import {
	Card,
	CardHeader,
	CardBody,
	Button,
	Spinner,
	Notice,
	TextControl,
	SelectControl,
	TabPanel,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { applyFilters } from '@wordpress/hooks';
import apiFetch from '@wordpress/api-fetch';
import {
	isLinkOnlyEvent,
	formatDateOnly,
	formatTimingStart,
	timingStartKey,
	decodeEntityText,
	getEventDisplayTitle,
	parseRRule,
	RECURRENCE_FREQUENCIES,
} from 'fair-events-shared';
import EventFinance from './EventFinance.js';
import EventMessages from './EventMessages.js';
import EventTickets from './EventTickets.js';
import { resolveFinalOccurrenceDate } from './salePeriodBoundaries.js';
import RecurrenceCalendar from './RecurrenceCalendar.js';
import RecurrenceImpactSummary from './RecurrenceImpactSummary.js';
import SeriesModal from './SeriesModal.js';
import EditInstancesModal from './EditInstancesModal.js';
import EventLinkModal from './EventLinkModal.js';
import EventSignups from './EventSignups.js';
import TicketDetail from './TicketDetail.js';
import EventContextHeader from './EventContextHeader.js';
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import EventStatistics from '../event-statistics/EventStatistics.js';
import EventTimingFields from '../components/EventTimingFields.js';
import CategoryInput, { mergeCategories } from '../components/CategoryInput.js';
import { getTimingError } from '../components/eventTiming.js';
import EventTimingStatus from './EventTimingStatus.js';
import InlineVenueCreator, {
	ADD_NEW_VENUE_VALUE,
} from '../components/InlineVenueCreator.js';

/**
 * `placement` value a `fairEvents.manageEvent.detailsSections` descriptor
 * sets to render in Event Details' "Organizer and team" card (#2699).
 */
export const ORGANIZER_TEAM_PLACEMENT = 'organizer-and-team';

/**
 * `placement` value a `fairEvents.manageEvent.detailsSections` descriptor
 * sets to render in a card of its own on Overview, titled with the
 * descriptor's `title` (#2736).
 */
export const OWN_CARD_PLACEMENT = 'own-card';

export default function ManageEventApp() {
	const eventDateId = window.fairEventsManageEventData?.eventDateId;
	const calendarUrl = window.fairEventsManageEventData?.calendarUrl;
	const manageEventUrl =
		window.fairEventsManageEventData?.manageEventUrl || '';
	const enabledPostTypes =
		window.fairEventsManageEventData?.enabledPostTypes || [];
	const paymentEntriesUrl =
		window.fairEventsManageEventData?.paymentEntriesUrl || '';
	const copyEventUrl = window.fairEventsManageEventData?.copyEventUrl || '';
	// Finance shows online payments and, from Fair Finance, costs and
	// budgets; either is enough for the tab. Payments don't need Fair
	// Payments Connector, but the list of them is its own.
	const financeActive = !! window.fairEventsManageEventData?.financeActive;
	const connectorActive = !! window.fairPaymentsConnector?.connectorActive;
	const paymentsAvailable =
		connectorActive || !! window.fairPaymentsConnector?.paymentsAvailable;
	// Statistics read Fair Audience's ticket and payment data, so PHP only
	// sets this when that plugin is active.
	const statisticsAvailable =
		!! window.fairEventsManageEventData?.statisticsAvailable;
	// Per-bundle feature gates from the PHP registry. Empty object → treat
	// every bundle as off (fail-closed) on a misconfigured page.
	const enabledFeatures =
		window.fairEventsManageEventData?.enabledFeatures || {};
	const ticketingEnabled = !! enabledFeatures.ticketing;

	const [ eventDate, setEventDate ] = useState( null );
	const [ loading, setLoading ] = useState( true );
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ venues, setVenues ] = useState( [] );

	// Form state
	const [ title, setTitle ] = useState( '' );
	const [ allDay, setAllDay ] = useState( false );
	const [ startDate, setStartDate ] = useState( '' );
	const [ startTime, setStartTime ] = useState( '' );
	const [ endDate, setEndDate ] = useState( '' );
	const [ endTime, setEndTime ] = useState( '' );
	const [ venueId, setVenueId ] = useState( '' );
	const [ isCreatingVenue, setIsCreatingVenue ] = useState( false );
	const [ address, setAddress ] = useState( '' );
	const [ attendanceMode, setAttendanceMode ] = useState( 'in_person' );
	const [ joiningLink, setJoiningLink ] = useState( '' );
	const [ linkType, setLinkType ] = useState( 'none' );
	const [ externalUrl, setExternalUrl ] = useState( '' );
	const [ categories, setCategories ] = useState( [] );
	const [ availableCategories, setAvailableCategories ] = useState( [] );

	const [ togglingExdate, setTogglingExdate ] = useState( null );
	const [ recurrenceImpact, setRecurrenceImpact ] = useState( null );
	// 'dates' | 'times' while a series-timing reset runs, else null.
	const [ inheritingTiming, setInheritingTiming ] = useState( null );
	const [ inheritTimingError, setInheritTimingError ] = useState( null );
	const [ deleteDialogOpen, setDeleteDialogOpen ] = useState( false );
	const [ deletingEvent, setDeletingEvent ] = useState( false );
	const [ deleteEventError, setDeleteEventError ] = useState( null );
	// Refuses a second deletion before the first one re-rendered the dialog.
	const deleteInFlightRef = useRef( false );
	const [ seriesModalOpen, setSeriesModalOpen ] = useState( false );
	const [ editInstancesModalOpen, setEditInstancesModalOpen ] =
		useState( false );
	const [ endSeriesDialogOpen, setEndSeriesDialogOpen ] = useState( false );
	const [ endingSeries, setEndingSeries ] = useState( false );
	const [ endSeriesError, setEndSeriesError ] = useState( null );
	const [ endSeriesOutcomeUnknown, setEndSeriesOutcomeUnknown ] =
		useState( false );
	const [ linkModalOpen, setLinkModalOpen ] = useState( false );
	const [ linkModalConfirmOpen, setLinkModalConfirmOpen ] = useState( false );
	// Target state ('draft' | 'publish') awaiting confirmation, or null.
	const [ publicationTarget, setPublicationTarget ] = useState( null );
	const [ publicationSaving, setPublicationSaving ] = useState( false );
	const [ publicationError, setPublicationError ] = useState( null );
	const publicationInFlightRef = useRef( false );

	// Dirty-state tracking (#987): snapshot the saved form/ticket state so we
	// can warn before losing edits and mark which tab holds them.
	const [ detailsSnapshot, setDetailsSnapshot ] = useState( null );
	const detailsJustLoadedRef = useRef( false );
	const [ ticketsDirty, setTicketsDirty ] = useState( false );
	const handleTicketsDirtyChange = useCallback(
		( isDirty ) => setTicketsDirty( isDirty ),
		[]
	);

	// Tabs registered by other plugins report their own unsaved edits and
	// park their drafts here, since a tab's content is unmounted whenever
	// another tab is selected.
	const [ extensionDirty, setExtensionDirty ] = useState( {} );
	const setTabDirty = useCallback(
		( tabName, isDirty ) =>
			setExtensionDirty( ( prev ) =>
				!! prev[ tabName ] === !! isDirty
					? prev
					: { ...prev, [ tabName ]: !! isDirty }
			),
		[]
	);
	const tabDraftsRef = useRef( {} );
	const getTabDraft = useCallback(
		( tabName ) => tabDraftsRef.current[ tabName ],
		[]
	);
	const setTabDraft = useCallback( ( tabName, draft ) => {
		if ( draft === undefined ) {
			delete tabDraftsRef.current[ tabName ];
		} else {
			tabDraftsRef.current[ tabName ] = draft;
		}
	}, [] );

	// Whether the organizer turned the schedule on in the Schedule tab. Kept
	// apart from eventDate, which later saves replace with responses that do
	// not carry it.
	const [ scheduleEnabled, setScheduleEnabled ] = useState( false );

	useEffect( () => {
		if ( ! eventDateId ) {
			setLoading( false );
			setError( __( 'No event date ID specified.', 'fair-events' ) );
			return;
		}
		loadEventDate();
		loadVenues();
		loadCategories();
	}, [] );

	const loadEventDate = async () => {
		setLoading( true );
		try {
			const data = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
			} );
			setEventDate( data );
			setScheduleEnabled( !! data.schedule_enabled );
			populateForm( data );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to load event date.', 'fair-events' )
			);
		} finally {
			setLoading( false );
		}
	};

	const loadVenues = async () => {
		try {
			const data = await apiFetch( { path: '/fair-events/v1/venues' } );
			setVenues( data );
		} catch {
			// Venues are optional, ignore errors.
		}
	};

	// Request every configured Polylang language so an organizer can select
	// same-named categories from different languages, and merge by ID (see
	// mergeCategories) so a category the event already carries never
	// disappears or loses its language label, whichever request lands last.
	const addCategories = ( incoming ) =>
		setAvailableCategories( ( prev ) => mergeCategories( prev, incoming ) );

	const loadCategories = async () => {
		try {
			const data = await apiFetch( {
				path: '/fair-events/v1/sources/categories?all_languages=true',
			} );
			addCategories( data );
		} catch {
			// Categories are optional, ignore errors.
		}
	};

	// Creates a typed category; CategoryInput selects the returned ID unless
	// its token was removed meanwhile. Resolves null on failure.
	const createCategory = async ( name ) => {
		try {
			const newCategory = await apiFetch( {
				path: '/fair-events/v1/sources/categories',
				method: 'POST',
				data: { name },
			} );
			addCategories( [ newCategory ] );
			return newCategory;
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to create category.', 'fair-events' )
			);
			return null;
		}
	};

	const populateForm = ( data ) => {
		detailsJustLoadedRef.current = true;
		setTitle( data.title || '' );
		setAllDay( data.all_day || false );
		setLinkType( data.link_type || 'none' );
		setExternalUrl( data.external_url || '' );
		setVenueId( data.venue_id ? String( data.venue_id ) : '' );
		setAddress( data.address || '' );
		setAttendanceMode( data.attendance_mode || 'in_person' );
		setJoiningLink( data.joining_link || '' );
		setCategories( data.categories?.map( ( c ) => c.id ) || [] );
		addCategories( data.categories || [] );

		setStartDate( data.start_date || '' );
		setStartTime(
			data.start_time ? data.start_time.substring( 0, 5 ) : ''
		);
		setEndDate( data.end_date || '' );
		setEndTime( data.end_time ? data.end_time.substring( 0, 5 ) : '' );
	};

	// Plain-object snapshot of every Event Details field, used to detect
	// unsaved edits (#987). Keep in sync with the fields populateForm() sets.
	const buildDetailsSnapshot = () =>
		JSON.stringify( {
			title,
			allDay,
			startDate,
			startTime,
			endDate,
			endTime,
			venueId,
			address,
			attendanceMode,
			joiningLink,
			linkType,
			externalUrl,
			categories: [ ...categories ].sort(),
		} );

	// Runs after every render; only commits a new snapshot right after
	// populateForm() flagged one (initial load or a fresh save/link/unlink),
	// once all its setState calls have been applied.
	useEffect( () => {
		if ( detailsJustLoadedRef.current ) {
			setDetailsSnapshot( buildDetailsSnapshot() );
			detailsJustLoadedRef.current = false;
		}
	} );

	const detailsDirty =
		detailsSnapshot !== null && detailsSnapshot !== buildDetailsSnapshot();

	const anyExtensionDirty = Object.values( extensionDirty ).some( Boolean );

	// Warn before losing unsaved edits on any tab that can be dirty.
	useEffect( () => {
		if ( ! detailsDirty && ! ticketsDirty && ! anyExtensionDirty ) {
			return;
		}
		const handleBeforeUnload = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', handleBeforeUnload );
		return () =>
			window.removeEventListener( 'beforeunload', handleBeforeUnload );
	}, [ detailsDirty, ticketsDirty, anyExtensionDirty ] );

	const timingSetters = {
		allDay: setAllDay,
		startDate: setStartDate,
		startTime: setStartTime,
		endDate: setEndDate,
		endTime: setEndTime,
	};

	const handleTimingChange = ( patch ) => {
		Object.entries( patch ).forEach( ( [ field, next ] ) =>
			timingSetters[ field ]( next )
		);
	};

	const timingError = getTimingError( {
		startDate,
		endDate,
		startTime,
		endTime,
		allDay,
	} );

	// Gives a date of a series back the series' dates or times (#1819):
	// `group` is 'dates' or 'times'. Only offered without unsaved detail
	// edits, so reloading the form from the response loses nothing.
	const handleInheritTiming = async ( group ) => {
		if ( inheritingTiming ) {
			return;
		}
		setInheritingTiming( group );
		setInheritTimingError( null );
		try {
			const updated = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'PUT',
				data: { inherit_timing: [ group ] },
			} );
			setEventDate( updated );
			populateForm( updated );
		} catch ( err ) {
			setInheritTimingError(
				err.message ||
					__(
						'The series timing could not be restored. Please try again.',
						'fair-events'
					)
			);
		} finally {
			setInheritingTiming( null );
		}
	};

	const handleSave = async () => {
		setSaving( true );
		setError( null );
		setSuccess( null );

		// Dates with independently optional times: an empty time field is
		// sent as null (not set), and an all-day event has no times.
		const timeValue = ( time ) =>
			! allDay && startDate && time ? `${ time }:00` : null;

		try {
			const updated = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'PUT',
				data: {
					title,
					start_date: startDate || null,
					end_date: startDate ? endDate || startDate : null,
					start_time: timeValue( startTime ),
					end_time: timeValue( endTime ),
					all_day: allDay,
					venue_id: venueId ? Number.parseInt( venueId, 10 ) : null,
					address,
					attendance_mode: attendanceMode,
					joining_link:
						attendanceMode === 'online' ||
						attendanceMode === 'hybrid'
							? joiningLink
							: null,
					link_type: linkType,
					external_url: linkType === 'external' ? externalUrl : null,
					categories,
				},
			} );
			setEventDate( updated );
			const savedIds = new Set(
				( updated.categories || [] ).map( ( category ) => category.id )
			);
			if (
				categories.length !== savedIds.size ||
				categories.some( ( id ) => ! savedIds.has( id ) )
			) {
				setError(
					__(
						'Some selected categories were not saved. Please try again.',
						'fair-events'
					)
				);
				return;
			}
			setRecurrenceImpact(
				updated.recurrence_impact
					? { impact: updated.recurrence_impact, blocked: false }
					: null
			);
			setSuccess( __( 'Event updated successfully.', 'fair-events' ) );
			setDetailsSnapshot( buildDetailsSnapshot() );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to update event.', 'fair-events' )
			);
			setRecurrenceImpact(
				err.data?.impact
					? { impact: err.data.impact, blocked: true }
					: null
			);
		} finally {
			setSaving( false );
		}
	};

	const openDeleteDialog = () => {
		setDeleteEventError( null );
		setDeleteDialogOpen( true );
	};

	const closeDeleteDialog = () => {
		if ( deleteInFlightRef.current ) {
			return;
		}
		setDeleteDialogOpen( false );
		setDeleteEventError( null );
	};

	const confirmDelete = async () => {
		if ( deleteInFlightRef.current ) {
			return;
		}
		deleteInFlightRef.current = true;
		setDeletingEvent( true );
		setDeleteEventError( null );
		try {
			await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'DELETE',
			} );
			// The event is gone: stay busy until the calendar has loaded.
			window.location.href = calendarUrl;
		} catch ( err ) {
			deleteInFlightRef.current = false;
			setDeletingEvent( false );
			setDeleteEventError(
				err?.message ||
					__(
						'The event could not be deleted. Try again.',
						'fair-events'
					)
			);
		}
	};

	const isSeriesMaster = eventDate?.occurrence_type === 'master';

	// The saved title, not the one being edited: that is what is deleted.
	const deleteConfirmTitle = useMemo( () => {
		if ( ! eventDate ) {
			return '';
		}
		const eventTitle = getEventDisplayTitle( eventDate.title );

		if ( isSeriesMaster ) {
			const dateCount =
				1 + ( eventDate.generated_occurrences?.length || 0 );
			return sprintf(
				/* translators: 1: title of the series, 2: number of dates in the series */
				_n(
					'Delete series — %1$s (%2$d date)',
					'Delete series — %1$s (%2$d dates)',
					dateCount,
					'fair-events'
				),
				eventTitle,
				dateCount
			);
		}

		return sprintf(
			/* translators: 1: event title, 2: event date and time */
			__( 'Delete event — %1$s, %2$s', 'fair-events' ),
			eventTitle,
			formatTimingStart( eventDate )
		);
	}, [ eventDate, isSeriesMaster ] );

	const deleteConfirmMessage = useMemo( () => {
		const eventTitle = getEventDisplayTitle( eventDate?.title );

		if ( isSeriesMaster ) {
			const count = eventDate.generated_occurrences?.length || 0;
			return sprintf(
				/* translators: 1: event title, 2: number of occurrences */
				_n(
					'Delete %1$s and its %2$d occurrence? This cannot be undone.',
					'Delete %1$s and its %2$d occurrences? This cannot be undone.',
					count,
					'fair-events'
				),
				eventTitle,
				count
			);
		}

		return sprintf(
			/* translators: 1: event title, 2: event date */
			__( 'Delete %1$s on %2$s? This cannot be undone.', 'fair-events' ),
			eventTitle,
			formatTimingStart( eventDate )
		);
	}, [ eventDate, isSeriesMaster ] );

	const handleSeriesSaved = ( updated ) => {
		setEventDate( updated );
		setSeriesModalOpen( false );
	};

	const handleSeriesImpact = ( impact ) => setRecurrenceImpact( impact );

	const openEndSeriesDialog = () => {
		setEndSeriesError( null );
		setEndSeriesOutcomeUnknown( false );
		setEndSeriesDialogOpen( true );
	};

	const closeEndSeriesDialog = () => {
		setEndSeriesDialogOpen( false );
		setEndSeriesError( null );
		setEndSeriesOutcomeUnknown( false );
	};

	const applyEndedSeries = ( updated ) => {
		setEventDate( updated );
		setRecurrenceImpact(
			updated.recurrence_impact
				? { impact: updated.recurrence_impact, blocked: false }
				: null
		);
		closeEndSeriesDialog();
		setSuccess(
			sprintf(
				/* translators: %s: event title */
				__( 'Series %s ended.', 'fair-events' ),
				getEventDisplayTitle( updated.title )
			)
		);
	};

	const confirmEndSeries = async () => {
		if ( endingSeries ) {
			return;
		}

		setEndingSeries( true );
		setEndSeriesError( null );
		setError( null );

		try {
			const updated = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }`,
				method: 'PUT',
				data: { rrule: '' },
			} );
			applyEndedSeries( updated );
		} catch ( err ) {
			// A failed request says nothing certain about what was saved, so
			// read the event back before offering another attempt.
			try {
				const current = await apiFetch( {
					path: `/fair-events/v1/event-dates/${ eventDateId }`,
				} );
				if ( ! current.rrule && current.recurrence_mode !== 'manual' ) {
					applyEndedSeries( current );
				} else {
					setEventDate( current );
					setEndSeriesError(
						sprintf(
							/* translators: %s: error message */
							__(
								'The series was not ended: %s The dates listed here are the ones saved now.',
								'fair-events'
							),
							err.message ||
								__( 'Failed to end the series.', 'fair-events' )
						)
					);
				}
			} catch ( reloadErr ) {
				setEndSeriesOutcomeUnknown( true );
				setEndSeriesError(
					__(
						'Could not confirm whether the series was ended. Reload the page to see its current dates before trying again.',
						'fair-events'
					)
				);
			}
		} finally {
			setEndingSeries( false );
		}
	};

	// Ending a series deletes every date after the first one, cancelled ones
	// included; the first date stays as a single event.
	const endSeriesRemovedDates = eventDate?.generated_occurrences || [];
	const END_SERIES_LISTED_DATES = 6;

	const isSeries =
		!! eventDate?.rrule || eventDate?.recurrence_mode === 'manual';

	// The event/series' final active occurrence's own end date — mirroring
	// EventDates::get_last_occurrence_boundary() so the ticket editor's
	// lazily-resolved default sale end (day after the last occurrence) agrees
	// with runtime availability even when an occurrence never had an end
	// date. Recomputed from eventDate so it tracks series edits (add/remove/
	// extend occurrences, cancellations) automatically.
	const lastOccurrenceDate = useMemo(
		() => resolveFinalOccurrenceDate( eventDate ),
		[ eventDate ]
	);

	const seriesSummary = useMemo( () => {
		if ( eventDate?.recurrence_mode === 'manual' ) {
			const dateCount =
				( eventDate.generated_occurrences?.length || 0 ) + 1;
			return sprintf(
				/* translators: %d: number of dates in the series */
				_n(
					'Irregular series · %d date',
					'Irregular series · %d dates',
					dateCount,
					'fair-events'
				),
				dateCount
			);
		}

		if ( ! eventDate?.rrule ) return null;

		const parsed = parseRRule( eventDate.rrule );
		const freqLabel =
			RECURRENCE_FREQUENCIES.find( ( f ) => f.value === parsed.frequency )
				?.label || parsed.frequency;
		const dateCount = ( eventDate.generated_occurrences?.length || 0 ) + 1;

		let endLabel = '';
		if ( parsed.endType === 'until' && parsed.until ) {
			endLabel = formatDateOnly( parsed.until, 'short' );
		} else {
			const occurrences = eventDate.generated_occurrences || [];
			const last = occurrences[ occurrences.length - 1 ];
			if ( last ) {
				endLabel = formatDateOnly( last.start_date, 'short' );
			}
		}

		return endLabel
			? sprintf(
					/* translators: 1: frequency label (e.g. Weekly), 2: number of dates, 3: end date */
					__(
						'Repeats %1$s · %2$d dates · ends %3$s',
						'fair-events'
					),
					freqLabel,
					dateCount,
					endLabel
				)
			: sprintf(
					/* translators: 1: frequency label (e.g. Weekly), 2: number of dates */
					__( 'Repeats %1$s · %2$d dates', 'fair-events' ),
					freqLabel,
					dateCount
				);
	}, [ eventDate ] );

	const handleLinkModalSaved = ( updated ) => {
		setEventDate( updated );
		populateForm( updated );
	};

	const handleManageLink = () => {
		if ( detailsDirty ) {
			setLinkModalConfirmOpen( true );
			return;
		}
		setLinkModalOpen( true );
	};

	const confirmSaveThenManageLink = async () => {
		setLinkModalConfirmOpen( false );
		await handleSave();
		setLinkModalOpen( true );
	};

	// Drafting or publishing is its own action: it leaves the Event Details
	// form (and any unsaved edits in it) alone, so only the loaded event is
	// replaced, never the form state.
	const openPublicationDialog = ( target ) => {
		setPublicationError( null );
		setPublicationTarget( target );
	};

	const closePublicationDialog = () => {
		if ( publicationInFlightRef.current ) {
			return;
		}
		setPublicationTarget( null );
		setPublicationError( null );
	};

	const confirmPublicationChange = async () => {
		const target = publicationTarget;
		if ( ! target || publicationInFlightRef.current ) {
			return;
		}
		publicationInFlightRef.current = true;
		setPublicationSaving( true );
		setPublicationError( null );
		setError( null );
		setSuccess( null );

		try {
			const updated = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/publication-status`,
				method: 'POST',
				data: { publication_status: target },
			} );
			setEventDate( updated );
			setPublicationTarget( null );
			setSuccess(
				target === 'draft'
					? __( 'Event moved to draft.', 'fair-events' )
					: __( 'Event published.', 'fair-events' )
			);
		} catch ( err ) {
			let fallback = __( 'Failed to publish the event.', 'fair-events' );
			if ( target === 'draft' ) {
				fallback = __(
					'Failed to move the event to draft.',
					'fair-events'
				);
			}
			setPublicationError( err?.message || fallback );
		} finally {
			publicationInFlightRef.current = false;
			setPublicationSaving( false );
		}
	};

	// Posts whose status follows the event's. Trashed and placeholder posts
	// are left alone, matching EventPublication::get_linked_posts().
	const publicationPosts = useMemo(
		() =>
			( eventDate?.linked_posts || [] ).filter(
				( post ) => ! [ 'trash', 'auto-draft' ].includes( post.status )
			),
		[ eventDate ]
	);

	// The action and its target. A date of a series always changes the whole
	// series, so the series is named.
	const publicationTitle = useMemo( () => {
		if ( ! eventDate || ! publicationTarget ) {
			return '';
		}
		const toDraft = publicationTarget === 'draft';
		let seriesTitle = null;
		if ( eventDate.occurrence_type === 'generated' && eventDate.master ) {
			seriesTitle = getEventDisplayTitle( eventDate.master.title );
		} else if ( eventDate.occurrence_type === 'master' ) {
			seriesTitle = getEventDisplayTitle( eventDate.title );
		}

		if ( seriesTitle !== null ) {
			return toDraft
				? sprintf(
						/* translators: %s: title of the series */
						__( 'Move series to draft — %s', 'fair-events' ),
						seriesTitle
					)
				: sprintf(
						/* translators: %s: title of the series */
						__( 'Publish series — %s', 'fair-events' ),
						seriesTitle
					);
		}

		const eventTitle = getEventDisplayTitle( eventDate.title );
		const when = formatTimingStart( eventDate );
		return toDraft
			? sprintf(
					/* translators: 1: event title, 2: event date and time */
					__( 'Move to draft — %1$s, %2$s', 'fair-events' ),
					eventTitle,
					when
				)
			: sprintf(
					/* translators: 1: event title, 2: event date and time */
					__( 'Publish event — %1$s, %2$s', 'fair-events' ),
					eventTitle,
					when
				);
	}, [ eventDate, publicationTarget ] );

	// One sentence naming the event and how far the action reaches: a date of
	// a series always changes the whole series.
	const publicationHeadline = useMemo( () => {
		if ( ! eventDate || ! publicationTarget ) {
			return '';
		}
		const toDraft = publicationTarget === 'draft';
		const eventTitle = getEventDisplayTitle( eventDate.title );

		if ( eventDate.occurrence_type === 'generated' && eventDate.master ) {
			const seriesTitle = getEventDisplayTitle( eventDate.master.title );
			return toDraft
				? sprintf(
						/* translators: %s: title of the series */
						__(
							'This date is part of the series %s. Move the whole series to draft? All its dates will be hidden from public event lists, calendars and feeds.',
							'fair-events'
						),
						seriesTitle
					)
				: sprintf(
						/* translators: %s: title of the series */
						__(
							'This date is part of the series %s. Publish the whole series? All its dates will be shown in public event lists, calendars and feeds.',
							'fair-events'
						),
						seriesTitle
					);
		}

		if ( eventDate.occurrence_type === 'master' ) {
			const dateCount =
				1 + ( eventDate.generated_occurrences?.length || 0 );
			return toDraft
				? sprintf(
						/* translators: 1: title of the series, 2: number of dates in the series */
						_n(
							'Move the whole series %1$s (%2$d date) to draft? It will be hidden from public event lists, calendars and feeds.',
							'Move the whole series %1$s (%2$d dates) to draft? All its dates will be hidden from public event lists, calendars and feeds.',
							dateCount,
							'fair-events'
						),
						eventTitle,
						dateCount
					)
				: sprintf(
						/* translators: 1: title of the series, 2: number of dates in the series */
						_n(
							'Publish the whole series %1$s (%2$d date)? It will be shown in public event lists, calendars and feeds.',
							'Publish the whole series %1$s (%2$d dates)? All its dates will be shown in public event lists, calendars and feeds.',
							dateCount,
							'fair-events'
						),
						eventTitle,
						dateCount
					);
		}

		return toDraft
			? sprintf(
					/* translators: %s: event title */
					__(
						'Move %s to draft? It will be hidden from public event lists, calendars and feeds.',
						'fair-events'
					),
					eventTitle
				)
			: sprintf(
					/* translators: %s: event title */
					__(
						'Publish %s? It will be shown in public event lists, calendars and feeds.',
						'fair-events'
					),
					eventTitle
				);
	}, [ eventDate, publicationTarget ] );

	const handleToggleExdate = async ( date ) => {
		setTogglingExdate( date );
		setError( null );

		try {
			const updated = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/toggle-exdate`,
				method: 'POST',
				data: { date },
			} );
			setEventDate( updated );
			setRecurrenceImpact(
				updated.recurrence_impact
					? { impact: updated.recurrence_impact, blocked: false }
					: null
			);
		} catch ( err ) {
			setError(
				err.message ||
					__( 'Failed to toggle occurrence.', 'fair-events' )
			);
			setRecurrenceImpact(
				err.data?.impact
					? { impact: err.data.impact, blocked: true }
					: null
			);
		} finally {
			setTogglingExdate( null );
		}
	};

	const venueOptions = [
		{ label: __( '— No venue —', 'fair-events' ), value: '' },
		...venues.map( ( v ) => ( { label: v.name, value: String( v.id ) } ) ),
		{
			label: __( 'Add new venue', 'fair-events' ),
			value: ADD_NEW_VENUE_VALUE,
		},
	];

	const handleVenueChange = ( value ) => {
		if ( value === ADD_NEW_VENUE_VALUE ) {
			setIsCreatingVenue( true );
			return;
		}
		setVenueId( value );
	};

	const handleVenueCreated = ( venue ) => {
		setVenues( ( prev ) => [ ...prev, venue ] );
		setVenueId( String( venue.id ) );
		setIsCreatingVenue( false );
	};

	const urlTab = useMemo( () => {
		const urlParams = new URLSearchParams( window.location.search );
		const requestedTab = urlParams.get( 'tab' ) || 'event-details';
		const legacyTabAliases = {
			tickets: 'prices',
			signups: 'list',
			// The organizer moved from its own tab into Event Details
			// (#2305).
			organizer: 'event-details',
			// Event photos moved from the Images tab to Overview (#2736).
			images: 'event-details',
			// Fair Events Experimental's Production tab joined its
			// Marketing tab (#2733).
			production: 'marketing-assets',
		};
		const canonicalTab = legacyTabAliases[ requestedTab ] || requestedTab;

		if ( canonicalTab !== requestedTab ) {
			const url = new URL( window.location.href );
			if ( canonicalTab === 'event-details' ) {
				url.searchParams.delete( 'tab' );
			} else {
				url.searchParams.set( 'tab', canonicalTab );
			}
			window.history.replaceState( null, '', url.toString() );
		}

		return canonicalTab;
	}, [] );

	// The ticket open on the List tab (#2637), kept in the `ticket` query
	// argument so its page can be linked and reloaded. It belongs to the
	// List: selecting another tab drops it.
	const [ openTicketId, setOpenTicketId ] = useState( () => {
		const params = new URLSearchParams( window.location.search );
		return ( params.get( 'tab' ) === 'list' ||
			params.get( 'tab' ) === 'signups' ) &&
			Number( params.get( 'ticket' ) ) > 0
			? Number( params.get( 'ticket' ) )
			: null;
	} );

	const showTicket = useCallback( ( ticketId ) => {
		const url = new URL( window.location.href );
		if ( ticketId ) {
			url.searchParams.set( 'tab', 'list' );
			url.searchParams.set( 'ticket', String( ticketId ) );
		} else {
			url.searchParams.delete( 'ticket' );
		}
		window.history.pushState( null, '', url.toString() );
		setOpenTicketId( ticketId || null );
	}, [] );

	// Browser back and forward move between the List and a ticket.
	useEffect( () => {
		const onPopState = () => {
			const params = new URLSearchParams( window.location.search );
			setOpenTicketId(
				params.get( 'tab' ) === 'list' &&
					Number( params.get( 'ticket' ) ) > 0
					? Number( params.get( 'ticket' ) )
					: null
			);
		};
		window.addEventListener( 'popstate', onPopState );
		return () => window.removeEventListener( 'popstate', onPopState );
	}, [] );

	const handleTabSelect = useCallback( ( tabName ) => {
		const url = new URL( window.location.href );
		if ( tabName === 'event-details' ) {
			url.searchParams.delete( 'tab' );
		} else {
			url.searchParams.set( 'tab', tabName );
		}
		url.searchParams.delete( 'ticket' );
		window.history.replaceState( null, '', url.toString() );
		setOpenTicketId( null );
	}, [] );

	const isGeneratedOccurrence = eventDate?.occurrence_type === 'generated';

	// Build the tab descriptor list fresh on every render so render functions
	// always close over current state. Each descriptor: { name, title, order,
	// isVisible, disabled?, render: (ctx) => ReactNode }.
	const ctx = {
		eventDate,
		eventDateId,
		eventTitle: title,
		enabledFeatures,
		scheduleEnabled,
		setScheduleEnabled,
		setTabDirty,
		getTabDraft,
		setTabDraft,
	};

	const builtInTabs = [
		// Shown as "Overview" (#2736); the `event-details` key stays for
		// links and extension sections.
		{
			name: 'event-details',
			title: __( 'Overview', 'fair-events' ),
			order: 10,
			isVisible: true,
			render: () => renderEventDetailsTab(),
		},
		{
			name: 'prices',
			title: __( 'Prices', 'fair-events' ),
			order: 20,
			isVisible: ticketingEnabled,
			disabled: isGeneratedOccurrence || isLinkOnlyEvent( eventDate ),
			render: () => (
				<EventTickets
					eventDateId={ eventDateId }
					startDate={ eventDate.start_date }
					endDate={ eventDate.end_date }
					lastOccurrenceDate={ lastOccurrenceDate }
					isSeries={ isSeries }
					eventTitle={ getEventDisplayTitle( eventDate.title ) }
					eventDateLabel={ formatTimingStart( eventDate ) }
					onDirtyChange={ handleTicketsDirtyChange }
				/>
			),
		},
		{
			name: 'list',
			title: __( 'List', 'fair-events' ),
			order: 25,
			isVisible: ticketingEnabled,
			disabled: isLinkOnlyEvent( eventDate ),
			render: () =>
				openTicketId ? (
					<TicketDetail
						eventDateId={ eventDateId }
						ticketId={ openTicketId }
						onBack={ () => showTicket( null ) }
					/>
				) : (
					<EventSignups
						onViewTicket={ showTicket }
						eventDateId={ eventDateId }
						// A date of a series sells the series' ticket types and
						// extras.
						configEventDateId={
							isGeneratedOccurrence && eventDate.master_id
								? eventDate.master_id
								: eventDateId
						}
						eventTitle={ getEventDisplayTitle( title ) }
						eventDateLabel={ formatTimingStart( eventDate ) }
						// The gate sheet prices this date's own start; a date
						// of a series loads the series' last date itself.
						eventTiming={ eventDate }
						finalOccurrenceDate={
							isGeneratedOccurrence
								? undefined
								: lastOccurrenceDate
						}
					/>
				),
		},
		{
			name: 'messages',
			title: __( 'Messages', 'fair-events' ),
			order: 30,
			// A ticketing tab. Series dates and link-only events open it
			// too, to see why they have nothing to edit here.
			isVisible: ticketingEnabled,
			render: () => (
				<EventMessages
					eventDateId={ eventDateId }
					eventDate={ eventDate }
					manageEventUrl={ manageEventUrl }
					setTabDirty={ setTabDirty }
					getTabDraft={ getTabDraft }
					setTabDraft={ setTabDraft }
				/>
			),
		},
		{
			name: 'statistics',
			title: __( 'Statistics', 'fair-events' ),
			order: 60,
			isVisible: statisticsAvailable,
			disabled: isLinkOnlyEvent( eventDate ),
			render: () => (
				<EventStatistics
					eventDateId={ eventDateId }
					eventTitle={ title }
				/>
			),
		},
		{
			name: 'finance',
			title: __( 'Finance', 'fair-events' ),
			order: 70,
			isVisible: financeActive || paymentsAvailable,
			disabled: isLinkOnlyEvent( eventDate ),
			render: () => (
				<EventFinance
					eventDateId={ eventDateId }
					connectorActive={ connectorActive }
					financeActive={ financeActive }
					entriesUrl={ paymentEntriesUrl }
					purchasePaymentsAvailable={
						!! window.fairEventsManageEventData
							?.purchasePaymentsAvailable
					}
					financeManageable={
						!! window.fairEventsManageEventData?.financeManageable
					}
					defaultEntryDate={ eventDate?.start_date || '' }
				/>
			),
		},
		{
			name: 'admin',
			title: __( 'Admin', 'fair-events' ),
			order: 100,
			isVisible: true,
			render: ( renderCtx ) => (
				<Card style={ { marginTop: '16px' } }>
					<CardHeader>
						<h2>{ __( 'Event Administration', 'fair-events' ) }</h2>
					</CardHeader>
					<CardBody>
						<VStack spacing={ 6 }>
							{ copyEventUrl && (
								<VStack spacing={ 2 }>
									<p style={ { color: '#666' } }>
										{ eventDate.occurrence_type ===
										'generated'
											? __(
													'Open copy options for the underlying recurring event, not only this date.',
													'fair-events'
												)
											: __(
													'Open copy options with this event selected as the source.',
													'fair-events'
												) }
									</p>
									<div>
										<Button
											variant="secondary"
											href={ copyEventUrl }
										>
											{ __(
												'Copy event',
												'fair-events'
											) }
										</Button>
									</div>
								</VStack>
							) }

							{ applyFilters(
								'fairEvents.manageEvent.adminActions',
								[],
								renderCtx
							) }

							<VStack
								spacing={ 2 }
								style={ {
									borderTop: '1px solid #dcdcde',
									paddingTop: '24px',
								} }
							>
								<p style={ { color: '#666' } }>
									{ __(
										'Permanently delete this event and all associated data. This action cannot be undone.',
										'fair-events'
									) }
								</p>
								<div>
									<Button
										variant="tertiary"
										isDestructive
										onClick={ openDeleteDialog }
									>
										{ __( 'Delete Event', 'fair-events' ) }
									</Button>
								</div>
							</VStack>
						</VStack>
					</CardBody>
				</Card>
			),
		},
	];

	const tabDescriptors = applyFilters(
		'fairEvents.manageEvent.tabs',
		builtInTabs,
		ctx
	)
		.filter( ( t ) => t.isVisible )
		.sort( ( a, b ) => a.order - b.order );

	// Tabs whose section currently holds unsaved edits get a " •" marker.
	// Extension sections inside Event Details report under
	// `event-details/<section>`.
	const detailsSectionsDirty = Object.entries( extensionDirty ).some(
		( [ name, isDirty ] ) => isDirty && name.startsWith( 'event-details/' )
	);
	const dirtyTabNames = {
		...extensionDirty,
		'event-details': detailsDirty || detailsSectionsDirty,
		prices: ticketsDirty,
	};

	// Shape TabPanel expects: { name, title, disabled? }.
	const tabs = tabDescriptors.map(
		( { name, title: tabTitle, disabled } ) => ( {
			name,
			title: dirtyTabNames[ name ] ? `${ tabTitle } •` : tabTitle,
			...( disabled ? { disabled } : {} ),
		} )
	);

	const initialTab = useMemo( () => {
		if (
			tabDescriptors.some( ( t ) => t.name === urlTab && ! t.disabled )
		) {
			return urlTab;
		}
		return 'event-details';
	}, [ tabDescriptors, urlTab ] );

	if ( loading ) {
		return (
			<div className="wrap">
				<Spinner />
			</div>
		);
	}

	if ( ! eventDate ) {
		return (
			<div className="wrap">
				<h1>{ __( 'Manage Event', 'fair-events' ) }</h1>
				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }
					</Notice>
				) }
				<p>
					<a href={ calendarUrl }>
						{ __( 'Back to Calendar', 'fair-events' ) }
					</a>
				</p>
			</div>
		);
	}

	// Sections other plugins add to Event Details. Each is
	// `{ name, render: ( ctx ) => ReactNode, placement? }`, saves itself, and
	// reports unsaved edits with setTabDirty( 'event-details/<name>', … ).
	// Sections with the organizer-and-team placement go to their own card
	// below Details (#2699), and own-card sections each get a card titled
	// with their `title` (#2736); any other section stays above Categories.
	const renderDetailsSection = ( section ) => (
		<Fragment key={ section.name }>{ section.render( ctx ) }</Fragment>
	);

	const detailsSections = applyFilters(
		'fairEvents.manageEvent.detailsSections',
		[],
		ctx
	);
	const organizerTeamSections = detailsSections.filter(
		( section ) => section.placement === ORGANIZER_TEAM_PLACEMENT
	);
	const ownCardSections = detailsSections.filter(
		( section ) => section.placement === OWN_CARD_PLACEMENT && section.title
	);
	const inlineSections = detailsSections.filter(
		( section ) =>
			section.placement !== ORGANIZER_TEAM_PLACEMENT &&
			! ownCardSections.includes( section )
	);

	const renderEventDetailsTab = () => (
		<>
			<div className="fair-events-event-details-grid">
				<Card className="fair-events-event-details-card">
					<CardHeader>
						<h2>{ __( 'Details', 'fair-events' ) }</h2>
					</CardHeader>
					<CardBody>
						<div className="fair-events-event-details-columns">
							<VStack spacing={ 4 }>
								<TextControl
									label={ __( 'Title', 'fair-events' ) }
									value={ title }
									onChange={ setTitle }
									required
								/>

								<EventTimingFields
									value={ {
										allDay,
										startDate,
										startTime,
										endDate,
										endTime,
									} }
									onChange={ handleTimingChange }
									error={ timingError }
									withDuration
								/>

								<EventTimingStatus
									eventDate={ eventDate }
									detailsDirty={ detailsDirty }
									inheriting={ inheritingTiming }
									error={ inheritTimingError }
									onInherit={ handleInheritTiming }
								/>
							</VStack>

							<VStack spacing={ 4 }>
								{ inlineSections.map( renderDetailsSection ) }

								<CategoryInput
									value={ categories }
									categories={ availableCategories }
									onChange={ setCategories }
									onCreate={ createCategory }
								/>

								{ attendanceMode !== 'online' && (
									<>
										<SelectControl
											label={ __(
												'Venue',
												'fair-events'
											) }
											value={ venueId }
											options={ venueOptions }
											onChange={ handleVenueChange }
										/>
										{ isCreatingVenue && (
											<InlineVenueCreator
												onCreate={ handleVenueCreated }
												onCancel={ () =>
													setIsCreatingVenue( false )
												}
											/>
										) }
										<TextControl
											label={ __(
												'Address',
												'fair-events'
											) }
											value={ address }
											onChange={ setAddress }
											help={ __(
												'Used as the event location only when no venue is selected above.',
												'fair-events'
											) }
										/>
									</>
								) }

								<SelectControl
									label={ __(
										'Attendance mode',
										'fair-events'
									) }
									value={ attendanceMode }
									options={ [
										{
											label: __(
												'In person',
												'fair-events'
											),
											value: 'in_person',
										},
										{
											label: __(
												'Online',
												'fair-events'
											),
											value: 'online',
										},
										{
											label: __(
												'Hybrid',
												'fair-events'
											),
											value: 'hybrid',
										},
									] }
									onChange={ setAttendanceMode }
								/>

								{ ( attendanceMode === 'online' ||
									attendanceMode === 'hybrid' ) && (
									<TextControl
										label={ __(
											'Joining link',
											'fair-events'
										) }
										help={ __(
											'Shown publicly. Leave empty to link to the event page instead.',
											'fair-events'
										) }
										type="url"
										value={ joiningLink }
										onChange={ setJoiningLink }
									/>
								) }
							</VStack>
						</div>
					</CardBody>
				</Card>

				{ organizerTeamSections.length > 0 && (
					<Card className="fair-events-organizer-team-card">
						<CardHeader>
							<h2>
								{ __( 'Organizer and team', 'fair-events' ) }
							</h2>
						</CardHeader>
						<CardBody>
							<VStack spacing={ 6 }>
								{ organizerTeamSections.map(
									renderDetailsSection
								) }
							</VStack>
						</CardBody>
					</Card>
				) }

				{ ownCardSections.map( ( section ) => (
					<Card
						key={ section.name }
						className="fair-events-event-details-card fair-events-section-card"
					>
						<CardHeader>
							<h2>{ section.title }</h2>
						</CardHeader>
						<CardBody>{ section.render( ctx ) }</CardBody>
					</Card>
				) ) }

				{ eventDate.occurrence_type !== 'generated' &&
					( isSeries ? (
						<Card className="fair-events-event-details-card">
							<CardHeader>
								<h2>{ __( 'Recurrence', 'fair-events' ) }</h2>
							</CardHeader>
							<CardBody>
								<VStack spacing={ 4 }>
									<HStack alignment="center" wrap>
										<span>{ seriesSummary }</span>
										<Button
											variant="secondary"
											onClick={ () =>
												setSeriesModalOpen( true )
											}
										>
											{ __(
												'Edit series',
												'fair-events'
											) }
										</Button>
										<Button
											variant="tertiary"
											isDestructive
											onClick={ openEndSeriesDialog }
										>
											{ __(
												'End series',
												'fair-events'
											) }
										</Button>
									</HStack>

									{ eventDate.occurrence_type === 'master' &&
										( eventDate.generated_occurrences
											?.length > 0 ||
											eventDate.cancelled_dates?.length >
												0 ) && (
											<RecurrenceCalendar
												generatedOccurrences={
													eventDate.generated_occurrences
												}
												cancelledDates={
													eventDate.cancelled_dates
												}
												masterDate={
													eventDate.start_date
												}
												manageEventUrl={
													manageEventUrl
												}
												masterEventDateId={
													eventDateId
												}
												embedded
											/>
										) }

									{ eventDate.occurrence_type === 'master' &&
										( eventDate.generated_occurrences
											?.length > 0 ||
											eventDate.cancelled_dates?.length >
												0 ) && (
											<Button
												variant="secondary"
												onClick={ () =>
													setEditInstancesModalOpen(
														true
													)
												}
											>
												{ __(
													'Edit instances',
													'fair-events'
												) }
											</Button>
										) }
								</VStack>
							</CardBody>
						</Card>
					) : (
						<div className="fair-events-turn-into-series-row">
							<Button
								variant="primary"
								onClick={ () => setSeriesModalOpen( true ) }
							>
								{ __( 'Turn into a series', 'fair-events' ) }
							</Button>
						</div>
					) ) }
			</div>

			<HStack
				spacing={ 2 }
				style={ { marginTop: '16px' } }
				justify="flex-start"
			>
				<Button
					variant="primary"
					onClick={ handleSave }
					isBusy={ saving }
					disabled={ saving || ! title.trim() || !! timingError }
				>
					{ __( 'Save event details', 'fair-events' ) }
				</Button>
				{ ! title.trim() && (
					<span style={ { color: '#d63638' } }>
						{ __( 'Title is required', 'fair-events' ) }
					</span>
				) }
			</HStack>
		</>
	);

	return (
		<div className="wrap fair-events-manage-event">
			<style>
				{ `.fair-events-manage-event .components-card > div:first-child { height: auto; }
.fair-events-manage-event .components-card__body > * { max-width: 600px; }
.fair-events-manage-event .fair-events-tickets .components-card__body > * { max-width: none; }
.fair-events-manage-event .fair-events-signups .components-card__body > * { max-width: none; }
.fair-events-manage-event .fair-events-ticket-detail .components-card__body > * { max-width: none; }
.fair-events-manage-event .fair-events-finance .components-card__body > * { max-width: none; }
.fair-events-manage-event .fair-events-event-details-card .components-card__body > * { max-width: none; }
/* Stack the event-details cards vertically, each spanning the full
   available width — matches the Audience tab idiom. */
.fair-events-manage-event .fair-events-event-details-grid {
	display: flex;
	flex-direction: column;
	gap: 16px;
	margin-top: 16px;
}
.fair-events-manage-event .fair-events-event-details-columns {
	display: grid;
	grid-template-columns: 1fr;
	gap: 24px;
	align-items: start;
}
@media (min-width: 960px) {
	.fair-events-manage-event .fair-events-event-details-columns {
		grid-template-columns: 1fr 1fr;
	}
}
/* Let the tab bar wrap onto multiple rows instead of overflowing the
   viewport on narrow screens. Harmless on desktop, where the tabs fit on
   one row. */
.fair-events-manage-event .components-tab-panel__tabs { flex-wrap: wrap; row-gap: 4px; }
/* The 1.5px height of the active-tab indicator anti-aliases to a thin
   darker top edge at 1x DPI. Round to 2px so the bar renders crisp. */
.fair-events-manage-event .components-tab-panel__tabs-item.is-active::after { height: 2px; outline: none; }
.fair-events-manage-event .fair-events-context-badge { margin-left: 8px; padding: 2px 8px; border-radius: 12px; background: #f0f0f1; font-size: 12px; }
.fair-events-manage-event .fair-events-context-badge.is-event-draft { background: #fcf0c3; }
.fair-events-publication-posts { margin: 0; padding-left: 20px; list-style: disc; max-height: 12em; overflow-y: auto; }` }
			</style>
			<h1>
				{ __( 'Manage Event', 'fair-events' ) }
				{ ': ' }
				{ getEventDisplayTitle( title ) }
			</h1>

			<EventContextHeader
				eventDate={ eventDate }
				manageEventUrl={ manageEventUrl }
				calendarUrl={ calendarUrl }
				venues={ venues }
				scheduleEnabled={ scheduleEnabled }
				onManageLink={ handleManageLink }
				onChangePublication={ openPublicationDialog }
			/>

			{ error && (
				<Notice
					status="error"
					isDismissible
					onRemove={ () => setError( null ) }
				>
					{ error }
				</Notice>
			) }

			{ success && (
				<Notice
					status="success"
					isDismissible
					onRemove={ () => setSuccess( null ) }
				>
					{ success }
				</Notice>
			) }

			{ recurrenceImpact && (
				<RecurrenceImpactSummary
					impact={ recurrenceImpact.impact }
					blocked={ recurrenceImpact.blocked }
					onDismiss={ () => setRecurrenceImpact( null ) }
				/>
			) }

			<TabPanel
				tabs={ tabs }
				initialTabName={ initialTab }
				onSelect={ handleTabSelect }
			>
				{ ( tab ) => {
					const descriptor = tabDescriptors.find(
						( d ) => d.name === tab.name
					);
					return descriptor ? descriptor.render( ctx ) : null;
				} }
			</TabPanel>

			{ deleteDialogOpen && (
				<ConfirmActionModal
					title={ deleteConfirmTitle }
					confirmLabel={
						isSeriesMaster
							? __( 'Delete series', 'fair-events' )
							: __( 'Delete event', 'fair-events' )
					}
					busyLabel={
						isSeriesMaster
							? __( 'Deleting series…', 'fair-events' )
							: __( 'Deleting event…', 'fair-events' )
					}
					isDestructive
					isBusy={ deletingEvent }
					error={ deleteEventError }
					onConfirm={ confirmDelete }
					onCancel={ closeDeleteDialog }
				>
					<p style={ { margin: 0 } }>{ deleteConfirmMessage }</p>
				</ConfirmActionModal>
			) }

			{ endSeriesDialogOpen && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: title of the series */
						__( 'End series — %s', 'fair-events' ),
						getEventDisplayTitle( eventDate.title )
					) }
					confirmLabel={ __( 'End series', 'fair-events' ) }
					busyLabel={ __( 'Ending series…', 'fair-events' ) }
					isDestructive
					isBusy={ endingSeries }
					confirmDisabled={ endSeriesOutcomeUnknown }
					error={ endSeriesError }
					onConfirm={ confirmEndSeries }
					onCancel={ closeEndSeriesDialog }
				>
					<p style={ { margin: 0 } }>
						{ sprintf(
							/* translators: %s: event title */
							__( 'End the series %s?', 'fair-events' ),
							getEventDisplayTitle( eventDate.title )
						) }
					</p>
					<p style={ { margin: 0 } }>
						{ sprintf(
							/* translators: %s: date and time of the first date of the series */
							__(
								'Its first date, %s, is kept as a single event.',
								'fair-events'
							),
							formatTimingStart( eventDate )
						) }
					</p>
					{ endSeriesRemovedDates.length > 0 ? (
						<>
							<p style={ { margin: 0 } }>
								{ sprintf(
									/* translators: %d: number of dates that will be deleted */
									_n(
										'%d other date is deleted:',
										'All %d other dates are deleted:',
										endSeriesRemovedDates.length,
										'fair-events'
									),
									endSeriesRemovedDates.length
								) }
							</p>
							<ul
								style={ {
									margin: 0,
									paddingLeft: '20px',
									listStyle: 'disc',
								} }
							>
								{ endSeriesRemovedDates
									.slice( 0, END_SERIES_LISTED_DATES )
									.map( ( occurrence ) => (
										<li key={ occurrence.id }>
											{ formatTimingStart( occurrence ) }
										</li>
									) ) }
								{ endSeriesRemovedDates.length >
									END_SERIES_LISTED_DATES && (
									<li>
										{ sprintf(
											/* translators: %d: number of further dates not listed individually */
											_n(
												'and %d more date',
												'and %d more dates',
												endSeriesRemovedDates.length -
													END_SERIES_LISTED_DATES,
												'fair-events'
											),
											endSeriesRemovedDates.length -
												END_SERIES_LISTED_DATES
										) }
									</li>
								) }
							</ul>
							<p style={ { margin: 0 } }>
								{ __(
									'Registrations and ticket types that belong to a deleted date are not moved to the first date.',
									'fair-events'
								) }
							</p>
						</>
					) : (
						<p style={ { margin: 0 } }>
							{ __(
								'The series has no other dates to delete.',
								'fair-events'
							) }
						</p>
					) }
					<p style={ { margin: 0 } }>
						{ __(
							'This is saved immediately and cannot be undone.',
							'fair-events'
						) }
					</p>
				</ConfirmActionModal>
			) }

			<ConfirmDialog
				isOpen={ linkModalConfirmOpen }
				onConfirm={ confirmSaveThenManageLink }
				onCancel={ () => setLinkModalConfirmOpen( false ) }
				confirmButtonText={ __( 'Save and continue', 'fair-events' ) }
				cancelButtonText={ __( 'Cancel', 'fair-events' ) }
			>
				{ __(
					'You have unsaved changes. Save event details before setting up the link?',
					'fair-events'
				) }
			</ConfirmDialog>

			{ publicationTarget !== null && (
				<ConfirmActionModal
					title={ publicationTitle }
					confirmLabel={
						publicationTarget === 'draft'
							? __( 'Move to draft', 'fair-events' )
							: __( 'Publish event', 'fair-events' )
					}
					busyLabel={
						publicationTarget === 'draft'
							? __( 'Moving to draft…', 'fair-events' )
							: __( 'Publishing…', 'fair-events' )
					}
					isBusy={ publicationSaving }
					error={ publicationError }
					onConfirm={ confirmPublicationChange }
					onCancel={ closePublicationDialog }
				>
					<p style={ { margin: 0 } }>{ publicationHeadline }</p>
					{ publicationPosts.length > 0 && (
						<>
							<p style={ { margin: 0 } }>
								{ publicationTarget === 'draft'
									? _n(
											'This linked page will be moved to draft too:',
											'These linked pages will be moved to draft too:',
											publicationPosts.length,
											'fair-events'
										)
									: _n(
											'This linked page will be published too, even if it is a draft now:',
											'These linked pages will be published too, even if they are drafts now:',
											publicationPosts.length,
											'fair-events'
										) }
							</p>
							<ul className="fair-events-publication-posts">
								{ publicationPosts.map( ( post ) => (
									<li key={ post.id }>
										{ decodeEntityText( post.title ) ||
											__( '(no title)', 'fair-events' ) }
									</li>
								) ) }
							</ul>
						</>
					) }
					{ eventDate.link_type === 'external' &&
						eventDate.external_url && (
							<p style={ { margin: 0 } }>
								{ __(
									'The external page this event links to is not changed.',
									'fair-events'
								) }
							</p>
						) }
					{ detailsDirty && (
						<p style={ { margin: 0 } }>
							{ __(
								'Your unsaved changes to the event details stay on this screen, but this action does not save them.',
								'fair-events'
							) }
						</p>
					) }
				</ConfirmActionModal>
			) }

			{ linkModalOpen && (
				<EventLinkModal
					eventDateId={ eventDateId }
					eventDate={ eventDate }
					enabledPostTypes={ enabledPostTypes }
					onClose={ () => setLinkModalOpen( false ) }
					onSaved={ handleLinkModalSaved }
				/>
			) }

			{ seriesModalOpen && (
				<SeriesModal
					eventDateId={ eventDateId }
					initialRrule={ eventDate.rrule }
					initialRecurrenceMode={ eventDate.recurrence_mode }
					startDatetime={ timingStartKey( eventDate ) }
					generatedOccurrences={ eventDate.generated_occurrences }
					cancelledDates={ eventDate.cancelled_dates }
					onClose={ () => setSeriesModalOpen( false ) }
					onSaved={ handleSeriesSaved }
					onImpact={ handleSeriesImpact }
				/>
			) }

			{ editInstancesModalOpen && (
				<EditInstancesModal
					generatedOccurrences={ eventDate.generated_occurrences }
					togglingExdate={ togglingExdate }
					onToggleExdate={ handleToggleExdate }
					onClose={ () => setEditInstancesModalOpen( false ) }
				/>
			) }
		</div>
	);
}
