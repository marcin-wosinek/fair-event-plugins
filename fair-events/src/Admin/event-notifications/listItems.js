/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import {
	ORIGIN_LABELS,
	OUTCOME_STATES,
	formatTime,
	outcomeLabel,
} from './historyFormat.js';
import { linkTo } from './navigation.js';
import { TYPE_LABELS } from './shared.js';
import { WHATSAPP_LABEL } from './whatsapp.js';

/**
 * Shared status tone of each execution outcome state.
 */
const OUTCOME_TONES = {
	sent: 'success',
	partial: 'warning',
	uncertain: 'warning',
	failed: 'error',
};

/**
 * Follow a link's props from code, as a plain click on the link would: its
 * click handler changes the view in place, or else the browser opens it.
 *
 * @param {Object} link `href` and `onClick` of an `<a>`.
 */
export function followLink( link ) {
	let handled = false;
	link.onClick?.( {
		button: 0,
		defaultPrevented: false,
		preventDefault: () => {
			handled = true;
		},
	} );
	if ( ! handled ) {
		window.location.assign( link.href );
	}
}

/**
 * A notification as an item of the list (see listFields.js).
 *
 * @param {Object}      configuration       Configuration payload.
 * @param {Object}      options
 * @param {string}      options.audience    Who or where it sends to.
 * @param {string|null} options.problem     What keeps it from sending, if anything.
 * @param {boolean}     options.isDirty     Whether it has unsaved changes.
 * @param {Function}    options.navigate    Changes the view.
 * @param {Object}      options.duplication From useDuplicateAction().
 * @param {Function}    options.askDelete   Opens the deletion's confirmation.
 * @return {Object} The item.
 */
export function notificationItem(
	configuration,
	{ audience, problem, isDirty, navigate, duplication, askDelete }
) {
	const id = `notification:${ configuration.id }`;
	const kind = TYPE_LABELS[ configuration.type ];
	const latest = configuration.latest_execution;
	const open = ( tab, extra = {} ) =>
		linkTo( navigate, {
			view: 'configuration',
			configuration: configuration.id,
			tab,
			filters: {},
			...extra,
		} );
	const { pending = false, error = null } =
		duplication.requests[ configuration.id ] || {};

	return {
		id,
		name: configuration.name || kind,
		// Without a name, the kind already is the name shown.
		kind: configuration.name ? kind : null,
		isDirty,
		problem,
		audience,
		status: configuration.enabled
			? { tone: 'success', label: __( 'On', 'fair-events' ) }
			: { tone: 'neutral', label: __( 'Paused', 'fair-events' ) },
		nextSend: configuration.next_run?.time_local || null,
		latest: latest
			? {
					text: sprintf(
						/* translators: 1: "Scheduled" or "Test", 2: date and time it started */
						__( '%1$s, %2$s', 'fair-events' ),
						ORIGIN_LABELS[ latest.origin ] || latest.origin,
						formatTime( latest.started_at )
					),
					link: open( 'history', { execution: latest.id } ),
					tone:
						OUTCOME_TONES[ OUTCOME_STATES[ latest.outcome ] ] ||
						'neutral',
					label: outcomeLabel( latest ),
				}
			: null,
		primary: {
			label: __( 'Edit', 'fair-events' ),
			link: open( 'editor' ),
		},
		history: open( 'history' ),
		duplicate: {
			available: 'active' === configuration.state,
			pending,
			error,
			run: () => duplication.duplicate( configuration ),
			dismissError: () => duplication.dismissError( configuration.id ),
		},
		askDelete: () =>
			askDelete( { itemId: id, configuration, audience, isDirty } ),
	};
}

/**
 * An event feed's WhatsApp sharing reminder as an item of the list. The
 * companion plugin describes it (see WHATSAPP_FILTER) with its main action
 * and, when it has one, its history; it cannot be duplicated or deleted.
 *
 * @param {Object} row Row description from the companion plugin.
 * @return {Object} The item.
 */
export function whatsappItem( row ) {
	return {
		id: `whatsapp-row:${ row.key }`,
		name: row.name || __( '(untitled feed)', 'fair-events' ),
		kind: WHATSAPP_LABEL,
		isDirty: row.isDirty,
		problem: row.problem,
		audience: row.audience,
		status: row.status,
		nextSend: row.nextSend,
		latest: row.latest,
		primary: row.primary,
		history: row.history,
		duplicate: null,
		askDelete: null,
	};
}
