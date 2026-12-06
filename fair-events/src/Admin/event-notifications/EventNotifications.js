/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { Button, ExternalLink, Notice } from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	ListHeader,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import AddNotification, { ADD_KIND_ID } from './AddNotification.js';
import ConfigurationView from './ConfigurationView.js';
import HistoryView from './HistoryView.js';
import NotificationList from './NotificationList.js';
import SaleAlertsSection from './SaleAlertsSection.js';
import WhatsAppRemindersEntry from './WhatsAppRemindersEntry.js';
import { DraftsContext, useDraftStore } from './drafts.js';
import { linkTo, useLocationState } from './navigation.js';
import {
	WhatsAppView,
	useWhatsAppExtension,
	useWhatsAppRows,
	whatsappContext,
} from './whatsapp.js';
import {
	PATH,
	TYPE_LABELS,
	errorMessage,
	useUnsavedWarning,
} from './shared.js';

/**
 * Apply a read of the page payload, keeping each configuration saved or
 * added after the read was issued, and leaving out each one deleted after
 * it: the read may not include that change.
 *
 * @param {Object|null} current   Shown payload.
 * @param {Object}      read      Payload read from the server.
 * @param {number}      requested Number the read was issued with.
 * @param {Object}      saved     Number of each configuration's last save, by ID.
 * @param {Object}      [deleted] Number of each configuration's deletion, by ID.
 * @return {Object} Payload to show.
 */
export function mergeRead( current, read, requested, saved, deleted = {} ) {
	const gone = ( { id } ) => deleted[ id ] > requested;
	const next = read.configurations.some( gone )
		? {
				...read,
				configurations: read.configurations.filter(
					( configuration ) => ! gone( configuration )
				),
			}
		: read;
	if ( ! current ) {
		return next;
	}
	const newer = ( id ) => saved[ id ] > requested;
	const shown = Object.fromEntries(
		current.configurations.map( ( configuration ) => [
			configuration.id,
			configuration,
		] )
	);
	const configurations = next.configurations.map( ( configuration ) =>
		newer( configuration.id ) && shown[ configuration.id ]
			? shown[ configuration.id ]
			: configuration
	);
	current.configurations.forEach( ( configuration ) => {
		if (
			newer( configuration.id ) &&
			! next.configurations.some( ( { id } ) => id === configuration.id )
		) {
			configurations.push( configuration );
		}
	} );
	return { ...next, configurations };
}

/**
 * Event notifications admin page: the list of notifications, each one's
 * editor and history, and the history of all of them. The view is kept in
 * the URL.
 *
 * Each notification keeps its unsaved draft while other views are open, by
 * its ID, until the page is left; leaving it with unsaved drafts is warned
 * about.
 *
 * @param {Object}      props
 * @param {string|null} props.sourcesUrl           Event Sources admin page, when it exists.
 * @param {string|null} props.whatsappRemindersUrl Page of an older Fair Events Experimental's WhatsApp sharing reminders, when it exists. A current one adds its WhatsApp feeds to this page instead.
 * @return {JSX.Element} The page.
 */
export default function EventNotifications( {
	sourcesUrl,
	whatsappRemindersUrl = null,
} ) {
	const [ data, setData ] = useState( null );
	const [ loadError, setLoadError ] = useState( null );
	const [ location, navigate ] = useLocationState();
	// A message about how the view was reached, with the view it belongs
	// to: it is shown there only, so it is gone as soon as the view changes.
	const [ flash, setFlash ] = useState( null );
	const { store, dirty, remove } = useDraftStore();
	// The last deletion's report, shown above the list.
	const [ deleted, setDeleted ] = useState( null );
	useUnsavedWarning( dirty.length > 0 );
	const whatsapp = useWhatsAppExtension();
	const whatsappLinks = whatsappContext( { store, dirty, navigate } );
	// A current companion plugin lists its WhatsApp feeds in the list.
	const whatsappRows = useWhatsAppRows( whatsapp, whatsappLinks );
	const reloadWhatsApp = whatsappRows?.reload;

	// Orders reads against saves. `issued` numbers every read and save as it
	// happens, `applied` is the newest read shown, `saved` the number of
	// each configuration's last save or addition and `deleted` of its
	// deletion, by ID: a read issued before it may predate it.
	const requests = useRef( {
		issued: 0,
		applied: 0,
		saved: {},
		deleted: {},
	} );

	const load = useCallback( () => {
		const requested = ++requests.current.issued;
		return apiFetch( { path: PATH } ).then(
			( next ) => {
				if ( requested < requests.current.applied ) {
					return;
				}
				requests.current.applied = requested;
				const { saved, deleted: removed } = requests.current;
				setLoadError( null );
				setData( ( current ) =>
					mergeRead( current, next, requested, saved, removed )
				);
			},
			( error ) => {
				// A newer read answered already; this failure is out of date.
				if ( requested < requests.current.applied ) {
					return;
				}
				throw error;
			}
		);
	}, [] );

	// A failed read is reported with a retry. The shown list and every
	// draft stay as they are until a read succeeds.
	const reload = useCallback( () => {
		load().catch( ( error ) =>
			setLoadError(
				errorMessage(
					error,
					__( 'Failed to load event notifications.', 'fair-events' )
				)
			)
		);
	}, [ load ] );

	const initialLoad = useCallback( () => {
		setLoadError( null );
		reload();
	}, [ reload ] );

	useEffect( () => {
		initialLoad();
	}, [ initialLoad ] );

	// The list shows each notification's latest send, which a test sent
	// from its editor may have changed.
	const { view } = location;
	const previousView = useRef( view );
	useEffect( () => {
		if ( 'list' === view && 'list' !== previousView.current ) {
			reload();
			reloadWhatsApp?.();
		}
		previousView.current = view;
	}, [ view, reload, reloadWhatsApp ] );

	// Credentials and plugins are changed on other screens, usually in
	// another tab. Coming back re-reads availability and status; each
	// section keeps its own unsaved edits.
	const refresh = useCallback( () => {
		if ( 'hidden' === document.visibilityState ) {
			return;
		}
		reload();
		if ( 'list' === view ) {
			reloadWhatsApp?.();
		}
	}, [ reload, reloadWhatsApp, view ] );

	useEffect( () => {
		window.addEventListener( 'focus', refresh );
		document.addEventListener( 'visibilitychange', refresh );
		return () => {
			window.removeEventListener( 'focus', refresh );
			document.removeEventListener( 'visibilitychange', refresh );
		};
	}, [ refresh ] );

	// A save answers with the saved configuration only; an added one goes
	// last, in creation order.
	const onSaved = useCallback( ( id, configuration ) => {
		requests.current.saved[ id ] = ++requests.current.issued;
		setData( ( current ) => ( {
			...current,
			configurations: current.configurations.some(
				( shown ) => shown.id === id
			)
				? current.configurations.map( ( shown ) =>
						shown.id === id ? configuration : shown
					)
				: [ ...current.configurations, configuration ],
		} ) );
	}, [] );
	const onAdded = useCallback(
		( configuration ) => {
			onSaved( configuration.id, configuration );
			const reached = navigate( {
				view: 'configuration',
				configuration: configuration.id,
				tab: 'editor',
			} );
			setFlash( {
				location: reached,
				message: sprintf(
					/* translators: %s: name of the added notification */
					__(
						'“%s” was added. It is paused: set it up, turn it on and save it when it is ready.',
						'fair-events'
					),
					configuration.name || TYPE_LABELS[ configuration.type ]
				),
			} );
		},
		[ onSaved, navigate ]
	);
	// A copy is made of the saved settings, so drafts are left untouched.
	const onDuplicated = useCallback(
		( configuration ) => {
			onSaved( configuration.id, configuration );
			const reached = navigate( {
				view: 'configuration',
				configuration: configuration.id,
				tab: 'editor',
			} );
			setFlash( {
				location: reached,
				message: sprintf(
					/* translators: %s: name of the copy */
					__(
						'“%s” was added as a copy of the saved settings. It is paused and has no history: check it, turn it on and save it when it is ready.',
						'fair-events'
					),
					configuration.name || TYPE_LABELS[ configuration.type ]
				),
			} );
		},
		[ onSaved, navigate ]
	);

	// The list re-reads to show the server's view, keeping the report.
	const onDeleted = useCallback(
		( configuration ) => {
			const { id } = configuration;
			requests.current.deleted[ id ] = ++requests.current.issued;
			remove( id );
			setData( ( current ) => ( {
				...current,
				configurations: current.configurations.filter(
					( shown ) => shown.id !== id
				),
			} ) );
			setDeleted( {
				message: sprintf(
					/* translators: %s: name of the deleted notification */
					__(
						'“%s” was deleted. It will not send again; its history stays in All notification history.',
						'fair-events'
					),
					configuration.name || TYPE_LABELS[ configuration.type ]
				),
			} );
			reload();
		},
		[ remove, reload ]
	);

	// The report belongs to the list it was made in.
	useEffect( () => {
		if ( 'list' !== view ) {
			setDeleted( null );
		}
	}, [ view ] );

	// The add form stays below the list; the header and an empty list
	// lead to it.
	const goToAdd = useCallback( () => {
		const field = document.getElementById( ADD_KIND_ID );
		if ( field ) {
			field.scrollIntoView?.( { block: 'center' } );
			field.focus();
		}
	}, [] );

	const noFeed = data && 0 === data.sources.length && (
		<Notice status="warning" isDismissible={ false }>
			{ __(
				'There is no event feed yet. Telegram and bulk email list the events of an event feed, so they can only be turned on once one exists. Individual email can send all published local events without one.',
				'fair-events'
			) }{ ' ' }
			{ sourcesUrl ? (
				<a href={ sourcesUrl }>
					{ __( 'Create an event feed', 'fair-events' ) }
				</a>
			) : (
				__(
					'Event feeds are created with the Fair Events Experimental plugin.',
					'fair-events'
				)
			) }
		</Notice>
	);

	const whatsappView = 'whatsapp' === view || 'whatsapp-history' === view;
	let content = null;
	if ( whatsappView ) {
		// Fair Events Experimental reads its own data.
		content = (
			<WhatsAppView
				extension={ whatsapp }
				location={ location }
				navigate={ navigate }
				context={ whatsappLinks }
			/>
		);
	} else if ( data && 'configuration' === view ) {
		content = (
			<>
				{ noFeed }
				<ConfigurationView
					data={ data }
					dirty={ dirty }
					location={ location }
					navigate={ navigate }
					onSaved={ onSaved }
					flash={
						flash?.location === location ? flash.message : null
					}
				/>
			</>
		);
	} else if ( data && 'history' === view ) {
		content = (
			<>
				<p className="fair-events-notifications__breadcrumbs">
					<a { ...linkTo( navigate, { view: 'list' } ) }>
						{ __( '← All notifications', 'fair-events' ) }
					</a>
				</p>
				<h2>{ __( 'All notification history', 'fair-events' ) }</h2>
				<p>
					{ __(
						'Every scheduled send and test of every notification, newest first. Open an entry to see each recipient or chat.',
						'fair-events'
					) }
				</p>
				<HistoryView
					configurations={ data.configurations }
					location={ location }
					navigate={ navigate }
				/>
			</>
		);
	} else if ( data ) {
		content = (
			<>
				<p>
					{ __(
						'Send the week’s events automatically. Each notification has its own schedule, its own choice of events and its own history, and is saved on its own. You can have more than one of each kind.',
						'fair-events'
					) }
				</p>
				{ noFeed }
				<p className="fair-events-notifications__breadcrumbs">
					<a
						{ ...linkTo( navigate, {
							view: 'history',
							filters: {},
						} ) }
					>
						{ __( 'All notification history', 'fair-events' ) }
					</a>
					{ whatsappRows?.historyAvailable && (
						<>
							{ ' · ' }
							<a { ...whatsappLinks.links.history() }>
								{ __(
									'WhatsApp reminder history',
									'fair-events'
								) }
							</a>
						</>
					) }
				</p>
				<NotificationList
					configurations={ data.configurations }
					sources={ data.sources }
					dirty={ dirty }
					location={ location }
					navigate={ navigate }
					onDuplicated={ onDuplicated }
					onDeleted={ onDeleted }
					deleted={ deleted }
					onDismissDeleted={ () => setDeleted( null ) }
					onAdd={ goToAdd }
					whatsapp={ whatsappRows }
				/>
				<AddNotification types={ data.types } onAdded={ onAdded } />
				{ whatsapp && ! whatsappRows && (
					<whatsapp.List context={ whatsappLinks } />
				) }
				{ ! whatsapp && whatsappRemindersUrl && (
					<WhatsAppRemindersEntry url={ whatsappRemindersUrl } />
				) }
				<SaleAlertsSection />
				<p className="description">
					{ __(
						'Sends run in the site’s timezone and can be a few minutes late on low-traffic sites.',
						'fair-events'
					) }{ ' ' }
					<ExternalLink href="https://developer.wordpress.org/plugins/cron/">
						{ __( 'How WordPress schedules tasks', 'fair-events' ) }
					</ExternalLink>
				</p>
			</>
		);
	}

	return (
		<DraftsContext.Provider value={ store }>
			<div className="wrap fair-events-notifications">
				<ListHeader
					title={ __( 'Event notifications', 'fair-events' ) }
					actions={
						data &&
						'list' === view && (
							<Button variant="primary" onClick={ goToAdd }>
								{ __( 'Add a notification', 'fair-events' ) }
							</Button>
						)
					}
				/>

				{ loadError && (
					<TableMessage
						status="error"
						onRetry={ initialLoad }
						retryLabel={ __( 'Try again', 'fair-events' ) }
					>
						{ data
							? sprintf(
									/* translators: %s: error message */
									__(
										'The notifications could not be refreshed, so what is shown may be out of date. Your unsaved changes are kept. %s',
										'fair-events'
									),
									loadError
								)
							: loadError }
					</TableMessage>
				) }
				{ ! data && ! loadError && ! whatsappView && (
					<TableMessage status="loading">
						{ __( 'Loading notifications…', 'fair-events' ) }
					</TableMessage>
				) }

				{ content }
			</div>
		</DraftsContext.Provider>
	);
}
