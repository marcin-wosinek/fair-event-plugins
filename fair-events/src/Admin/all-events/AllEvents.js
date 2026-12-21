import { __, sprintf } from '@wordpress/i18n';
import {
	useState,
	useEffect,
	useCallback,
	useMemo,
	useRef,
} from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { Button, Card, CardBody, Notice } from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';
import { chevronRight, chevronDown } from '@wordpress/icons';
import {
	formatTimingStart,
	timingStartKey,
	decodeEntityText,
	getEventDisplayTitle,
} from 'fair-events-shared';
import usePaginatedDataView from 'fair-events-shared/src/admin-table/usePaginatedDataView.js';
import { useConfirmAction } from 'fair-events-shared/src/ConfirmActionModal.js';
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import DeletionConsequences, {
	getDeletionError,
	getDeletionWording,
} from '../components/DeletionConsequences.js';
import { formatEventTiming } from '../components/eventTiming.js';

const { manageEventUrl } = window.fairEventsAllEventsData || {};

const LINK_TYPE_OPTIONS = [
	{ value: 'post', label: __( 'Page', 'fair-events' ) },
	{ value: 'external', label: __( 'External', 'fair-events' ) },
	{ value: 'none', label: __( 'None', 'fair-events' ) },
];

const OCCURRENCE_TYPE_OPTIONS = [
	{ value: 'single', label: __( 'Single date', 'fair-events' ) },
	{ value: 'master', label: __( 'Series', 'fair-events' ) },
	{ value: 'generated', label: __( 'Series date', 'fair-events' ) },
];

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	sort: {
		field: 'start_date',
		direction: 'desc',
	},
	search: '',
	filters: [],
	showLevels: true,
	fields: [
		'title',
		'start_date',
		'venue_id',
		'categories',
		'link_type',
		'linked_post',
		'occurrence_type',
	],
};

const DEFAULT_LAYOUTS = {
	table: {},
};

const FILTER_PARAMS = [ 'link_type', 'occurrence_type', 'venue_id' ];

// A control in the list row of an event date, which its name cell marks.
function findRowControl( list, eventDateId, selector ) {
	return list
		?.querySelector( `[data-event-date-id="${ eventDateId }"]` )
		?.closest( 'tr' )
		?.querySelector( selector );
}

// List-specific filters; `venue_id` may be `none` for dates without a location.
function appendListFilters( params, view ) {
	for ( const filter of view.filters || [] ) {
		if ( FILTER_PARAMS.includes( filter.field ) && filter.value ) {
			params.append( filter.field, filter.value );
		}
	}
}

function getLinkTypeLabel( value ) {
	const option = LINK_TYPE_OPTIONS.find( ( o ) => o.value === value );
	return option ? option.label : value;
}

function getOccurrenceTypeLabel( value ) {
	const option = OCCURRENCE_TYPE_OPTIONS.find( ( o ) => o.value === value );
	return option ? option.label : value;
}

const DELETE_ACTIONS = [
	{
		id: 'delete-event',
		type: 'single',
		label: __( 'Delete event', 'fair-events' ),
	},
	{
		id: 'delete-series',
		type: 'master',
		label: __( 'Delete series', 'fair-events' ),
	},
	{
		id: 'delete-occurrence',
		type: 'generated',
		label: __( 'Delete occurrence', 'fair-events' ),
	},
];

export default function AllEvents() {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const [ expanded, setExpanded ] = useState( () => new Set() );
	const [ venues, setVenues ] = useState( [] );
	// Hidden at once, also while a refresh is pending or failed. Ids are
	// never reused, so a deleted one can stay here.
	const [ deletedIds, setDeletedIds ] = useState( () => new Set() );
	const [ deletionNotice, setDeletionNotice ] = useState( null );
	const [ refreshFailed, setRefreshFailed ] = useState( false );
	const deletion = useConfirmAction();
	const listRef = useRef( null );
	// What gets keyboard focus once the dialog is gone.
	const focusAfterDialogRef = useRef( null );

	useEffect( () => {
		apiFetch( { path: '/fair-events/v1/venues' } )
			.then( ( data ) => setVenues( data ) )
			.catch( () => {
				// Venues are optional for the filter; leave it empty on failure.
			} );
	}, [] );

	const venueOptions = useMemo(
		() => [
			...venues.map( ( venue ) => ( {
				value: String( venue.id ),
				label: venue.name,
			} ) ),
			{ value: 'none', label: __( 'No location', 'fair-events' ) },
		],
		[ venues ]
	);

	const toggleExpanded = useCallback( ( masterId ) => {
		setExpanded( ( prev ) => {
			const next = new Set( prev );
			if ( next.has( masterId ) ) {
				next.delete( masterId );
			} else {
				next.add( masterId );
			}
			return next;
		} );
	}, [] );

	const renderName = useCallback(
		( item ) => {
			if ( item.occurrence_type === 'generated' && item.master_id ) {
				const label = item.start_date
					? formatTimingStart( item )
					: getEventDisplayTitle( item.title );
				if ( item.status === 'cancelled' ) {
					return (
						<span className="fair-events-all-events__cancelled">
							{ label }{ ' ' }
							<small>
								({ __( 'Cancelled', 'fair-events' ) })
							</small>
						</span>
					);
				}
				return (
					<a
						href={ `${ manageEventUrl }&event_date_id=${ item.id }` }
					>
						{ label }
					</a>
				);
			}

			if ( item.occurrence_type === 'master' ) {
				const isExpanded = expanded.has( item.id );
				const count = item.children_count || 0;
				return (
					<>
						<Button
							icon={ isExpanded ? chevronDown : chevronRight }
							onClick={ () => toggleExpanded( item.id ) }
							aria-expanded={ isExpanded }
							label={
								isExpanded
									? __(
											'Collapse series dates',
											'fair-events'
										)
									: __( 'Expand series dates', 'fair-events' )
							}
							showTooltip={ false }
						/>
						<a
							href={ `${ manageEventUrl }&event_date_id=${ item.id }` }
						>
							{ getEventDisplayTitle( item.title ) }
						</a>{ ' ' }
						{ sprintf(
							/* translators: %d: number of dates in the series. */
							__( '(%d dates)', 'fair-events' ),
							count
						) }
					</>
				);
			}

			return (
				<a href={ `${ manageEventUrl }&event_date_id=${ item.id }` }>
					{ getEventDisplayTitle( item.title ) }
				</a>
			);
		},
		[ expanded, toggleExpanded ]
	);

	const fields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Name', 'fair-events' ),
				render: ( { item } ) => (
					<span data-event-date-id={ item.id }>
						{ renderName( item ) }
					</span>
				),
				enableSorting: true,
				enableHiding: false,
				getValue: ( { item } ) =>
					decodeEntityText( item.title ).toLowerCase(),
			},
			{
				id: 'start_date',
				label: __( 'Date', 'fair-events' ),
				render: ( { item } ) => formatEventTiming( item ) || '—',
				enableSorting: true,
				getValue: ( { item } ) => timingStartKey( item ),
			},
			{
				id: 'venue_id',
				label: __( 'Location', 'fair-events' ),
				render: ( { item } ) => {
					if ( ! item.venue_id ) {
						return __( 'No location', 'fair-events' );
					}
					const venue = venues.find(
						( v ) => v.id === item.venue_id
					);
					return venue ? venue.name : '—';
				},
				enableSorting: false,
				getValue: ( { item } ) =>
					item.venue_id ? String( item.venue_id ) : 'none',
				elements: venueOptions,
				filterBy: {
					operators: [ 'is' ],
				},
			},
			{
				id: 'categories',
				label: __( 'Categories', 'fair-events' ),
				render: ( { item } ) => {
					if ( ! item.categories || item.categories.length === 0 ) {
						return '—';
					}
					return item.categories.map( ( c ) => c.name ).join( ', ' );
				},
				enableSorting: false,
			},
			{
				id: 'link_type',
				label: __( 'Link Type', 'fair-events' ),
				render: ( { item } ) => getLinkTypeLabel( item.link_type ),
				enableSorting: true,
				getValue: ( { item } ) => item.link_type,
				elements: LINK_TYPE_OPTIONS,
				filterBy: {
					operators: [ 'is' ],
				},
			},
			{
				id: 'linked_post',
				label: __( 'Linked Post / URL', 'fair-events' ),
				render: ( { item } ) => {
					if ( item.post && item.post.edit_url ) {
						return (
							<a href={ item.post.edit_url }>
								{ decodeEntityText( item.post.title ) }{ ' ' }
								<small>({ item.post.status_label })</small>
							</a>
						);
					}
					if ( item.link_type === 'external' && item.external_url ) {
						return (
							<a
								href={ item.external_url }
								target="_blank"
								rel="noopener noreferrer"
							>
								{ item.external_url }
							</a>
						);
					}
					return '—';
				},
				enableSorting: false,
			},
			{
				id: 'occurrence_type',
				label: __( 'Type', 'fair-events' ),
				render: ( { item } ) =>
					getOccurrenceTypeLabel( item.occurrence_type ),
				enableSorting: true,
				getValue: ( { item } ) => item.occurrence_type,
				elements: OCCURRENCE_TYPE_OPTIONS,
				filterBy: {
					operators: [ 'is' ],
				},
			},
		],
		[ renderName, venues, venueOptions ]
	);

	const goToPage = useCallback(
		( page ) => setView( ( prev ) => ( { ...prev, page } ) ),
		[]
	);

	const {
		items: loadedEvents,
		isLoading,
		paginationInfo,
		queryArgs,
		refresh,
	} = usePaginatedDataView( {
		path: '/fair-events/v1/event-dates/all',
		view,
		appendFilters: appendListFilters,
		onPageOutOfRange: goToPage,
	} );

	const events = useMemo( () => {
		const isKept = ( item ) =>
			! deletedIds.has( item.id ) && ! deletedIds.has( item.master_id );
		return loadedEvents.filter( isKept ).map( ( event ) => {
			const children = event.children?.filter( isKept );
			return children && children.length !== event.children.length
				? { ...event, children, children_count: children.length }
				: event;
		} );
	}, [ loadedEvents, deletedIds ] );

	// Stale expanded ids should not leak across pages/filters.
	useEffect( () => {
		setExpanded( new Set() );
	}, [ queryArgs ] );

	const flattenedEvents = useMemo( () => {
		const rows = [];
		for ( const event of events ) {
			rows.push( event );
			if (
				event.occurrence_type === 'master' &&
				expanded.has( event.id ) &&
				event.children
			) {
				rows.push( ...event.children );
			}
		}
		return rows;
	}, [ events, expanded ] );

	const getItemLevel = useCallback(
		( item ) =>
			item.occurrence_type === 'generated' && item.master_id ? 1 : 0,
		[]
	);

	const { target, open: openDeletion } = deletion;
	const wording = useMemo(
		() =>
			target &&
			getDeletionWording(
				target,
				target.effective_title ?? target.title,
				1 + ( target.children_count || 0 )
			),
		[ target ]
	);

	const refreshList = async () => {
		setRefreshFailed( false );
		setRefreshFailed( ! ( await refresh() ) );
	};

	const deleteTarget = async ( item ) => {
		try {
			await apiFetch( {
				path: `/fair-events/v1/event-dates/${ item.id }`,
				method: 'DELETE',
			} );
		} catch ( err ) {
			// Already gone, e.g. deleted by a request whose answer got lost.
			if ( err?.code !== 'rest_event_date_not_found' ) {
				throw new Error( getDeletionError( err ) );
			}
		}

		// The row and its menu are gone: continue from the series the date
		// belonged to, or from the list's search.
		focusAfterDialogRef.current = () =>
			findRowControl(
				listRef.current,
				item.master_id,
				'button[aria-expanded]'
			) || listRef.current?.querySelector( 'input[type="search"]' );
		setDeletedIds( ( prev ) => new Set( prev ).add( item.id ) );
		setDeletionNotice( wording.success );
		// Not awaited: the dialog closes while the list refreshes.
		void refreshList();
	};

	const cancelDeletion = () => {
		focusAfterDialogRef.current = () =>
			findRowControl(
				listRef.current,
				target.id,
				'button[aria-haspopup]'
			);
		deletion.close();
	};

	// The menu item that opened the dialog is gone by the time it closes, so
	// the dialog cannot hand focus back itself. DataViews makes the table inert
	// while it loads, so this waits for the refresh, unless the user has moved
	// on by then.
	useEffect( () => {
		if ( target || isLoading || ! focusAfterDialogRef.current ) {
			return;
		}
		const { activeElement, body } = document;
		if ( ! activeElement || activeElement === body ) {
			focusAfterDialogRef.current()?.focus();
		}
		focusAfterDialogRef.current = null;
	}, [ target, isLoading ] );

	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit', 'fair-events' ),
				callback: ( [ item ] ) => {
					window.location.href = `${ manageEventUrl }&event_date_id=${ item.id }`;
				},
			},
			{
				id: 'copy',
				label: __( 'Copy', 'fair-events' ),
				isEligible: ( item ) => Boolean( item.copy_url ),
				callback: ( [ item ] ) => {
					window.location.href = item.copy_url;
				},
			},
			...( window.fairEventsAllEventsData?.canDelete
				? DELETE_ACTIONS
				: []
			).map( ( { id, type, label } ) => ( {
				id,
				label,
				isEligible: ( item ) => item.occurrence_type === type,
				callback: ( [ item ] ) => openDeletion( item ),
			} ) ),
		],
		[ openDeletion ]
	);

	return (
		<div className="wrap">
			<h1>{ __( 'All Events', 'fair-events' ) }</h1>

			{ deletionNotice && (
				<Notice
					status="success"
					onRemove={ () => setDeletionNotice( null ) }
				>
					{ deletionNotice }
				</Notice>
			) }
			{ refreshFailed && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={ [
						{
							label: __( 'Refresh the list', 'fair-events' ),
							onClick: refreshList,
						},
					] }
				>
					{ __(
						'The list could not be refreshed and may be out of date.',
						'fair-events'
					) }
				</Notice>
			) }

			<Card ref={ listRef }>
				<CardBody>
					<DataViews
						data={ flattenedEvents }
						fields={ fields }
						view={ view }
						onChangeView={ setView }
						paginationInfo={ paginationInfo }
						defaultLayouts={ DEFAULT_LAYOUTS }
						actions={ actions }
						getItemLevel={ getItemLevel }
						isLoading={ isLoading }
						getItemId={ ( item ) => item.id }
					/>
				</CardBody>
			</Card>

			{ wording && (
				<ConfirmActionModal
					title={ wording.title }
					confirmLabel={ wording.confirmLabel }
					busyLabel={ wording.busyLabel }
					isDestructive
					isBusy={ deletion.isBusy }
					error={ deletion.error }
					onConfirm={ () => deletion.run( deleteTarget ) }
					onCancel={ cancelDeletion }
				>
					<DeletionConsequences wording={ wording } />
				</ConfirmActionModal>
			) }
		</div>
	);
}
