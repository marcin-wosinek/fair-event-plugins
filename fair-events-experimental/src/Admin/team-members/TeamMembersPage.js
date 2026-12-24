/**
 * WordPress dependencies
 */
import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Notice,
	SearchControl,
	Spinner,
	__experimentalConfirmDialog as ConfirmDialog,
	__experimentalVStack as VStack,
} from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	AdminTable,
	AdminTableCell,
	AdminTableHeaderCell,
	ItemIdentity,
	ListHeader,
	ListToolbar,
	ListToolbarField,
	ResultCount,
	RowActions,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import useEditorView from '../components/useEditorView.js';
import PreferencesLink from './PreferencesLink.js';
import TeamMemberForm from './TeamMemberForm.js';
import TelegramSetup from './TelegramSetup.js';
import {
	createTeamMember,
	deleteTeamMember,
	loadTeamMember,
	loadTeamMembers,
	updateTeamMember,
} from './team-members-api.js';
import {
	directoryUrl,
	fieldErrors,
	manageEventUrl,
	memberEditUrl,
	memberName,
	navigateTo,
	requestedMember,
	toFormState,
	toSavePayload,
} from './utils.js';

/**
 * Manage Event page URL, from the page's bootstrap data.
 *
 * @return {string} URL.
 */
function manageEventBaseUrl() {
	return (
		window.fairEventsTeamMembersData?.manageEventUrl ||
		'admin.php?page=fair-events-manage-event'
	);
}

/**
 * Title of a linked event, with a fallback for untitled ones.
 *
 * @param {Object} event Linked event `{ title }`.
 * @return {string} Title.
 */
function eventTitle( event ) {
	const title = decodeEntityText( event.title ).trim();
	return title || __( '(untitled event)', 'fair-events-experimental' );
}

/**
 * List of linked events, each linking to its Manage Event page.
 *
 * @param {Object}   props        Component props.
 * @param {Object[]} props.events Linked events.
 * @return {JSX.Element} The list.
 */
function LinkedEvents( { events } ) {
	return (
		<ul className="fair-events-team-members__events">
			{ events.map( ( event ) => (
				<li key={ event.event_date_id }>
					<a
						href={ manageEventUrl(
							manageEventBaseUrl(),
							event.event_date_id
						) }
					>
						{ eventTitle( event ) }
					</a>
					{ event.start_date && (
						<span className="fair-events-team-members__event-meta">
							{ ' — ' }
							{ event.is_series
								? sprintf(
										/* translators: %s: start date of the series' first date (YYYY-MM-DD) */
										__(
											'series from %s',
											'fair-events-experimental'
										),
										event.start_date
									)
								: event.start_date }
						</span>
					) }
					{ event.programme_items?.length > 0 && (
						<span className="fair-events-team-members__event-meta">
							{ ' — ' }
							{ sprintf(
								/* translators: %s: comma-separated titles of schedule items */
								_n(
									'programme item: %s',
									'programme items: %s',
									event.programme_items.length,
									'fair-events-experimental'
								),
								event.programme_items
									.map(
										( item ) =>
											decodeEntityText(
												item.title
											).trim() ||
											__(
												'(untitled item)',
												'fair-events-experimental'
											)
									)
									.join( ', ' )
							) }
						</span>
					) }
				</li>
			) ) }
		</ul>
	);
}

/**
 * Message for a failed save, preferring the server's per-field detail.
 *
 * @param {Object} error apiFetch rejection.
 * @return {string} Message.
 */
function saveErrorMessage( error ) {
	if ( Object.keys( fieldErrors( error ) ).length ) {
		return __(
			'The team member was not saved. Correct the highlighted fields and try again.',
			'fair-events-experimental'
		);
	}
	return error?.message
		? sprintf(
				/* translators: %s: error message returned by the server */
				__(
					'The team member was not saved: %s',
					'fair-events-experimental'
				),
				error.message
			)
		: __(
				'The team member was not saved. Try again.',
				'fair-events-experimental'
			);
}

/**
 * Editor state of a saved profile, without unsaved edits.
 *
 * @param {Object} profile Profile with `events`.
 * @return {Object} `{ id, saved, draft, events }`.
 */
function editorState( profile ) {
	const state = toFormState( profile );
	return {
		id: profile.id,
		saved: state,
		draft: state,
		events: profile.events || [],
	};
}

/**
 * Team Members Page Component
 *
 * The Fair Events → Team members page, registered while the `team-members`
 * bundle is on: lists the sitewide directory and, with `member_id` in the
 * URL, edits that profile. Members open by standard browser navigation; only
 * adding, and returning to the list after a deletion, change the view in
 * place. A profile still on an event's team cannot be deleted; the
 * confirmation names those events so they can be unlinked first.
 *
 * @return {JSX.Element} The page.
 */
export default function TeamMembersPage() {
	const [ members, setMembers ] = useState( null );
	const [ loadError, setLoadError ] = useState( null );
	const [ search, setSearch ] = useState( '' );
	// The member in the URL: null shows the directory, a null id is invalid.
	const [ requested, setRequested ] = useState( () =>
		requestedMember( window.location.search )
	);
	const [ profileError, setProfileError ] = useState( null );
	// { id, saved, draft, events }: id is null while adding a new member.
	const [ editor, setEditor ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ errors, setErrors ] = useState( {} );
	const [ notice, setNotice ] = useState( null );
	const [ isConfirmingLeave, setIsConfirmingLeave ] = useState( false );
	const [ isLeaving, setIsLeaving ] = useState( false );
	// { member, events: Object[]|null, eventsError }: the delete target.
	const [ pendingDelete, setPendingDelete ] = useState( null );
	const [ isDeleting, setIsDeleting ] = useState( false );
	const [ deleteError, setDeleteError ] = useState( null );
	const savingRef = useRef( false );
	const deletingRef = useRef( false );

	const load = useCallback( () => {
		setLoadError( null );
		return loadTeamMembers()
			.then( setMembers )
			.catch( ( error ) => {
				setLoadError(
					error?.message ||
						__(
							'The team members could not be loaded.',
							'fair-events-experimental'
						)
				);
			} );
	}, [] );

	useEffect( () => {
		if ( ! requested ) {
			load();
		}
	}, [ requested, load ] );

	// Open the member in the URL.
	useEffect( () => {
		if ( ! requested?.id ) {
			return undefined;
		}
		let isCurrent = true;
		loadTeamMember( requested.id )
			.then( ( profile ) => {
				if ( isCurrent ) {
					setEditor( editorState( profile ) );
				}
			} )
			.catch( ( error ) => {
				if ( isCurrent ) {
					setProfileError(
						error?.message ||
							__(
								'The team member could not be loaded.',
								'fair-events-experimental'
							)
					);
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ requested ] );

	const { isDirty, focusTarget, listHeadingRef, editorHeadingRef } =
		useEditorView( editor );

	// Runs once the discarded draft is gone and, with it, the browser's own
	// unsaved-changes prompt, so a confirmed discard isn't asked about twice.
	useEffect( () => {
		if ( isLeaving ) {
			navigateTo( directoryUrl() );
		}
	}, [ isLeaving ] );

	const addMember = () => {
		const state = toFormState( null );
		focusTarget.current = 'editor';
		setSaveError( null );
		setErrors( {} );
		setNotice( null );
		setEditor( { id: null, saved: state, draft: state, events: [] } );
	};

	const closeNewMember = () => {
		focusTarget.current = 'list';
		setSaveError( null );
		setErrors( {} );
		setEditor( null );
	};

	const handleBackClick = ( event ) => {
		if ( event.metaKey || event.ctrlKey || event.shiftKey ) {
			// Opens the directory elsewhere; this editor stays.
			return;
		}
		if ( isDirty ) {
			event.preventDefault();
			setIsConfirmingLeave( true );
		} else if ( ! editor.id ) {
			// Adding happens on the directory's own URL.
			event.preventDefault();
			closeNewMember();
		}
	};

	const discardAndLeave = () => {
		setIsConfirmingLeave( false );
		if ( ! editor.id ) {
			closeNewMember();
			return;
		}
		setEditor( ( current ) => ( { ...current, draft: current.saved } ) );
		setIsLeaving( true );
	};

	const handleSave = () => {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;
		setIsSaving( true );
		setSaveError( null );
		setErrors( {} );
		setNotice( null );

		const payload = toSavePayload( editor.draft );
		const isNew = ! editor.id;
		const request = isNew
			? createTeamMember( payload )
			: updateTeamMember( editor.id, payload );

		request
			.then( ( profile ) => {
				setEditor( editorState( profile ) );
				if ( isNew ) {
					window.history.replaceState(
						null,
						'',
						memberEditUrl( profile.id )
					);
				}
				// Not loaded when the editor was opened by its URL.
				setMembers( ( list ) => {
					if ( ! list ) {
						return list;
					}
					return list.some( ( item ) => item.id === profile.id )
						? list.map( ( item ) =>
								item.id === profile.id ? profile : item
							)
						: [ ...list, profile ];
				} );
				setNotice( {
					status: 'success',
					message: isNew
						? __( 'Team member added.', 'fair-events-experimental' )
						: __(
								'Team member saved. Every event they are on shows the new details.',
								'fair-events-experimental'
							),
				} );
			} )
			.catch( ( error ) => {
				// Keep everything as entered so the user can fix and retry.
				setErrors( fieldErrors( error ) );
				setSaveError( saveErrorMessage( error ) );
			} )
			.finally( () => {
				savingRef.current = false;
				setIsSaving( false );
			} );
	};

	const openDelete = ( member ) => {
		setDeleteError( null );
		setNotice( null );
		setPendingDelete( {
			member,
			events: member.event_count ? null : [],
		} );
		if ( member.event_count ) {
			loadTeamMember( member.id )
				.then( ( profile ) =>
					setPendingDelete( ( current ) =>
						current && current.member.id === member.id
							? { ...current, events: profile.events || [] }
							: current
					)
				)
				.catch( ( error ) =>
					setDeleteError(
						error?.message ||
							__(
								'The events of this team member could not be loaded.',
								'fair-events-experimental'
							)
					)
				);
		}
	};

	const closeDelete = () => {
		if ( deletingRef.current ) {
			return;
		}
		setDeleteError( null );
		setPendingDelete( null );
	};

	const confirmDelete = async () => {
		if ( deletingRef.current || ! pendingDelete ) {
			return;
		}
		deletingRef.current = true;
		setIsDeleting( true );
		setDeleteError( null );
		const { member } = pendingDelete;
		try {
			await deleteTeamMember( member.id );
			setMembers( ( list ) =>
				list ? list.filter( ( item ) => item.id !== member.id ) : list
			);
			setPendingDelete( null );
			if ( editor ) {
				window.history.replaceState( null, '', directoryUrl() );
				focusTarget.current = 'list';
				setEditor( null );
				setRequested( null );
			}
			setNotice( {
				status: 'success',
				message: sprintf(
					/* translators: %s: team member name */
					__(
						'%s was deleted from the directory.',
						'fair-events-experimental'
					),
					memberName( member )
				),
			} );
			listHeadingRef.current?.focus();
		} catch ( error ) {
			if ( 'rest_team_member_linked' === error?.code ) {
				// Linked meanwhile: show the events to unlink first.
				setPendingDelete( ( current ) =>
					current
						? { ...current, events: error.data?.events || [] }
						: current
				);
			} else {
				setDeleteError(
					error?.message ||
						__(
							'The team member could not be deleted. Try again.',
							'fair-events-experimental'
						)
				);
			}
		} finally {
			deletingRef.current = false;
			setIsDeleting( false );
		}
	};

	const query = search.trim().toLowerCase();
	const visible = ( members || [] ).filter( ( member ) =>
		query
			? [ member.name, member.surname, member.email, member.instagram ]
					.join( ' ' )
					.toLowerCase()
					.includes( query )
			: true
	);

	const renderList = () => {
		if ( ! members ) {
			return loadError ? (
				<TableMessage
					status="error"
					onRetry={ load }
					retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
				>
					{ loadError }
				</TableMessage>
			) : (
				<TableMessage status="loading">
					{ __(
						'Loading team members…',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}

		if ( ! members.length ) {
			return (
				<TableMessage status="empty">
					{ __(
						'No team members yet. Add the people who help run your events, then add them to each event’s team in Manage Event.',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}

		if ( ! visible.length ) {
			return (
				<TableMessage
					status="no-results"
					onClear={ () => setSearch( '' ) }
					clearLabel={ __(
						'Clear search',
						'fair-events-experimental'
					) }
				>
					{ sprintf(
						/* translators: %s: search text */
						__(
							'No team members match “%s”.',
							'fair-events-experimental'
						),
						search.trim()
					) }
				</TableMessage>
			);
		}

		return (
			<AdminTable
				caption={ __( 'Team members', 'fair-events-experimental' ) }
			>
				<thead>
					<tr>
						<AdminTableHeaderCell variant="identity">
							{ __( 'Name', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Phone', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Events', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell variant="actions">
							{ __( 'Actions', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
					</tr>
				</thead>
				<tbody>
					{ visible.map( ( member ) => {
						const name = memberName( member );
						return (
							<tr key={ member.id }>
								<AdminTableCell variant="identity">
									<ItemIdentity
										title={ name }
										href={ memberEditUrl( member.id ) }
										meta={
											[ member.email, member.instagram ]
												.filter( Boolean )
												.join( ' · ' ) || undefined
										}
									/>
								</AdminTableCell>
								<AdminTableCell
									label={ __(
										'Phone',
										'fair-events-experimental'
									) }
								>
									{ member.phone || '—' }
								</AdminTableCell>
								<AdminTableCell
									label={ __(
										'Events',
										'fair-events-experimental'
									) }
								>
									{ member.event_count
										? sprintf(
												/* translators: %d: number of events */
												_n(
													'%d event',
													'%d events',
													member.event_count,
													'fair-events-experimental'
												),
												member.event_count
											)
										: __(
												'None',
												'fair-events-experimental'
											) }
								</AdminTableCell>
								<AdminTableCell variant="actions">
									<RowActions
										primary={ {
											label: __(
												'Edit',
												'fair-events-experimental'
											),
											accessibleLabel: sprintf(
												/* translators: %s: team member name */
												__(
													'Edit “%s”',
													'fair-events-experimental'
												),
												name
											),
											href: memberEditUrl( member.id ),
										} }
										secondary={ [
											{
												label: __(
													'Delete',
													'fair-events-experimental'
												),
												isDestructive: true,
												onClick: () =>
													openDelete( member ),
											},
										] }
										moreLabel={ sprintf(
											/* translators: %s: team member name */
											__(
												'More actions for “%s”',
												'fair-events-experimental'
											),
											name
										) }
									/>
								</AdminTableCell>
							</tr>
						);
					} ) }
				</tbody>
			</AdminTable>
		);
	};

	const deleteModal = pendingDelete && (
		<ConfirmActionModal
			title={ sprintf(
				/* translators: %s: team member name */
				__( 'Delete team member — %s', 'fair-events-experimental' ),
				memberName( pendingDelete.member )
			) }
			confirmLabel={ __(
				'Delete team member',
				'fair-events-experimental'
			) }
			busyLabel={ __( 'Deleting…', 'fair-events-experimental' ) }
			isDestructive
			isBusy={ isDeleting }
			confirmDisabled={
				null === pendingDelete.events || pendingDelete.events.length > 0
			}
			error={ deleteError }
			onConfirm={ confirmDelete }
			onCancel={ closeDelete }
		>
			{ null === pendingDelete.events && ! deleteError && (
				<p>
					<Spinner />{ ' ' }
					{ __(
						'Checking the events of this team member…',
						'fair-events-experimental'
					) }
				</p>
			) }
			{ pendingDelete.events && pendingDelete.events.length > 0 && (
				<>
					<p>
						{ sprintf(
							/* translators: 1: team member name, 2: number of events */
							_n(
								'%1$s is assigned to %2$d event, on its team or its programme items. Remove them there in Manage Event before deleting the profile:',
								'%1$s is assigned to %2$d events, on their teams or programme items. Remove them from each in Manage Event before deleting the profile:',
								pendingDelete.events.length,
								'fair-events-experimental'
							),
							memberName( pendingDelete.member ),
							pendingDelete.events.length
						) }
					</p>
					<LinkedEvents events={ pendingDelete.events } />
				</>
			) }
			{ pendingDelete.events && 0 === pendingDelete.events.length && (
				<p>
					{ sprintf(
						/* translators: %s: team member name */
						__(
							'Delete the profile of %s, with all their contact details? It is not on any event’s team. This cannot be undone.',
							'fair-events-experimental'
						),
						memberName( pendingDelete.member )
					) }
				</p>
			) }
		</ConfirmActionModal>
	);

	const noticeElement = notice && (
		<Notice status={ notice.status } onRemove={ () => setNotice( null ) }>
			{ notice.message }
		</Notice>
	);

	const backLabel = __( '← All team members', 'fair-events-experimental' );

	if ( requested && ! editor ) {
		const openError = requested.id
			? profileError
			: __(
					'This link does not lead to a team member.',
					'fair-events-experimental'
				);
		return (
			<div className="wrap fair-events-team-members-page">
				<VStack spacing={ 3 }>
					<div>
						<Button variant="link" href={ directoryUrl() }>
							{ backLabel }
						</Button>
					</div>
					<h1 style={ { margin: 0 } }>
						{ __( 'Edit team member', 'fair-events-experimental' ) }
					</h1>
					<hr className="wp-header-end" />
					{ openError ? (
						<Notice status="error" isDismissible={ false }>
							{ openError }
						</Notice>
					) : (
						<TableMessage status="loading">
							{ __(
								'Loading team member…',
								'fair-events-experimental'
							) }
						</TableMessage>
					) }
				</VStack>
			</div>
		);
	}

	if ( ! editor ) {
		return (
			<div className="wrap fair-events-team-members-page">
				<ListHeader
					ref={ listHeadingRef }
					title={ __( 'Team members', 'fair-events-experimental' ) }
					actions={
						<Button
							variant="primary"
							onClick={ addMember }
							disabled={ ! members }
						>
							{ __(
								'Add team member',
								'fair-events-experimental'
							) }
						</Button>
					}
				/>
				<VStack spacing={ 3 }>
					<p className="description" style={ { margin: 0 } }>
						{ __(
							'People who help run your events. Add them to an event’s team in Manage Event → Event Details; a series shares one team across all its dates.',
							'fair-events-experimental'
						) }
					</p>
					{ noticeElement }
					{ members && loadError && (
						<Notice status="error" isDismissible={ false }>
							{ loadError }
						</Notice>
					) }
					{ members && members.length > 0 && (
						<ListToolbar
							count={
								<ResultCount>
									{ sprintf(
										/* translators: %d: number of team members shown */
										_n(
											'%d team member',
											'%d team members',
											visible.length,
											'fair-events-experimental'
										),
										visible.length
									) }
								</ResultCount>
							}
						>
							<ListToolbarField wide>
								<SearchControl
									label={ __(
										'Search team members',
										'fair-events-experimental'
									) }
									value={ search }
									onChange={ setSearch }
									__nextHasNoMarginBottom
								/>
							</ListToolbarField>
						</ListToolbar>
					) }
					{ renderList() }
					<TelegramSetup />
				</VStack>
				{ deleteModal }
			</div>
		);
	}

	const savedName = editor.id ? memberName( editor.saved ) : '';
	const heading = editor.id
		? sprintf(
				/* translators: %s: team member name */
				__( 'Edit team member: %s', 'fair-events-experimental' ),
				savedName
			)
		: __( 'Add team member', 'fair-events-experimental' );

	return (
		<div className="wrap fair-events-team-members-page">
			<VStack spacing={ 3 }>
				<div>
					<Button
						variant="link"
						href={ directoryUrl() }
						onClick={ handleBackClick }
						disabled={ isSaving }
					>
						{ backLabel }
					</Button>
				</div>
				<h1
					ref={ editorHeadingRef }
					tabIndex={ -1 }
					style={ { margin: 0, overflowWrap: 'anywhere' } }
				>
					{ heading }
				</h1>
				<hr className="wp-header-end" />
				{ isDirty && (
					<p className="description" style={ { margin: 0 } }>
						{ __( 'Unsaved changes', 'fair-events-experimental' ) }
					</p>
				) }
				{ saveError && (
					<Notice status="error" isDismissible={ false }>
						{ saveError }
					</Notice>
				) }
				{ noticeElement }
				<TeamMemberForm
					value={ editor.draft }
					onChange={ ( draft ) =>
						setEditor( ( current ) => ( { ...current, draft } ) )
					}
					onSubmit={ handleSave }
					isSaving={ isSaving }
					isNew={ ! editor.id }
					errors={ errors }
				/>
				{ editor.id && (
					<PreferencesLink
						key={ editor.id }
						memberId={ editor.id }
						name={ savedName }
					/>
				) }
				{ editor.id && (
					<section className="fair-events-team-members__linked">
						<h2>{ __( 'Events', 'fair-events-experimental' ) }</h2>
						{ editor.events.length ? (
							<LinkedEvents events={ editor.events } />
						) : (
							<p className="description">
								{ __(
									'Not on any event’s team yet. Add them in Manage Event → Event Details.',
									'fair-events-experimental'
								) }
							</p>
						) }
						<div>
							<Button
								variant="tertiary"
								isDestructive
								onClick={ () =>
									openDelete( {
										id: editor.id,
										...editor.saved,
										event_count: editor.events.length,
									} )
								}
								disabled={ isSaving }
							>
								{ __(
									'Delete team member',
									'fair-events-experimental'
								) }
							</Button>
						</div>
					</section>
				) }
			</VStack>
			{ deleteModal }
			<ConfirmDialog
				isOpen={ isConfirmingLeave }
				onConfirm={ discardAndLeave }
				onCancel={ () => setIsConfirmingLeave( false ) }
				confirmButtonText={ __(
					'Discard changes',
					'fair-events-experimental'
				) }
				cancelButtonText={ __(
					'Keep editing',
					'fair-events-experimental'
				) }
			>
				{ editor.id
					? sprintf(
							/* translators: %s: team member name */
							__(
								'Discard your unsaved changes to “%s”? The saved profile stays as it was.',
								'fair-events-experimental'
							),
							savedName
						)
					: __(
							'Discard the team member you started adding? Nothing has been saved yet.',
							'fair-events-experimental'
						) }
			</ConfirmDialog>
		</div>
	);
}
