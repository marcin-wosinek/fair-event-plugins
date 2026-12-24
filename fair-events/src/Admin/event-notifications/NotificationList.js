/**
 * WordPress dependencies
 */
import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useMemo, useRef } from '@wordpress/element';
import { DataViews } from '@wordpress/dataviews';
import {
	Button,
	Notice,
	SelectControl,
	TextControl,
} from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	TableMessage,
	ListToolbar,
	ListToolbarField,
	ResultCount,
	AppliedFilters,
	ListPagination,
	pageRange,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import useDeleteAction from './useDeleteAction.js';
import useDuplicateAction from './useDuplicateAction.js';
import { ACTIONS, FIELDS } from './listFields.js';
import { notificationItem, whatsappItem } from './listItems.js';
import { tokenStatus } from './TelegramChannel.js';
import { linkTo } from './navigation.js';
import { rowMatchesSearch } from './whatsapp.js';
import { TYPE_LABELS } from './shared.js';

const PER_PAGE = 20;

const DEFAULT_LAYOUTS = {
	table: {},
};

const DEFAULT_VIEW = {
	type: 'table',
	filters: [],
	titleField: 'name',
	fields: [ 'audience', 'status', 'next_send', 'latest' ],
	layout: {
		enableMoving: false,
		styles: {
			audience: { width: '20%' },
			status: { width: '13%' },
			next_send: { width: '14%' },
			latest: { width: '18%' },
		},
	},
};

const getItemId = ( item ) => item.id;

// The URL holds the search, the feed and the page, changed by the list's
// own controls; the table offers nothing that changes the view.
const keepView = () => {};

/**
 * How many notifications match, with the shown range when there are pages.
 *
 * @param {number} page  Current page.
 * @param {number} total Number of matching notifications.
 * @return {string} Count text.
 */
function countText( page, total ) {
	if ( total <= PER_PAGE ) {
		return sprintf(
			/* translators: %d: number of notifications */
			_n( '%d notification', '%d notifications', total, 'fair-events' ),
			total
		);
	}
	const { first, last } = pageRange( page, PER_PAGE, total );
	return sprintf(
		/* translators: 1: first shown position, 2: last shown position, 3: number of notifications */
		_n(
			'%1$d–%2$d of %3$d notification',
			'%1$d–%2$d of %3$d notifications',
			total,
			'fair-events'
		),
		first,
		last,
		total
	);
}

/**
 * Who or where a notification sends to, without loading any recipient list.
 *
 * @param {Object} configuration Configuration payload.
 * @return {string} Summary.
 */
export function audienceSummary( configuration ) {
	if ( 'telegram' === configuration.type ) {
		const chats = configuration.chat_ids || [];
		return chats.length
			? chats.join( ', ' )
			: __( 'No chat or channel yet', 'fair-events' );
	}
	if ( 'instagram' === configuration.type ) {
		return configuration.account?.username
			? `@${ configuration.account.username }`
			: __( 'The connected Instagram account', 'fair-events' );
	}
	if ( 'bulk_email' === configuration.type ) {
		return __(
			'Subscribers of this event feed, chosen by Fair Audience',
			'fair-events'
		);
	}
	return configuration.recipient || __( 'No address yet', 'fair-events' );
}

/**
 * What keeps a notification from sending as set up, if anything.
 *
 * @param {Object} configuration Configuration payload.
 * @return {string|null} The problem.
 */
export function integrationProblem( configuration ) {
	if ( 'active' !== configuration.state ) {
		return configuration.state_message || null;
	}
	if ( configuration.configuration_error ) {
		return configuration.configuration_error;
	}
	if (
		'telegram' === configuration.type &&
		! ( configuration.token_configured && configuration.token_valid )
	) {
		return tokenStatus( configuration ).message;
	}
	if (
		'instagram' === configuration.type &&
		configuration.account &&
		! configuration.account.usable
	) {
		return (
			configuration.account.message ||
			__(
				'Instagram is not connected. Connect an account in Fair Events → Instagram.',
				'fair-events'
			)
		);
	}
	return null;
}

/**
 * Whether a notification matches a search, by its name, kind or audience.
 *
 * @param {Object} configuration Configuration payload.
 * @param {string} search        Typed search.
 * @return {boolean} Whether it matches.
 */
export function matchesSearch( configuration, search ) {
	const needle = search.trim().toLowerCase();
	if ( ! needle ) {
		return true;
	}
	return [
		configuration.name,
		TYPE_LABELS[ configuration.type ],
		audienceSummary( configuration ),
	].some( ( text ) => ( text || '' ).toLowerCase().includes( needle ) );
}

/**
 * Individual email's event selection meaning every published local event,
 * not an event feed. Mirrors IndividualEmailSettings::LOCAL_EVENTS.
 */
const LOCAL_EVENTS = '@local';

/**
 * The event feed a notification's saved settings send events from.
 *
 * @param {Object} configuration Configuration payload.
 * @return {string} Event feed slug, or '' when it names none.
 */
export function feedOf( configuration ) {
	if ( 'individual_email' === configuration.type ) {
		const selection = configuration.event_selection || '';
		return LOCAL_EVENTS === selection ? '' : selection;
	}
	return configuration.source_slug || '';
}

/**
 * Options of the event feed filter: every feed, then each enabled feed. A
 * feed in the URL that is not enabled stays selected, marked unavailable.
 *
 * @param {Array}  sources Enabled event feeds.
 * @param {string} current Feed slug in the URL.
 * @return {Array} Select options.
 */
function feedOptions( sources, current ) {
	const options = [
		{ value: '', label: __( 'All feeds', 'fair-events' ) },
		...sources.map( ( source ) => ( {
			value: source.slug,
			label: source.name || source.slug,
		} ) ),
	];
	if ( current && ! sources.some( ( source ) => source.slug === current ) ) {
		options.push( {
			value: current,
			label: sprintf(
				/* translators: %s: event feed slug */
				__( '%s (unavailable)', 'fair-events' ),
				current
			),
		} );
	}
	return options;
}

/**
 * Why the list shows no notification.
 *
 * @param {Object} props
 * @param {number} props.total    Number of notifications.
 * @param {number} props.inFeed   Number of notifications of the selected feed.
 * @param {string} props.feedName Selected feed's name, or '' for every feed.
 * @param {string} props.search   Typed search.
 * @return {string} Message.
 */
function emptyMessage( { total, inFeed, feedName, search } ) {
	if ( 0 === total ) {
		return __(
			'There is no notification yet. Add one below.',
			'fair-events'
		);
	}
	if ( feedName && 0 === inFeed ) {
		return sprintf(
			/* translators: %s: event feed name */
			__( 'No notification sends events from “%s”.', 'fair-events' ),
			feedName
		);
	}
	if ( feedName ) {
		return sprintf(
			/* translators: 1: the typed search, 2: event feed name */
			__( 'No notification of “%2$s” matches “%1$s”.', 'fair-events' ),
			search,
			feedName
		);
	}
	return sprintf(
		/* translators: %s: the typed search */
		__( 'No notification matches “%s”.', 'fair-events' ),
		search
	);
}

/**
 * Every notification in a searchable list of pages, which can be narrowed
 * to one event feed. Each row (see listFields.js) links to its editor and
 * shows whether it is on, where it sends, its next send and its latest send
 * or test, with Edit and a menu of History, Duplicate and Delete. Once one
 * is deleted, focus moves to the search, the list's first control, and the
 * result is reported above the list. On narrow screens the table scrolls
 * sideways inside its frame, with the actions always in view.
 *
 * Membership follows saved settings: a draft that changes a notification's
 * feed moves it only once it is saved.
 *
 * When a companion plugin lists its WhatsApp feeds as rows (see
 * WHATSAPP_FILTER), each feed's WhatsApp row follows the notifications and
 * is searched, filtered by its feed and paged with them. Until the rows
 * are read, or when reading them fails, a message below the list says so.
 *
 * @param {Object}   props
 * @param {Array}    props.configurations     Configuration payloads.
 * @param {Array}    props.sources            Enabled event feeds.
 * @param {Array}    props.dirty              IDs of notifications with unsaved changes.
 * @param {Object}   props.location           View state.
 * @param {Function} props.navigate           Changes the view.
 * @param {Function} props.onDuplicated       Receives the payload of a duplicated notification's copy.
 * @param {Function} props.onDeleted          Receives the payload of a deleted notification.
 * @param {Object}   [props.deleted]          The last deletion's report, `{ message }`, or null.
 * @param {Function} [props.onDismissDeleted] Hides the deletion report.
 * @param {Function} [props.onAdd]            Moves to the Add a notification form.
 * @param {Object}   [props.whatsapp]         From useWhatsAppRows(), or null.
 * @return {JSX.Element} The list.
 */
export default function NotificationList( {
	configurations,
	sources = [],
	dirty,
	location,
	navigate,
	onDuplicated,
	onDeleted,
	deleted = null,
	onDismissDeleted,
	onAdd,
	whatsapp = null,
} ) {
	const searchField = useRef();
	// The deleted row and its dialog are gone; keep focus in the list.
	useEffect( () => {
		if ( deleted ) {
			searchField.current?.focus();
		}
	}, [ deleted ] );

	const listRef = useRef();
	const duplication = useDuplicateAction( { onDuplicated } );
	const focusRowActions = useCallback( ( { itemId } ) => {
		const row = listRef.current
			?.querySelector( `[data-notification-item="${ itemId }"]` )
			?.closest( 'tr' );
		// A refresh may have removed the row meanwhile.
		(
			row?.querySelector( '.dataviews-all-actions-button' ) ||
			searchField.current
		)?.focus();
	}, [] );
	const deletion = useDeleteAction( {
		onDeleted,
		onCancelled: focusRowActions,
	} );

	const { feed } = location;
	const selectedFeed = feed
		? sources.find( ( source ) => source.slug === feed )
		: null;
	const unavailable = !! feed && ! selectedFeed;
	// Every row of the list: the notifications, then the WhatsApp feeds.
	const items = [
		...configurations.map( ( configuration ) => ( {
			feed: feedOf( configuration ),
			configuration,
		} ) ),
		...( whatsapp?.rows || [] ).map( ( row ) => ( {
			feed: row.feed,
			whatsapp: row,
		} ) ),
	];
	const inFeed = unavailable
		? []
		: items.filter( ( item ) => ! feed || item.feed === feed );
	const matching = inFeed.filter( ( item ) =>
		item.configuration
			? matchesSearch( item.configuration, location.search )
			: rowMatchesSearch( item.whatsapp, location.search )
	);
	const selectFeed = ( slug ) =>
		navigate( { ...location, feed: slug, listPage: 1 } );
	const totalPages = Math.max( 1, Math.ceil( matching.length / PER_PAGE ) );
	const page = Math.min( location.listPage, totalPages );
	const shown = matching
		.slice( ( page - 1 ) * PER_PAGE, page * PER_PAGE )
		.map( ( { configuration, whatsapp: row } ) =>
			configuration
				? notificationItem( configuration, {
						audience: audienceSummary( configuration ),
						problem: integrationProblem( configuration ),
						isDirty: dirty.includes( configuration.id ),
						navigate,
						duplication,
						askDelete: deletion.ask,
					} )
				: whatsappItem( row )
		);
	const view = useMemo(
		() => ( {
			...DEFAULT_VIEW,
			search: location.search,
			page,
			perPage: PER_PAGE,
		} ),
		[ location.search, page ]
	);
	const paginationInfo = { totalItems: matching.length, totalPages };
	const feedLabel = selectedFeed
		? selectedFeed.name || selectedFeed.slug
		: feed;
	const hasCriteria = !! location.search.trim() || !! feed;
	// Clearing removes the control that had focus; keep it in the list.
	const clearFilters = () => {
		navigate( { ...location, search: '', feed: '', listPage: 1 } );
		searchField.current?.focus();
	};
	let whatsappError = null;
	if ( whatsapp?.error && whatsapp.rows ) {
		whatsappError = sprintf(
			/* translators: %s: error message */
			__(
				'The WhatsApp feeds could not be refreshed, so what is shown may be out of date. %s',
				'fair-events'
			),
			whatsapp.error
		);
	} else if ( whatsapp?.error ) {
		whatsappError = sprintf(
			/* translators: %s: error message */
			__(
				'The WhatsApp feeds could not be loaded, so they are missing from the list. %s',
				'fair-events'
			),
			whatsapp.error
		);
	}
	const applied = [];
	if ( location.search.trim() ) {
		applied.push(
			sprintf(
				/* translators: %s: the typed search */
				__( 'Search: %s', 'fair-events' ),
				location.search.trim()
			)
		);
	}
	if ( feed ) {
		applied.push(
			sprintf(
				/* translators: %s: event feed name */
				__( 'Event feed: %s', 'fair-events' ),
				feedLabel
			)
		);
	}
	return (
		<div className="fair-events-notifications__list">
			{ deleted && (
				<Notice
					status="success"
					className="fair-events-notifications__deleted"
					onRemove={ onDismissDeleted }
				>
					{ deleted.message }
				</Notice>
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
					! unavailable &&
					0 < matching.length && (
						<ResultCount>
							{ countText( page, matching.length ) }
						</ResultCount>
					)
				}
			>
				<ListToolbarField wide>
					<TextControl
						ref={ searchField }
						className="fair-events-notifications__search"
						label={ __( 'Search notifications', 'fair-events' ) }
						help={ __(
							'By name, kind, address or chat.',
							'fair-events'
						) }
						value={ location.search }
						onChange={ ( search ) =>
							navigate(
								{ ...location, search, listPage: 1 },
								{ replace: true }
							)
						}
					/>
				</ListToolbarField>
				<ListToolbarField>
					<SelectControl
						className="fair-events-notifications__feed"
						label={ __( 'Event feed', 'fair-events' ) }
						help={ __(
							'Shows the notifications that send events from this feed.',
							'fair-events'
						) }
						value={ feed }
						options={ feedOptions( sources, feed ) }
						onChange={ selectFeed }
					/>
				</ListToolbarField>
			</ListToolbar>
			<AppliedFilters
				label={ __( 'Applied filters:', 'fair-events' ) }
				items={ applied }
			/>

			{ unavailable && (
				<Notice
					status="warning"
					isDismissible={ false }
					actions={ [
						{
							label: __( 'Show all feeds', 'fair-events' ),
							onClick: () => selectFeed( '' ),
							variant: 'secondary',
						},
					] }
				>
					{ sprintf(
						/* translators: %s: event feed slug */
						__(
							'The event feed “%s” is not available: it does not exist, was deleted or is turned off. No notification is listed for it.',
							'fair-events'
						),
						feed
					) }
				</Notice>
			) }

			{ ! unavailable && 0 === matching.length && (
				<TableMessage
					status={ 0 === items.length ? 'empty' : 'no-results' }
					onClear={ hasCriteria ? clearFilters : undefined }
					clearLabel={ __( 'Clear filters', 'fair-events' ) }
					actions={
						onAdd && (
							<Button variant="secondary" onClick={ onAdd }>
								{ __(
									'Add your first notification',
									'fair-events'
								) }
							</Button>
						)
					}
				>
					{ emptyMessage( {
						total: items.length,
						inFeed: inFeed.length,
						feedName: selectedFeed
							? selectedFeed.name || selectedFeed.slug
							: '',
						search: location.search,
					} ) }
				</TableMessage>
			) }

			{ 0 < matching.length && (
				<section
					ref={ listRef }
					aria-label={ __( 'Notifications', 'fair-events' ) }
					className="fair-events-notifications__list-table"
				>
					<DataViews
						data={ shown }
						fields={ FIELDS }
						view={ view }
						onChangeView={ keepView }
						paginationInfo={ paginationInfo }
						defaultLayouts={ DEFAULT_LAYOUTS }
						actions={ ACTIONS }
						getItemId={ getItemId }
					>
						<DataViews.Layout />
					</DataViews>
				</section>
			) }

			{ whatsappError && (
				<TableMessage
					status="error"
					onRetry={ whatsapp.reload }
					retryLabel={ __( 'Try again', 'fair-events' ) }
				>
					{ whatsappError }
				</TableMessage>
			) }
			{ whatsapp && ! whatsapp.rows && ! whatsapp.error && (
				<TableMessage status="loading">
					{ __( 'Loading WhatsApp feeds…', 'fair-events' ) }
				</TableMessage>
			) }

			<ListPagination
				page={ page }
				totalPages={ totalPages }
				label={ __( 'Notification pages', 'fair-events' ) }
				positionLabel={ sprintf(
					/* translators: 1: current page number, 2: number of pages */
					__( 'Page %1$d of %2$d', 'fair-events' ),
					page,
					totalPages
				) }
				previousLabel={ __( 'Previous page', 'fair-events' ) }
				nextLabel={ __( 'Next page', 'fair-events' ) }
				pageProps={ ( number ) =>
					linkTo( navigate, { ...location, listPage: number } )
				}
			/>
			{ deletion.dialog }
		</div>
	);
}
