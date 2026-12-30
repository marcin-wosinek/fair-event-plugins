import { __, _n, sprintf } from '@wordpress/i18n';
import { useState, useEffect, useCallback, useMemo } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import {
	Button,
	Card,
	CardBody,
	Spinner,
	Popover,
	Notice,
	Snackbar,
	__experimentalGrid as Grid,
	__experimentalVStack as VStack,
	__experimentalItemGroup as ItemGroup,
	__experimentalItem as Item,
	__experimentalText as Text,
} from '@wordpress/components';
import { DataViews, filterSortAndPaginate } from '@wordpress/dataviews';
import { Icon, caution, link, send } from '@wordpress/icons';
import ParticipantEditModal from '../components/ParticipantEditModal.js';
import DeleteParticipantsModal from '../components/DeleteParticipantsModal.js';
import EmailSendResultNotice from '../components/EmailSendResultNotice.js';
import { mailingRequestLabel } from '../components/mailingRequest.js';
import {
	participantLabel,
	personFromProfile,
} from '../components/participantIdentity.js';
import AudienceMigrationMenu from './AudienceMigrationMenu.js';
import ParticipantCleanup from './ParticipantCleanup.js';
import { parseListLocation, replaceListLocation } from './listLocation.js';

const EMAIL_PROFILE_LABELS = {
	minimal: __( 'Minimal', 'fair-audience' ),
	marketing: __( 'Marketing', 'fair-audience' ),
	declined: __( 'No', 'fair-audience' ),
};

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	sort: {
		field: 'surname',
		direction: 'asc',
	},
	search: '',
	filters: [],
	fields: [
		'name',
		'email',
		'mailing',
		'groups',
		'wp_user',
		'events_signed_up',
		'events_collaborated',
	],
};

const DEFAULT_LAYOUTS = {
	table: {},
	grid: {},
};

export default function AllParticipants() {
	const [ participants, setParticipants ] = useState( [] );
	const [ totalItems, setTotalItems ] = useState( 0 );
	const [ totalPages, setTotalPages ] = useState( 0 );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ stats, setStats ] = useState( null );
	// Search and filters come from the list URL, so Back from a participant,
	// a reload or a direct link shows the same list; the rest of the view
	// starts from the defaults.
	const [ view, setView ] = useState( () => ( {
		...DEFAULT_VIEW,
		...parseListLocation( window.location.search ),
	} ) );
	const [ selection, setSelection ] = useState( [] );
	const [ isModalOpen, setIsModalOpen ] = useState( false );
	const [ editingParticipant, setEditingParticipant ] = useState( null );

	// Feedback state.
	const [ deleteItems, setDeleteItems ] = useState( null );
	const [ resendResult, setResendResult ] = useState( null );
	const [ snackbar, setSnackbar ] = useState( null );
	const [ cleanupKey, setCleanupKey ] = useState( 0 );
	const [ errorMessage, setErrorMessage ] = useState( null );

	// Events popover state.
	const [ eventsPopover, setEventsPopover ] = useState( null );
	const [ popoverEvents, setPopoverEvents ] = useState( [] );
	const [ popoverLoading, setPopoverLoading ] = useState( false );

	const showEventsPopover = useCallback(
		( participantId, label, anchorRef ) => {
			setEventsPopover( { participantId, label, anchorRef } );
			setPopoverLoading( true );
			setPopoverEvents( [] );

			apiFetch( {
				path: `/fair-audience/v1/participants/${ participantId }/events?label=${ label }`,
			} )
				.then( ( data ) => {
					setPopoverEvents( data );
					setPopoverLoading( false );
				} )
				.catch( () => {
					setPopoverLoading( false );
				} );
		},
		[]
	);

	// Define fields configuration for DataViews.
	const fields = useMemo(
		() => [
			{
				id: 'name',
				label: __( 'Name', 'fair-audience' ),
				render: ( { item } ) => (
					<a
						href={ `admin.php?page=fair-audience-participant-detail&participant_id=${ item.id }` }
					>
						{ participantLabel( personFromProfile( item ) ) }
					</a>
				),
				enableSorting: true,
				enableHiding: false,
				getValue: ( { item } ) =>
					`${ item.surname }, ${ item.name }`.toLowerCase(),
			},
			{
				id: 'email',
				label: __( 'Email', 'fair-audience' ),
				render: ( { item } ) => item.email || '—',
				enableSorting: true,
			},
			{
				id: 'mailing',
				label: __( 'Mailing', 'fair-audience' ),
				render: ( { item } ) => {
					const permission =
						EMAIL_PROFILE_LABELS[ item.email_profile ] ||
						item.email_profile ||
						'—';
					return item.mailing_request
						? sprintf(
								/* translators: %s: current mailing permission, such as "Minimal" or "No" */
								__(
									'%s — mailing request pending',
									'fair-audience'
								),
								permission
							)
						: permission;
				},
				enableSorting: false,
			},
			{
				id: 'mailing_request',
				label: __( 'Mailing request', 'fair-audience' ),
				render: ( { item } ) =>
					mailingRequestLabel( item.mailing_request ),
				getValue: ( { item } ) =>
					item.mailing_request ? 'pending' : '',
				elements: [
					{
						value: 'pending',
						label: __( 'Pending', 'fair-audience' ),
					},
				],
				filterBy: {
					operators: [ 'is' ],
				},
				enableSorting: false,
			},
			{
				id: 'phone',
				label: __( 'Phone', 'fair-audience' ),
				render: ( { item } ) => item.phone || '—',
				enableSorting: false,
			},
			{
				id: 'instagram',
				label: __( 'Instagram', 'fair-audience' ),
				render: ( { item } ) =>
					item.instagram ? (
						<a
							href={ `https://instagram.com/${ item.instagram }` }
							target="_blank"
							rel="noopener noreferrer"
						>
							@{ item.instagram }
						</a>
					) : (
						'—'
					),
				enableSorting: false,
			},
			{
				id: 'email_profile',
				label: __( 'Email Profile', 'fair-audience' ),
				render: ( { item } ) =>
					EMAIL_PROFILE_LABELS[ item.email_profile ] ||
					item.email_profile,
				elements: [
					{
						value: 'minimal',
						label: __( 'Minimal', 'fair-audience' ),
					},
					{
						value: 'marketing',
						label: __( 'Marketing', 'fair-audience' ),
					},
					{
						value: 'declined',
						label: __( 'No', 'fair-audience' ),
					},
				],
				filterBy: {
					operators: [ 'is' ],
				},
				enableSorting: true,
			},
			{
				id: 'status',
				label: __( 'Status', 'fair-audience' ),
				render: ( { item } ) => {
					const labels = {
						pending: __( 'Pending', 'fair-audience' ),
						confirmed: __( 'Confirmed', 'fair-audience' ),
					};
					return labels[ item.status ] || item.status;
				},
				elements: [
					{
						value: 'pending',
						label: __( 'Pending', 'fair-audience' ),
					},
					{
						value: 'confirmed',
						label: __( 'Confirmed', 'fair-audience' ),
					},
				],
				filterBy: {
					operators: [ 'is' ],
				},
				enableSorting: true,
			},
			{
				id: 'groups',
				label: __( 'Groups', 'fair-audience' ),
				render: ( { item } ) => {
					if ( ! item.groups || item.groups.length === 0 ) {
						return '—';
					}
					return item.groups.map( ( g ) => g.name ).join( ', ' );
				},
				enableSorting: true,
				getValue: ( { item } ) =>
					item.groups ? item.groups.length : 0,
			},
			{
				id: 'wp_user',
				label: __( 'WordPress User', 'fair-audience' ),
				render: ( { item } ) => {
					if ( ! item.wp_user ) {
						return '—';
					}
					const hasEmailMismatch =
						item.email &&
						item.wp_user.email &&
						item.email.toLowerCase() !==
							item.wp_user.email.toLowerCase();
					return (
						<span className="fair-audience-wp-user">
							{ item.wp_user.display_name }
							{ hasEmailMismatch && (
								<span
									className="fair-audience-wp-user__mismatch"
									title={ __(
										'Email addresses do not match',
										'fair-audience'
									) }
								>
									<Icon icon={ caution } size={ 16 } />
								</span>
							) }
						</span>
					);
				},
				enableSorting: false,
			},
			{
				id: 'events_signed_up',
				label: __( 'Events Signed Up', 'fair-audience' ),
				render: ( { item } ) => (
					<div className="fair-audience-count-cell">
						{ item.events_signed_up > 0 ? (
							<Button
								variant="link"
								onClick={ ( e ) =>
									showEventsPopover(
										item.id,
										'signed_up',
										e.currentTarget
									)
								}
							>
								{ item.events_signed_up }
							</Button>
						) : (
							'0'
						) }
					</div>
				),
				enableSorting: true,
				getValue: ( { item } ) => item.events_signed_up || 0,
			},
			{
				id: 'events_collaborated',
				label: __( 'Events Collaborated', 'fair-audience' ),
				render: ( { item } ) => (
					<div className="fair-audience-count-cell">
						{ item.events_collaborated > 0 ? (
							<Button
								variant="link"
								onClick={ ( e ) =>
									showEventsPopover(
										item.id,
										'collaborator',
										e.currentTarget
									)
								}
							>
								{ item.events_collaborated }
							</Button>
						) : (
							'0'
						) }
					</div>
				),
				enableSorting: true,
				getValue: ( { item } ) => item.events_collaborated || 0,
			},
		],
		[ showEventsPopover ]
	);

	// Convert view state to API query params.
	const queryArgs = useMemo( () => {
		const params = new URLSearchParams();

		if ( view.search ) {
			params.append( 'search', view.search );
		}

		if ( view.sort?.field ) {
			// Map 'name' field to 'surname' for backend sorting.
			const orderby =
				view.sort.field === 'name' ? 'surname' : view.sort.field;
			params.append( 'orderby', orderby );
			params.append( 'order', view.sort.direction || 'asc' );
		}

		// Process filters.
		view.filters?.forEach( ( filter ) => {
			if ( filter.operator === 'is' && filter.value ) {
				params.append( filter.field, filter.value );
			}
		} );

		// Pagination.
		if ( view.perPage ) {
			params.append( 'per_page', view.perPage );
		}
		if ( view.page ) {
			params.append( 'page', view.page );
		}

		return params.toString();
	}, [ view ] );

	const loadParticipants = useCallback( () => {
		setIsLoading( true );

		const path = `/fair-audience/v1/participants${
			queryArgs ? '?' + queryArgs : ''
		}`;

		apiFetch( { path, parse: false } )
			.then( ( response ) => {
				const total = Number.parseInt(
					response.headers.get( 'X-WP-Total' ) || '0',
					10
				);
				const pages = Number.parseInt(
					response.headers.get( 'X-WP-TotalPages' ) || '1',
					10
				);
				setTotalItems( total );
				setTotalPages( pages );
				return response.json();
			} )
			.then( ( data ) => {
				setParticipants( data );
				setIsLoading( false );
			} )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading participants:', err );
				setIsLoading( false );
			} );
	}, [ queryArgs ] );

	const loadStats = useCallback( () => {
		apiFetch( { path: '/fair-audience/v1/participants/stats' } )
			.then( setStats )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading participant stats:', err );
			} );
	}, [] );

	const refresh = useCallback( () => {
		loadParticipants();
		loadStats();
	}, [ loadParticipants, loadStats ] );

	useEffect( () => {
		refresh();
	}, [ refresh ] );

	// Keep the list URL in step with the search and filters, from the
	// filter menu and the tiles alike, without adding history entries.
	const { search: viewSearch, filters: viewFilters } = view;
	useEffect( () => {
		replaceListLocation( { search: viewSearch, filters: viewFilters } );
	}, [ viewSearch, viewFilters ] );

	const openAddModal = () => {
		setEditingParticipant( null );
		setIsModalOpen( true );
	};

	const openEditModal = ( participant ) => {
		setEditingParticipant( participant );
		setIsModalOpen( true );
	};

	const handleDelete = ( items ) => {
		setDeleteItems( items );
	};

	// Whoever was deleted is gone from the list and the totals; whoever
	// could not be deleted stays selected, and in the popup with the reason.
	const handleDeleted = ( deleted, remaining ) => {
		refresh();
		setCleanupKey( ( key ) => key + 1 );
		setSelection( remaining.map( ( participant ) => participant.id ) );

		if ( remaining.length > 0 ) {
			return;
		}

		setDeleteItems( null );
		setSnackbar(
			sprintf(
				/* translators: %d: number of participant profiles */
				_n(
					'%d participant profile deleted.',
					'%d participant profiles deleted.',
					deleted.length,
					'fair-audience'
				),
				deleted.length
			)
		);
	};

	const handleSaved = ( result, outcome ) => {
		refresh();
		if ( outcome?.complete ) {
			setSnackbar(
				outcome.created
					? __( 'Participant added.', 'fair-audience' )
					: __( 'Participant updated.', 'fair-audience' )
			);
		}
	};

	// Define actions for DataViews.
	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit', 'fair-audience' ),
				icon: 'edit',
				callback: ( [ item ] ) => openEditModal( item ),
				supportsBulk: false,
			},
			{
				id: 'copy-subscription-link',
				label: __( 'Copy subscription link', 'fair-audience' ),
				icon: link,
				callback: async ( [ item ] ) => {
					try {
						const response = await apiFetch( {
							path: `/fair-audience/v1/participants/${ item.id }/subscription-url`,
						} );
						await navigator.clipboard.writeText( response.url );
						setSnackbar( __( 'Link copied.', 'fair-audience' ) );
					} catch ( err ) {
						setErrorMessage(
							__( 'Error: ', 'fair-audience' ) + err.message
						);
					}
				},
				supportsBulk: false,
			},
			{
				id: 'resend-mailing-confirmation',
				label: __(
					'Resend mailing confirmation email',
					'fair-audience'
				),
				icon: send,
				isEligible: ( item ) => !! item.mailing_request,
				callback: async ( items ) => {
					const results = await Promise.all(
						items.map( ( item ) =>
							apiFetch( {
								path: `/fair-audience/v1/participants/${ item.id }/resend-mailing-confirmation`,
								method: 'POST',
							} )
								.then( () => ( { ok: true, item } ) )
								.catch( ( err ) => ( {
									ok: false,
									item,
									err,
								} ) )
						)
					);

					const failures = results.filter( ( r ) => ! r.ok );
					setResendResult( {
						sent_count: results.length - failures.length,
						failed: failures.map( ( r ) => ( {
							name: participantLabel(
								personFromProfile( r.item )
							),
							reason: r.err?.message,
						} ) ),
					} );
				},
				supportsBulk: true,
			},
			{
				id: 'delete',
				label: __( 'Delete', 'fair-audience' ),
				icon: 'trash',
				callback: handleDelete,
				supportsBulk: true,
			},
		],
		[ loadParticipants ]
	);

	const paginationInfo = useMemo(
		() => ( {
			totalItems,
			totalPages,
		} ),
		[ totalItems, totalPages ]
	);

	const statTiles = useMemo(
		() => [
			{
				id: 'total',
				label: __( 'Audience total', 'fair-audience' ),
				value: stats?.total,
				filters: [],
			},
			{
				id: 'mailing',
				label: __( 'In the mailing', 'fair-audience' ),
				value: stats?.mailing,
				filters: [
					{
						field: 'email_profile',
						operator: 'is',
						value: 'marketing',
					},
					{ field: 'status', operator: 'is', value: 'confirmed' },
				],
			},
			{
				id: 'pending',
				label: __( 'Pending confirmation', 'fair-audience' ),
				value: stats?.pending,
				filters: [
					{
						field: 'mailing_request',
						operator: 'is',
						value: 'pending',
					},
				],
			},
			{
				id: 'declined',
				label: __( 'Declined', 'fair-audience' ),
				value: stats?.declined,
				filters: [
					{
						field: 'email_profile',
						operator: 'is',
						value: 'declined',
					},
				],
			},
		],
		[ stats ]
	);

	const filterByTile = useCallback( ( filters ) => {
		setView( ( v ) => ( { ...v, filters, page: 1 } ) );
	}, [] );

	// The tile whose filters exactly match the current view filters, so the
	// active scope is visible in the tile row ("Audience total" when
	// unfiltered).
	const activeTileId = useMemo( () => {
		const current = view.filters || [];
		const active = statTiles.find(
			( tile ) =>
				tile.filters.length === current.length &&
				tile.filters.every( ( tileFilter ) =>
					current.some(
						( viewFilter ) =>
							viewFilter.field === tileFilter.field &&
							viewFilter.operator === tileFilter.operator &&
							viewFilter.value === tileFilter.value
					)
				)
		);
		return active ? active.id : null;
	}, [ statTiles, view.filters ] );

	const resendResultTitle = useMemo( () => {
		if ( ! resendResult ) {
			return '';
		}

		return sprintf(
			/* translators: %d: number of confirmation emails sent */
			_n(
				'Sent %d confirmation email',
				'Sent %d confirmation emails',
				resendResult.sent_count,
				'fair-audience'
			),
			resendResult.sent_count
		);
	}, [ resendResult ] );

	return (
		<div className="wrap">
			<h1 className="wp-heading-inline">
				{ __( 'All Participants', 'fair-audience' ) }
			</h1>
			<button
				type="button"
				className="page-title-action"
				onClick={ openAddModal }
			>
				{ __( 'Add Participant', 'fair-audience' ) }
			</button>
			<AudienceMigrationMenu
				onMessage={ setSnackbar }
				onImported={ refresh }
			/>
			<ParticipantCleanup
				refreshKey={ cleanupKey }
				onAnonymized={ refresh }
			/>
			<hr className="wp-header-end" />

			<VStack
				spacing={ 4 }
				className="fair-audience-all-participants__content"
			>
				<Grid
					templateColumns="repeat(auto-fit, minmax(180px, 1fr))"
					gap={ 3 }
				>
					{ statTiles.map( ( tile ) => {
						const isActive = activeTileId === tile.id;
						return (
							<Card
								key={ tile.id }
								size="small"
								className={
									isActive
										? 'fair-audience-stat-tile is-active'
										: 'fair-audience-stat-tile'
								}
							>
								<CardBody
									as="button"
									type="button"
									className="fair-audience-stat-tile__button"
									aria-pressed={ isActive }
									onClick={ () =>
										filterByTile( tile.filters )
									}
								>
									<Text
										size={ 24 }
										weight={ 600 }
										as="div"
										className="fair-audience-stat-tile__value"
									>
										{ stats ? tile.value : '—' }
									</Text>
									<Text as="div" variant="muted">
										{ tile.label }
									</Text>
								</CardBody>
							</Card>
						);
					} ) }
				</Grid>

				{ errorMessage && (
					<Notice
						status="error"
						isDismissible={ true }
						onRemove={ () => setErrorMessage( null ) }
					>
						{ errorMessage }
					</Notice>
				) }

				<EmailSendResultNotice
					result={ resendResult }
					title={ resendResultTitle }
					onDismiss={ () => setResendResult( null ) }
				/>

				<Card>
					<CardBody className="fair-audience-all-participants__table">
						<DataViews
							data={ participants }
							fields={ fields }
							view={ view }
							onChangeView={ setView }
							actions={ actions }
							paginationInfo={ paginationInfo }
							defaultLayouts={ DEFAULT_LAYOUTS }
							isLoading={ isLoading }
							getItemId={ ( item ) => item.id }
							selection={ selection }
							onChangeSelection={ setSelection }
						/>
					</CardBody>
				</Card>
			</VStack>

			{ eventsPopover && (
				<Popover
					anchor={ eventsPopover.anchorRef }
					onClose={ () => setEventsPopover( null ) }
					placement="bottom-start"
				>
					<div className="fair-audience-events-popover">
						{ popoverLoading ? (
							<Spinner />
						) : popoverEvents.length === 0 ? (
							<Text as="p">
								{ __( 'No events found.', 'fair-audience' ) }
							</Text>
						) : (
							<ItemGroup size="small">
								{ popoverEvents.map( ( event ) => (
									<Item
										key={ event.event_id }
										as="a"
										href={ `${ window.fairAudienceAllParticipantsData?.participantsUrl }${ event.event_date_id }` }
									>
										{ decodeEntityText( event.title ) }
									</Item>
								) ) }
							</ItemGroup>
						) }
					</div>
				</Popover>
			) }

			<ParticipantEditModal
				isOpen={ isModalOpen }
				participant={ editingParticipant }
				onClose={ () => setIsModalOpen( false ) }
				onSaved={ handleSaved }
			/>

			{ deleteItems && (
				<DeleteParticipantsModal
					participants={ deleteItems }
					onClose={ () => setDeleteItems( null ) }
					onDeleted={ handleDeleted }
				/>
			) }

			{ snackbar && (
				<div className="fair-audience-all-participants__snackbar">
					<Snackbar onRemove={ () => setSnackbar( null ) }>
						{ snackbar }
					</Snackbar>
				</div>
			) }
		</div>
	);
}
