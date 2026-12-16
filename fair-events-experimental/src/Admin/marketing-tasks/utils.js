/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';

/**
 * Task fields the editor changes, with their empty values.
 */
export const EMPTY_TASK = {
	title: '',
	due_date: '',
	member_id: 0,
	instructions: '',
};

/**
 * Editor state of a task.
 *
 * @param {Object|null} task Task from the API, or null for a new one.
 * @return {Object} Form state.
 */
export function toFormState( task ) {
	if ( ! task ) {
		return { ...EMPTY_TASK };
	}
	return {
		title: task.title || '',
		due_date: task.due_date || '',
		member_id: Number( task.member_id ) || 0,
		instructions: task.instructions || '',
	};
}

/**
 * Save payload of a form state.
 *
 * @param {Object} state Form state.
 * @return {Object} Request body.
 */
export function toSavePayload( state ) {
	return {
		title: state.title.trim(),
		due_date: state.due_date,
		member_id: Number( state.member_id ) || 0,
		instructions: state.instructions.trim(),
	};
}

/**
 * Display name of a team member.
 *
 * @param {Object|null} member Member with `name` and `surname`.
 * @return {string} Name, or a fallback when both are blank.
 */
export function memberName( member ) {
	const full = [ member?.name, member?.surname ]
		.map( ( part ) => ( part || '' ).trim() )
		.filter( Boolean )
		.join( ' ' );
	return full || __( '(unnamed team member)', 'fair-events-experimental' );
}

/**
 * Fields still missing before the form can be saved, with their messages.
 *
 * @param {Object}   state      Form state.
 * @param {Object[]} assignees  Team members with `id` and `assignable`.
 * @return {Object} Messages keyed by field; empty when it can be saved.
 */
export function missingFields( state, assignees ) {
	const missing = {};
	if ( ! state.title.trim() ) {
		missing.title = __( 'Enter a title.', 'fair-events-experimental' );
	}
	if ( ! /^\d{4}-\d{2}-\d{2}$/.test( state.due_date ) ) {
		missing.due_date = __(
			'Choose a due date.',
			'fair-events-experimental'
		);
	}
	const assignee = ( assignees || [] ).find(
		( member ) => member.id === Number( state.member_id )
	);
	if ( ! assignee || ! assignee.assignable ) {
		missing.member_id = __(
			'Choose who is responsible.',
			'fair-events-experimental'
		);
	}
	if ( ! state.instructions.trim() ) {
		missing.instructions = __(
			'Enter instructions.',
			'fair-events-experimental'
		);
	}
	return missing;
}

/**
 * Per-field messages from a failed save, keyed by field.
 *
 * @param {Object} error apiFetch rejection.
 * @return {Object} Field messages; empty when the error is not per field.
 */
export function fieldErrors( error ) {
	const params = error?.data?.params;
	return params && 'object' === typeof params ? params : {};
}
