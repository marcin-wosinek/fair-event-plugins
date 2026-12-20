/**
 * My Marketing Tasks page - view
 *
 * The signed-in assignee's marketing tasks (#2605), grouped by due date,
 * and one task with its instructions and links. A task with a Ready to
 * publish item (#2746) also shows that version's files and text, and where
 * to record its publication. Renders only from the page model.
 *
 * @package FairEventsExperimental
 */

import { useEffect, useReducer } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import {
	FAILED,
	LATER,
	LOADING,
	NEXT_7_DAYS,
	PAST_DUE,
	TODAY,
	groupOf,
	groupTasks,
	initialState,
	loadTasks,
	reducer,
	splitLinks,
	taskUrl,
} from './model.js';
import { TaskCompletion, TaskItem } from './TaskItem.js';

const BLOCK = 'fair-marketing-tasks';

/**
 * Heading of a due-date group.
 *
 * @param {string} key Group key.
 * @return {string} Heading.
 */
function groupLabel( key ) {
	switch ( key ) {
		case PAST_DUE:
			return __( 'Past due', 'fair-events-experimental' );
		case TODAY:
			return __( 'Today', 'fair-events-experimental' );
		case NEXT_7_DAYS:
			return __( 'Next 7 days', 'fair-events-experimental' );
		case LATER:
		default:
			return __( 'Later', 'fair-events-experimental' );
	}
}

/**
 * Exact, localized due date.
 *
 * @param {string} dueDate `YYYY-MM-DD`.
 * @return {string} Label.
 */
function dueLabel( dueDate ) {
	return sprintf(
		/* translators: %s: due date, e.g. "Monday, December 21, 2026" */
		__( 'Due %s', 'fair-events-experimental' ),
		formatDateOnly( dueDate, 'long' )
	);
}

/**
 * Instructions as plain text with clickable web links.
 *
 * @param {Object} props      Component props.
 * @param {string} props.text Instructions.
 * @return {JSX.Element} Instructions.
 */
export function Instructions( { text } ) {
	return (
		<div className={ `${ BLOCK }__instructions` }>
			{ splitLinks( text ).map( ( part, index ) =>
				'link' === part.type ? (
					<a
						key={ index }
						href={ part.value }
						target="_blank"
						rel="noopener noreferrer"
					>
						{ part.value }
					</a>
				) : (
					part.value
				)
			) }
		</div>
	);
}

/**
 * A list of tasks under a heading.
 *
 * @param {Object}   props         Component props.
 * @param {string}   props.id      Group key.
 * @param {string}   props.title   Heading.
 * @param {Object[]} props.tasks   Tasks.
 * @param {string}   props.listUrl Address of the list.
 * @return {JSX.Element} Group.
 */
function TaskGroup( { id, title, tasks, listUrl } ) {
	return (
		<section
			className={ `${ BLOCK }__group ${ BLOCK }__group--${ id }` }
			aria-labelledby={ `${ BLOCK }-${ id }` }
		>
			<h2
				id={ `${ BLOCK }-${ id }` }
				className={ `${ BLOCK }__group-title` }
			>
				{ title }{ ' ' }
				<span className={ `${ BLOCK }__count` }>
					{ sprintf(
						/* translators: %d: number of tasks in the group */
						_n(
							'(%d task)',
							'(%d tasks)',
							tasks.length,
							'fair-events-experimental'
						),
						tasks.length
					) }
				</span>
			</h2>
			<ul className={ `${ BLOCK }__list` }>
				{ tasks.map( ( task ) => (
					<li key={ task.id } className={ `${ BLOCK }__item` }>
						<a
							className={ `${ BLOCK }__task-link` }
							href={ taskUrl( listUrl, task.id ) }
						>
							{ task.title }
						</a>
						<span className={ `${ BLOCK }__due` }>
							{ dueLabel( task.due_date ) }
						</span>
					</li>
				) ) }
			</ul>
		</section>
	);
}

/**
 * The tasks to do in their due-date groups, then the done ones.
 *
 * @param {Object} props         Component props.
 * @param {Object} props.data    `{ today, linked, tasks }`.
 * @param {string} props.listUrl Address of the list.
 * @return {JSX.Element} List.
 */
function TaskList( { data, listUrl } ) {
	if ( ! data.linked ) {
		return (
			<p className={ `${ BLOCK }__notice` }>
				{ __(
					'Your account is not linked to a team member profile, so no marketing tasks can be assigned to you. Ask an organizer to link it in Team members.',
					'fair-events-experimental'
				) }
			</p>
		);
	}

	if ( ! data.tasks.length ) {
		return (
			<p className={ `${ BLOCK }__notice` }>
				{ __(
					'You have no marketing tasks. Tasks an organizer assigns to you appear here.',
					'fair-events-experimental'
				) }
			</p>
		);
	}

	const done = data.tasks.filter( ( task ) => task.completed );
	const open = data.tasks.filter( ( task ) => ! task.completed );
	return (
		<>
			{ ! open.length && (
				<p className={ `${ BLOCK }__notice` }>
					{ __(
						'All your marketing tasks are done.',
						'fair-events-experimental'
					) }
				</p>
			) }
			{ groupTasks( open, data.today )
				.filter( ( group ) => group.tasks.length )
				.map( ( group ) => (
					<TaskGroup
						key={ group.key }
						id={ group.key }
						title={ groupLabel( group.key ) }
						tasks={ group.tasks }
						listUrl={ listUrl }
					/>
				) ) }
			{ done.length > 0 && (
				<TaskGroup
					id="done"
					title={ __( 'Done', 'fair-events-experimental' ) }
					tasks={ done }
					listUrl={ listUrl }
				/>
			) }
		</>
	);
}

/**
 * One task.
 *
 * @param {Object}   props          Component props.
 * @param {Object}   props.state    Page state with the loaded task.
 * @param {Function} props.dispatch Reducer dispatch.
 * @return {JSX.Element} Task.
 */
function TaskDetails( { state, dispatch } ) {
	const task = state.data;
	const group = groupOf( task.due_date, task.today );
	return (
		<article className={ `${ BLOCK }__task` }>
			<h2 className={ `${ BLOCK }__task-title` }>{ task.title }</h2>
			<p className={ `${ BLOCK }__due` }>
				{ dueLabel( task.due_date ) }
				{ task.completed && (
					<span
						className={ `${ BLOCK }__badge ${ BLOCK }__badge--done` }
					>
						{ __( 'Done', 'fair-events-experimental' ) }
					</span>
				) }
				{ ! task.completed &&
					( PAST_DUE === group || TODAY === group ) && (
						<span
							className={ `${ BLOCK }__badge ${ BLOCK }__badge--${ group }` }
						>
							{ groupLabel( group ) }
						</span>
					) }
			</p>
			<h3 className={ `${ BLOCK }__section-title` }>
				{ __( 'Instructions', 'fair-events-experimental' ) }
			</h3>
			<Instructions text={ task.instructions } />
			{ task.item ? (
				<TaskItem state={ state } dispatch={ dispatch } />
			) : (
				<TaskCompletion state={ state } dispatch={ dispatch } />
			) }
		</article>
	);
}

/**
 * Page.
 *
 * @param {Object} props         Component props.
 * @param {number} props.taskId  Task ID, 0 for the list.
 * @param {string} props.listUrl Address of the list.
 * @return {JSX.Element} Page.
 */
export default function App( { taskId, listUrl } ) {
	const [ state, dispatch ] = useReducer( reducer, undefined, initialState );
	const failure = taskId
		? __(
				'The task could not be loaded. Check your connection and try again.',
				'fair-events-experimental'
			)
		: __(
				'Your marketing tasks could not be loaded. Check your connection and try again.',
				'fair-events-experimental'
			);

	useEffect( () => {
		void loadTasks( taskId, dispatch, failure );
		// The message only changes with the task.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ taskId ] );

	return (
		<>
			{ taskId > 0 && (
				<p className={ `${ BLOCK }__back` }>
					<a href={ listUrl }>
						{ __(
							'← All my marketing tasks',
							'fair-events-experimental'
						) }
					</a>
				</p>
			) }
			{ LOADING === state.phase && (
				<p role="status">
					{ __( 'Loading…', 'fair-events-experimental' ) }
				</p>
			) }
			{ FAILED === state.phase && (
				<div
					role="alert"
					className={ `${ BLOCK }__notice ${ BLOCK }__notice--error` }
				>
					<p>{ state.error }</p>
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						onClick={ () =>
							void loadTasks( taskId, dispatch, failure )
						}
					>
						{ __( 'Try again', 'fair-events-experimental' ) }
					</button>
				</div>
			) }
			{ state.data &&
				LOADING !== state.phase &&
				FAILED !== state.phase &&
				( taskId > 0 ? (
					<TaskDetails state={ state } dispatch={ dispatch } />
				) : (
					<TaskList data={ state.data } listUrl={ listUrl } />
				) ) }
		</>
	);
}
