/**
 * WordPress dependencies
 */
import { useState, useEffect, useMemo, useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews';
import { Button, Notice, Modal } from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	StatusLabel,
	TableMessage,
	ListHeader,
	ListToolbar,
	ResultCount,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import SourceForm from './components/SourceForm.js';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const detailsUrl = ( source ) =>
	`admin.php?page=fair-events-source-view&source_id=${ source.id }`;

const feedName = ( source ) =>
	source.name || __( '(untitled feed)', 'fair-events-experimental' );

const getIcalUrl = ( slug ) => {
	const template =
		window.fairEventsSourcesData?.icalUrlTemplate ||
		'/wp-json/fair-events/v1/sources/{slug}/ical';
	return template.replace( '{slug}', slug );
};

const getJsonUrl = ( slug ) => {
	const template =
		window.fairEventsSourcesData?.jsonUrlTemplate ||
		'/wp-json/fair-events/v1/sources/{slug}/json';
	return template.replace( '{slug}', slug );
};

// A Fair Events that shows each feed's weekly summary in Event
// notifications (#2579) takes the column's place.
const showsWhatsAppSummary = () =>
	! window.fairEventsSourcesData?.summaryInNotifications;

const getWhatsAppSummary = ( source ) => {
	if ( ! source.weekly_summary_url ) {
		return __(
			'Choose a page to enable the WhatsApp summary.',
			'fair-events-experimental'
		);
	}
	if ( ! source.enabled ) {
		return __(
			'Enable this feed to use its WhatsApp summary.',
			'fair-events-experimental'
		);
	}
	return (
		<a href={ source.weekly_summary_url }>
			{ __( 'Open WhatsApp summary', 'fair-events-experimental' ) }
		</a>
	);
};

const inputCount = ( source ) => source.data_sources?.length || 0;

const DEFAULT_LAYOUTS = {
	table: {},
};

// The list is always complete and in the server's order, so no column sorts,
// filters or hides.
const FIXED_FIELD = {
	enableSorting: false,
	enableHiding: false,
	filterBy: false,
};

const FIELDS = [
	{
		...FIXED_FIELD,
		id: 'name',
		label: __( 'Feed', 'fair-events-experimental' ),
		getValue: ( { item } ) => feedName( item ),
		render: ( { item } ) => (
			<a href={ detailsUrl( item ) } data-feed-id={ item.id }>
				{ feedName( item ) }
			</a>
		),
	},
	{
		...FIXED_FIELD,
		id: 'slug',
		label: __( 'Slug', 'fair-events-experimental' ),
		getValue: ( { item } ) => item.slug,
		render: ( { item } ) => (
			<span className="fair-events-sources-page__slug">
				{ item.slug }
			</span>
		),
	},
	{
		...FIXED_FIELD,
		id: 'inputs',
		label: __( 'Feed inputs', 'fair-events-experimental' ),
		getValue: ( { item } ) => inputCount( item ),
		render: ( { item } ) =>
			sprintf(
				/* translators: %d: number of feed inputs */
				_n(
					'%d feed input',
					'%d feed inputs',
					inputCount( item ),
					'fair-events-experimental'
				),
				inputCount( item )
			),
	},
	{
		...FIXED_FIELD,
		id: 'whatsapp',
		label: __( 'WhatsApp', 'fair-events-experimental' ),
		getValue: ( { item } ) => item.weekly_summary_url || '',
		render: ( { item } ) => getWhatsAppSummary( item ),
	},
	{
		...FIXED_FIELD,
		id: 'status',
		label: __( 'Status', 'fair-events-experimental' ),
		getValue: ( { item } ) => ( item.enabled ? 'enabled' : 'disabled' ),
		render: ( { item } ) =>
			item.enabled ? (
				<StatusLabel tone="success">
					{ __( 'Enabled', 'fair-events-experimental' ) }
				</StatusLabel>
			) : (
				<StatusLabel tone="neutral">
					{ __( 'Disabled', 'fair-events-experimental' ) }
				</StatusLabel>
			),
	},
];

const getDefaultView = () => ( {
	type: 'table',
	search: '',
	filters: [],
	page: 1,
	titleField: 'name',
	descriptionField: 'slug',
	fields: showsWhatsAppSummary()
		? [ 'inputs', 'whatsapp', 'status' ]
		: [ 'inputs', 'status' ],
	layout: {
		enableMoving: false,
		styles: { whatsapp: { width: '30%' } },
	},
} );

// DataViews compares item IDs as strings.
const getFeedId = ( source ) => String( source.id );

const SourcesList = () => {
	const [ sources, setSources ] = useState( [] );
	const [ hasLoaded, setHasLoaded ] = useState( false );
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	// One action result at a time; `key` re-announces a repeated message.
	const [ notice, setNotice ] = useState( null );
	const [ isFormOpen, setIsFormOpen ] = useState( false );
	const [ editingSource, setEditingSource ] = useState( null );
	const [ view, setView ] = useState( getDefaultView );
	const deleteFeed = useConfirmAction();
	const headingRef = useRef( null );
	const listRef = useRef( null );
	// What gets keyboard focus once the open dialog is gone: the heading, or
	// the 'edit' or 'menu' button of a feed's row.
	const focusTargetRef = useRef( null );
	const latestLoad = useRef( 0 );
	const noticeKey = useRef( 0 );

	const showNotice = ( status, message ) => {
		noticeKey.current += 1;
		setNotice( { status, message, key: noticeKey.current } );
	};

	// Loaded rows stay mounted while a reload runs or fails, so the
	// organizer keeps their place and focus can return to a row's controls.
	const loadSources = async () => {
		const request = ++latestLoad.current;
		setLoading( true );
		setLoadError( null );

		try {
			const data = await apiFetch( {
				path: '/fair-events/v1/sources',
			} );
			if ( request === latestLoad.current ) {
				setSources( Array.isArray( data ) ? data : [] );
				setHasLoaded( true );
			}
		} catch ( err ) {
			if ( request === latestLoad.current ) {
				setLoadError(
					err?.message ||
						__(
							'Failed to load event feeds.',
							'fair-events-experimental'
						)
				);
			}
		} finally {
			if ( request === latestLoad.current ) {
				setLoading( false );
			}
		}
	};

	useEffect( () => {
		loadSources();
	}, [] );

	// The deleted row's menu button is gone, a menu item that opened a dialog
	// is gone when the dialog closes, and DataViews makes the table inert while
	// it reloads. Hand focus on once those are over, unless the user has moved
	// on by then.
	const isDialogOpen = isFormOpen || !! deleteFeed.target;
	useEffect( () => {
		const target = focusTargetRef.current;
		if ( isDialogOpen || ! target ) {
			return;
		}
		if ( 'heading' === target.control ) {
			headingRef.current?.focus();
			focusTargetRef.current = null;
			return;
		}
		if ( loading ) {
			return;
		}
		const { activeElement, body } = document;
		if ( ! activeElement || activeElement === body ) {
			const row = listRef.current
				?.querySelector( `[data-feed-id="${ target.id }"]` )
				?.closest( 'tr' );
			// On narrow screens Edit is in the menu, the row's only button.
			const button = row?.querySelector(
				'edit' === target.control ? 'button' : 'button[aria-haspopup]'
			);
			( button || headingRef.current )?.focus();
		}
		focusTargetRef.current = null;
	}, [ isDialogOpen, loading ] );

	const handleCreate = () => {
		setEditingSource( null );
		setIsFormOpen( true );
	};

	const handleEdit = ( source ) => {
		focusTargetRef.current = { control: 'edit', id: source.id };
		setEditingSource( source );
		setIsFormOpen( true );
	};

	const handleCopy = async ( source, kind ) => {
		const name = feedName( source );
		const url =
			'ical' === kind
				? getIcalUrl( source.slug )
				: getJsonUrl( source.slug );
		try {
			if ( ! window.navigator?.clipboard?.writeText ) {
				throw new Error( 'Clipboard API unavailable' );
			}
			await window.navigator.clipboard.writeText( url );
		} catch {
			showNotice(
				'error',
				'ical' === kind
					? sprintf(
							/* translators: 1: event feed name, 2: iCal feed URL */
							__(
								'The iCal feed URL for “%1$s” could not be copied to the clipboard. Copy it here instead: %2$s',
								'fair-events-experimental'
							),
							name,
							url
						)
					: sprintf(
							/* translators: 1: event feed name, 2: JSON API URL */
							__(
								'The JSON API URL for “%1$s” could not be copied to the clipboard. Copy it here instead: %2$s',
								'fair-events-experimental'
							),
							name,
							url
						)
			);
			return;
		}
		showNotice(
			'success',
			'ical' === kind
				? sprintf(
						/* translators: %s: event feed name */
						__(
							'iCal feed URL for “%s” copied.',
							'fair-events-experimental'
						),
						name
					)
				: sprintf(
						/* translators: %s: event feed name */
						__(
							'JSON API URL for “%s” copied.',
							'fair-events-experimental'
						),
						name
					)
		);
	};

	const handleDeleteRequest = ( source ) => {
		focusTargetRef.current = { control: 'menu', id: source.id };
		deleteFeed.open( source );
	};

	const handleDelete = () =>
		deleteFeed.run(
			async ( source ) => {
				await apiFetch( {
					path: `/fair-events/v1/sources/${ source.id }`,
					method: 'DELETE',
				} );
				setSources( ( current ) =>
					current.filter( ( item ) => item.id !== source.id )
				);
				showNotice(
					'success',
					sprintf(
						/* translators: %s: event feed name */
						__(
							'Event feed “%s” deleted.',
							'fair-events-experimental'
						),
						feedName( source )
					)
				);
				focusTargetRef.current = { control: 'heading' };
				loadSources();
			},
			__(
				'The event feed could not be deleted. Try again.',
				'fair-events-experimental'
			)
		);

	const handleFormSuccess = () => {
		setIsFormOpen( false );
		setEditingSource( null );
		showNotice(
			'success',
			editingSource
				? __( 'Event feed updated.', 'fair-events-experimental' )
				: __( 'Event feed created.', 'fair-events-experimental' )
		);
		loadSources();
	};

	const handleFormCancel = () => {
		setIsFormOpen( false );
		setEditingSource( null );
	};

	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit', 'fair-events-experimental' ),
				isPrimary: true,
				callback: ( [ source ] ) => handleEdit( source ),
			},
			{
				id: 'copy-ical',
				label: __( 'Copy iCal feed URL', 'fair-events-experimental' ),
				callback: ( [ source ] ) => handleCopy( source, 'ical' ),
			},
			{
				id: 'copy-json',
				label: __( 'Copy JSON API URL', 'fair-events-experimental' ),
				callback: ( [ source ] ) => handleCopy( source, 'json' ),
			},
			{
				id: 'delete',
				label: __( 'Delete', 'fair-events-experimental' ),
				callback: ( [ source ] ) => handleDeleteRequest( source ),
			},
		],
		// The handlers only call state setters and write refs.
		[]
	);

	// One page holding every feed.
	const fullView = useMemo(
		() => ( { ...view, perPage: sources.length } ),
		[ view, sources.length ]
	);
	const paginationInfo = useMemo(
		() => ( { totalItems: sources.length, totalPages: 1 } ),
		[ sources.length ]
	);

	const loadErrorMessage = loadError && (
		<TableMessage
			status="error"
			onRetry={ loadSources }
			retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
		>
			{ loadError }
		</TableMessage>
	);

	const addFirstButton = (
		<Button variant="secondary" onClick={ handleCreate }>
			{ __( 'Add your first event feed', 'fair-events-experimental' ) }
		</Button>
	);

	let body;
	if ( ! hasLoaded ) {
		body =
			loading || ! loadError ? (
				<TableMessage status="loading">
					{ __( 'Loading event feeds…', 'fair-events-experimental' ) }
				</TableMessage>
			) : (
				loadErrorMessage
			);
	} else {
		body = (
			<>
				{ loadErrorMessage }
				{ sources.length === 0 ? (
					<TableMessage status="empty" actions={ addFirstButton }>
						{ __(
							'No event feeds yet. Add your first event feed to get started.',
							'fair-events-experimental'
						) }
					</TableMessage>
				) : (
					<>
						{ /* The complete list, unpaginated and unfiltered. */ }
						<ListToolbar
							count={
								<ResultCount>
									{ sprintf(
										/* translators: %d: number of event feeds */
										_n(
											'%d event feed',
											'%d event feeds',
											sources.length,
											'fair-events-experimental'
										),
										sources.length
									) }
								</ResultCount>
							}
						/>
						<div
							ref={ listRef }
							className="fair-events-sources-page__list"
						>
							<DataViews
								data={ sources }
								fields={ FIELDS }
								view={ fullView }
								onChangeView={ setView }
								paginationInfo={ paginationInfo }
								defaultLayouts={ DEFAULT_LAYOUTS }
								actions={ actions }
								getItemId={ getFeedId }
								isLoading={ loading }
							>
								<DataViews.Layout />
							</DataViews>
						</div>
					</>
				) }
			</>
		);
	}

	return (
		<div className="wrap fair-events-sources-page">
			<ListHeader
				ref={ headingRef }
				title={ __( 'Event Feeds', 'fair-events-experimental' ) }
				actions={
					<Button variant="primary" onClick={ handleCreate }>
						{ __( 'Add Event Feed', 'fair-events-experimental' ) }
					</Button>
				}
			/>
			{ notice && (
				<Notice
					key={ notice.key }
					status={ notice.status }
					isDismissible
					onRemove={ () => setNotice( null ) }
					className="fair-events-sources-page__notice"
				>
					{ notice.message }
				</Notice>
			) }
			{ body }

			{ deleteFeed.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: event feed name */
						__(
							'Delete event feed — %s',
							'fair-events-experimental'
						),
						feedName( deleteFeed.target )
					) }
					confirmLabel={ __(
						'Delete event feed',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Deleting…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ deleteFeed.isBusy }
					error={ deleteFeed.error }
					onConfirm={ handleDelete }
					onCancel={ deleteFeed.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: event feed slug */
							__(
								'Its iCal and JSON feed URLs (slug “%s”) stop working for every calendar or site that reads them.',
								'fair-events-experimental'
							),
							deleteFeed.target.slug
						) }
					</p>
					<p>
						{ __(
							'Events and categories included in the feed are not changed. Deleting the feed cannot be undone.',
							'fair-events-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ isFormOpen && (
				<Modal
					title={
						editingSource
							? __(
									'Edit Event Feed',
									'fair-events-experimental'
								)
							: __( 'Add Event Feed', 'fair-events-experimental' )
					}
					onRequestClose={ handleFormCancel }
					style={ { maxWidth: '800px', width: '100%' } }
				>
					<SourceForm
						source={ editingSource }
						onSuccess={ handleFormSuccess }
						onCancel={ handleFormCancel }
					/>
				</Modal>
			) }
		</div>
	);
};

export default SourcesList;
