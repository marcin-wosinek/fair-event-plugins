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
 * @param {Object} data Fields, as from toSavePayload().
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
 * @param {Object} data Fields, as from toSavePayload().
 * @return {Promise<Object>} The updated task.
 */
export function updateTask( id, data ) {
	return apiFetch( {
		path: `/fair-events/v1/marketing-tasks/${ id }`,
		method: 'PUT',
		data,
	} );
}

/**
 * Ready to publish items to attach, across event dates and occasions.
 *
 * @return {Promise<Object>} `{ available, items }`.
 */
export function loadAssignableItems() {
	return apiFetch( { path: '/fair-events/v1/marketing-tasks/items' } );
}

/**
 * Mark a task without an item as done or not done.
 *
 * @param {number}  id        Task ID.
 * @param {boolean} completed Whether it is done.
 * @return {Promise<Object>} The updated task.
 */
export function setTaskCompletion( id, completed ) {
	return apiFetch( {
		path: `/fair-events/v1/marketing-tasks/${ id }/completion`,
		method: 'PUT',
		data: { completed },
	} );
}
