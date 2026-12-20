/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';

/**
 * Task fields the editor changes, with their empty values.
 */
export const EMPTY_TASK = {
	title: '',
	due_date: '',
	member_id: 0,
	instructions: '',
	// A Ready to publish item to post (#2746), its approved version and
	// where to publish it; 0 and '' for a task with instructions only.
	deliverable_id: 0,
	approval_id: 0,
	channel: '',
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
		deliverable_id: task.item?.deliverable_id || 0,
		approval_id: task.item?.approval_id || 0,
		channel: task.channel || '',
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
		deliverable_id: state.deliverable_id || null,
		approval_id: state.approval_id || null,
		channel: state.deliverable_id ? state.channel : '',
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

/**
 * Whether a task in the form points at an earlier approved version of its
 * item.
 *
 * @param {Object}      state Form state.
 * @param {Object|null} task  Saved task.
 * @return {boolean} True when a newer version is approved.
 */
export function usesOldVersion( state, task ) {
	const item = task?.item;
	return (
		!! item?.current_approval_id &&
		! task.completed &&
		state.deliverable_id === item.deliverable_id &&
		state.approval_id !== item.current_approval_id
	);
}

/**
 * Choices of the item field: every ready item with its event date or
 * occasion, and the task's own item while it is unavailable.
 *
 * @param {Object[]}    items Items from loadAssignableItems().
 * @param {Object|null} task  Saved task.
 * @return {Array<{value: string, label: string}>} Options.
 */
export function itemOptions( items, task ) {
	const options = ( items || [] ).map( ( item ) => ( {
		value: String( item.deliverable_id ),
		label: [
			item.label,
			item.owner.name || __( '(untitled)', 'fair-events-experimental' ),
			item.owner.date && formatDateOnly( item.owner.date ),
		]
			.filter( Boolean )
			.join( ' · ' ),
	} ) );
	const own = task?.item;
	if (
		own &&
		! options.some(
			( option ) => option.value === String( own.deliverable_id )
		)
	) {
		options.unshift( {
			value: String( own.deliverable_id ),
			label: sprintf(
				/* translators: %s: item name */
				__( '%s (unavailable)', 'fair-events-experimental' ),
				own.label
			),
		} );
	}
	return options;
}
