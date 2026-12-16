/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';

/**
 * Every marketing task, by due date.
 *
 * @return {Promise<Object[]>} Tasks.
 */
export function loadTasks() {
	return apiFetch( { path: '/fair-events/v1/marketing-tasks' } );
}

/**
 * One task with its instructions.
 *
 * @param {number} id Task ID.
 * @return {Promise<Object>} Task.
 */
export function loadTask( id ) {
	return apiFetch( { path: `/fair-events/v1/marketing-tasks/${ id }` } );
}

/**
 * Team members to choose an assignee from, each marked `assignable`.
 *
 * @return {Promise<Object[]>} Team members.
 */
export function loadAssignees() {
	return apiFetch( { path: '/fair-events/v1/marketing-tasks/assignees' } );
}

/**
 * Create a task.
 *
 * @param {Object} data `{ title, instructions, due_date, member_id }`.
 * @return {Promise<Object>} The created task.
 */
export function createTask( data ) {
	return apiFetch( {
		path: '/fair-events/v1/marketing-tasks',
		method: 'POST',
		data,
	} );
}

/**
 * Change a task's fields or assignee.
 *
 * @param {number} id   Task ID.
 * @param {Object} data `{ title, instructions, due_date, member_id }`.
 * @return {Promise<Object>} The updated task.
 */
export function updateTask( id, data ) {
	return apiFetch( {
		path: `/fair-events/v1/marketing-tasks/${ id }`,
		method: 'PUT',
		data,
	} );
}
