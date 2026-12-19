/**
 * WordPress dependencies
 */
import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Notice,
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
	ResultCount,
	RowActions,
	StatusLabel,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';
import { formatSiteLocalDate } from 'fair-events-shared/src/dateTime.js';

/**
 * Internal dependencies
 */
import useEditorView from '../components/useEditorView.js';
import TaskForm from './TaskForm.js';
import { channelName } from '../../utils/marketingChannels.js';
import {
	createTask,
	loadAssignableItems,
	loadAssignees,
	loadTask,
	loadTasks,
	setTaskCompletion,
	updateTask,
} from './api.js';
import {
	fieldErrors,
	memberName,
	toFormState,
	toSavePayload,
} from './utils.js';

/**
 * Bootstrap data of the page.
 *
 * @return {Object} `{ teamMembersUrl, myTasksUrl }`.
 */
function pageData() {
	return window.fairEventsMarketingTasksData || {};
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
			'The task was not saved. Correct the highlighted fields and try again.',
			'fair-events-experimental'
		);
	}
	return error?.message
		? sprintf(
				/* translators: %s: error message returned by the server */
				__( 'The task was not saved: %s', 'fair-events-experimental' ),
				error.message
			)
		: __(
				'The task was not saved. Try again.',
				'fair-events-experimental'
			);
}

/**
 * Assignee cell: the name, or a warning when the task needs another one.
 *
 * @param {Object} props      Component props.
 * @param {Object} props.task Task.
 * @return {JSX.Element} Cell content.
 */
function Assignee( { task } ) {
	if ( ! task.needs_reassignment ) {
		return memberName( task.assignee );
	}
	return (
		<>
			{ task.assignee && <span>{ memberName( task.assignee ) } </span> }
			<StatusLabel tone="warning">
				{ __( 'Needs reassignment', 'fair-events-experimental' ) }
			</StatusLabel>
		</>
	);
}

/**
 * Status cell: done or to do, with what an organizer should look at.
 *
 * @param {Object} props      Component props.
 * @param {Object} props.task Task.
 * @return {JSX.Element} Cell content.
 */
function TaskStatus( { task } ) {
	if ( task.completed ) {
		return (
			<StatusLabel tone="success">
				{ __( 'Done', 'fair-events-experimental' ) }
			</StatusLabel>
		);
	}
	if ( task.item?.outdated ) {
		return (
			<StatusLabel tone="warning">
				{ __(
					'To do – newer version approved',
					'fair-events-experimental'
				) }
			</StatusLabel>
		);
	}
	if ( task.item && 'available' !== task.item.status ) {
		return (
			<StatusLabel tone="warning">
				{ __( 'To do – item unavailable', 'fair-events-experimental' ) }
			</StatusLabel>
		);
	}
	return (
		<StatusLabel>{ __( 'To do', 'fair-events-experimental' ) }</StatusLabel>
	);
}

/**
 * Item and intended channel of a task, for its row.
 *
 * @param {Object} task Task.
 * @return {string|undefined} Text.
 */
const itemText = ( task ) =>
	task.item
		? [ task.item.label, task.channel && channelName( task.channel ) ]
				.filter( Boolean )
				.join( ' · ' )
		: undefined;

/**
 * Marketing Tasks page.
 *
 * The Fair Events → Marketing Tasks page, registered while the
 * `marketing-tasks` and `team-members` bundles are on: lists every task
 * by due date with who is responsible, and creates, edits and reassigns
 * one task at a time. Saving only stores the task.
 *
 * @return {JSX.Element} The page.
 */
export default function MarketingTasksPage() {
	const [ tasks, setTasks ] = useState( null );
	const [ assignees, setAssignees ] = useState( null );
	const [ loadError, setLoadError ] = useState( null );
	// { id, saved, draft, loading }: id is null while adding a new task.
	const [ editor, setEditor ] = useState( null );
	const [ editorError, setEditorError ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ errors, setErrors ] = useState( {} );
	const [ notice, setNotice ] = useState( null );
	const [ pendingLeave, setPendingLeave ] = useState( null );
	// Ready to publish items for the editor, read again each time it opens.
	const [ choices, setChoices ] = useState( null );
	const [ isCompleting, setIsCompleting ] = useState( false );
	const savingRef = useRef( false );

	const load = useCallback( () => {
		setLoadError( null );
		return Promise.all( [ loadTasks(), loadAssignees() ] )
			.then( ( [ taskList, memberList ] ) => {
				setTasks( taskList );
				setAssignees( memberList );
			} )
			.catch( ( error ) =>
				setLoadError(
					error?.message ||
						__(
							'The marketing tasks could not be loaded.',
							'fair-events-experimental'
						)
				)
			);
	}, [] );

	useEffect( () => {
		load();
	}, [ load ] );

	const { isDirty, focusTarget, listHeadingRef, editorHeadingRef } =
		useEditorView( editor?.loading ? null : editor );

	const refreshChoices = () => {
		setChoices( null );
		loadAssignableItems()
			.then( setChoices )
			.catch( ( error ) =>
				setChoices( {
					available: false,
					items: [],
					error:
						error?.message ||
						__(
							'The items could not be loaded. Reload the page to choose one.',
							'fair-events-experimental'
						),
				} )
			);
	};

	const replaceTask = ( task ) =>
		setTasks( ( list ) =>
			[
				...( list || [] ).filter( ( item ) => item.id !== task.id ),
				task,
			].sort(
				( a, b ) =>
					a.due_date.localeCompare( b.due_date ) || a.id - b.id
			)
		);

	const openEditor = ( task ) => {
		refreshChoices();
		focusTarget.current = 'editor';
		setSaveError( null );
		setEditorError( null );
		setErrors( {} );
		setNotice( null );
		if ( ! task ) {
			const state = toFormState( null );
			setEditor( { id: null, saved: state, draft: state } );
			return;
		}
		setEditor( { id: task.id, title: task.title, loading: true } );
		loadTask( task.id )
			.then( ( full ) => {
				const state = toFormState( full );
				setEditor( ( current ) =>
					current && current.id === full.id
						? {
								id: full.id,
								title: full.title,
								task: full,
								saved: state,
								draft: state,
							}
						: current
				);
			} )
			.catch( ( error ) =>
				setEditorError(
					error?.message ||
						__(
							'The task could not be loaded.',
							'fair-events-experimental'
						)
				)
			);
	};

	const closeEditor = () => {
		focusTarget.current = 'list';
		setSaveError( null );
		setErrors( {} );
		setEditor( null );
	};

	const leaveEditor = ( action ) => {
		if ( isDirty ) {
			setPendingLeave( () => action );
			return;
		}
		action();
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

		const isNew = ! editor.id;
		const previousMember = editor.saved.member_id;
		const payload = toSavePayload( editor.draft );
		const request = isNew
			? createTask( payload )
			: updateTask( editor.id, payload );

		request
			.then( ( task ) => {
				const state = toFormState( task );
				setEditor( {
					id: task.id,
					title: task.title,
					task,
					saved: state,
					draft: state,
				} );
				replaceTask( task );
				let message = __( 'Task saved.', 'fair-events-experimental' );
				if ( isNew ) {
					message = sprintf(
						/* translators: %s: team member name */
						__(
							'Task added. %s can now see it in My Marketing Tasks.',
							'fair-events-experimental'
						),
						memberName( task.assignee )
					);
				} else if ( previousMember !== task.member_id ) {
					message = sprintf(
						/* translators: %s: team member name */
						__(
							'Task reassigned to %s. The previous assignee can no longer see it.',
							'fair-events-experimental'
						),
						memberName( task.assignee )
					);
				}
				setNotice( { status: 'success', message } );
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

	const handleCompletion = () => {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;
		setIsCompleting( true );
		setSaveError( null );
		setNotice( null );
		setTaskCompletion( editor.id, ! editor.task.completed )
			.then( ( task ) => {
				// Unsaved changes in the form stay.
				setEditor( ( current ) => ( { ...current, task } ) );
				replaceTask( task );
				setNotice( {
					status: 'success',
					message: task.completed
						? __(
								'Task marked as done.',
								'fair-events-experimental'
							)
						: __(
								'Task marked as not done.',
								'fair-events-experimental'
							),
				} );
			} )
			.catch( ( error ) => setSaveError( saveErrorMessage( error ) ) )
			.finally( () => {
				savingRef.current = false;
				setIsCompleting( false );
			} );
	};

	const hasAssignable = ( assignees || [] ).some(
		( member ) => member.assignable
	);
	const teamMembersUrl = pageData().teamMembersUrl;

	const noAssigneesNotice = assignees && ! hasAssignable && (
		<Notice status="warning" isDismissible={ false }>
			{ __(
				'No team member can be assigned yet: tasks go to team members linked to a WordPress account, so they can sign in to see them. Link an account to a profile in Team members first.',
				'fair-events-experimental'
			) }{ ' ' }
			{ teamMembersUrl && (
				<a href={ teamMembersUrl }>
					{ __( 'Open Team members', 'fair-events-experimental' ) }
				</a>
			) }
		</Notice>
	);

	const noticeElement = notice && (
		<Notice status={ notice.status } onRemove={ () => setNotice( null ) }>
			{ notice.message }
		</Notice>
	);

	const renderList = () => {
		if ( ! tasks ) {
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
						'Loading marketing tasks…',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}

		if ( ! tasks.length ) {
			return (
				<TableMessage status="empty">
					{ __(
						'No marketing tasks yet. Add a dated task, such as sharing this week’s summary in the WhatsApp groups, and assign it to a team member.',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}

		return (
			<AdminTable
				caption={ __( 'Marketing tasks', 'fair-events-experimental' ) }
			>
				<thead>
					<tr>
						<AdminTableHeaderCell variant="identity">
							{ __( 'Task', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Due date', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Assigned to', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Status', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell variant="actions">
							{ __( 'Actions', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
					</tr>
				</thead>
				<tbody>
					{ tasks.map( ( task ) => (
						<tr key={ task.id }>
							<AdminTableCell variant="identity">
								<ItemIdentity
									title={ task.title }
									meta={ itemText( task ) }
									href="#"
									onClick={ ( event ) => {
										event?.preventDefault?.();
										openEditor( task );
									} }
								/>
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Due date',
									'fair-events-experimental'
								) }
							>
								{ formatSiteLocalDate( task.due_date ) }
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Assigned to',
									'fair-events-experimental'
								) }
							>
								<Assignee task={ task } />
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Status',
									'fair-events-experimental'
								) }
							>
								<TaskStatus task={ task } />
							</AdminTableCell>
							<AdminTableCell variant="actions">
								<RowActions
									primary={ {
										label: __(
											'Edit',
											'fair-events-experimental'
										),
										accessibleLabel: sprintf(
											/* translators: %s: task title */
											__(
												'Edit “%s”',
												'fair-events-experimental'
											),
											task.title
										),
										onClick: () => openEditor( task ),
									} }
								/>
							</AdminTableCell>
						</tr>
					) ) }
				</tbody>
			</AdminTable>
		);
	};

	if ( ! editor ) {
		return (
			<div className="wrap fair-events-marketing-tasks-page">
				<ListHeader
					ref={ listHeadingRef }
					title={ __(
						'Marketing Tasks',
						'fair-events-experimental'
					) }
					actions={
						<Button
							variant="primary"
							onClick={ () => openEditor( null ) }
							disabled={ ! tasks || ! assignees }
						>
							{ __( 'Add task', 'fair-events-experimental' ) }
						</Button>
					}
				/>
				<VStack spacing={ 3 }>
					<p className="description" style={ { margin: 0 } }>
						{ __(
							'Dated tasks for promoting your events, such as sharing the weekly summary in WhatsApp groups or posting a WhatsApp Status or on Instagram. Each task goes to one team member, who signs in to see it in My Marketing Tasks. Publishing stays manual.',
							'fair-events-experimental'
						) }{ ' ' }
						{ pageData().myTasksUrl && (
							<a href={ pageData().myTasksUrl }>
								{ __(
									'Open My Marketing Tasks',
									'fair-events-experimental'
								) }
							</a>
						) }
					</p>
					{ noticeElement }
					{ noAssigneesNotice }
					{ tasks && tasks.length > 0 && (
						<ListToolbar
							count={
								<ResultCount>
									{ sprintf(
										/* translators: %d: number of tasks */
										_n(
											'%d task',
											'%d tasks',
											tasks.length,
											'fair-events-experimental'
										),
										tasks.length
									) }
								</ResultCount>
							}
						/>
					) }
					{ renderList() }
				</VStack>
			</div>
		);
	}

	const heading = editor.id
		? sprintf(
				/* translators: %s: task title */
				__( 'Edit task: %s', 'fair-events-experimental' ),
				editor.title
			)
		: __( 'Add task', 'fair-events-experimental' );

	return (
		<div className="wrap fair-events-marketing-tasks-page">
			<VStack spacing={ 3 }>
				<div>
					<Button
						variant="link"
						onClick={ () => leaveEditor( closeEditor ) }
						disabled={ isSaving }
					>
						{ __( '← All tasks', 'fair-events-experimental' ) }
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
				{ editor.task && (
					<div className="fair-events-marketing-tasks__status">
						<TaskStatus task={ editor.task } />
						{ ! editor.task.item && (
							<Button
								variant="secondary"
								onClick={ handleCompletion }
								isBusy={ isCompleting }
								disabled={ isCompleting || isSaving }
								accessibleWhenDisabled
							>
								{ editor.task.completed
									? __(
											'Mark as not done',
											'fair-events-experimental'
										)
									: __(
											'Mark as done',
											'fair-events-experimental'
										) }
							</Button>
						) }
					</div>
				) }
				{ editor.task?.needs_reassignment && (
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'The team member of this task was deleted or no longer has a linked WordPress account, so nobody can see the task. Choose another team member and save.',
							'fair-events-experimental'
						) }
					</Notice>
				) }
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
				{ noAssigneesNotice }
				{ editor.loading && ! editorError && <Spinner /> }
				{ editorError && (
					<Notice status="error" isDismissible={ false }>
						{ editorError }
					</Notice>
				) }
				{ ! editor.loading && (
					<TaskForm
						value={ editor.draft }
						onChange={ ( draft ) =>
							setEditor( ( current ) => ( {
								...current,
								draft,
							} ) )
						}
						onSubmit={ handleSave }
						isSaving={ isSaving || isCompleting }
						isNew={ ! editor.id }
						assignees={ assignees || [] }
						errors={ errors }
						task={ editor.task || null }
						choices={ choices }
					/>
				) }
			</VStack>
			<ConfirmDialog
				isOpen={ null !== pendingLeave }
				onConfirm={ () => {
					const action = pendingLeave;
					setPendingLeave( null );
					action();
				} }
				onCancel={ () => setPendingLeave( null ) }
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
							/* translators: %s: task title */
							__(
								'Discard your unsaved changes to “%s”? The saved task stays as it was.',
								'fair-events-experimental'
							),
							editor.title
						)
					: __(
							'Discard the task you started adding? Nothing has been saved yet.',
							'fair-events-experimental'
						) }
			</ConfirmDialog>
		</div>
	);
}
