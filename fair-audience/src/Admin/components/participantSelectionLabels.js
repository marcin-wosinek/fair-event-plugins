/**
 * Fair Audience strings for the shared participant selectors
 * (`fair-events-shared/src/participant-selection/`), which take every
 * visible string already translated, so they stay in this plugin's catalog.
 */

import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * Labels for a multiple participant selector.
 *
 * @return {Object} Translated labels.
 */
export const participantSelectorLabels = () => ( {
	search: __( 'Search participants', 'fair-audience' ),
	searchPlaceholder: __( 'Search by name or email…', 'fair-audience' ),
	noResults: __( 'No participants match your search.', 'fair-audience' ),
	selectAll: __( 'Select All', 'fair-audience' ),
	deselectAll: __( 'Deselect All', 'fair-audience' ),
	loading: __( 'Searching…', 'fair-audience' ),
	searchError: __(
		'The participants could not be searched. Try again.',
		'fair-audience'
	),
	retry: __( 'Try again', 'fair-audience' ),
	unnamed: ( participant ) =>
		sprintf(
			/* translators: %d: participant ID */
			__( 'Participant #%d', 'fair-audience' ),
			participant.id
		),
} );

/**
 * Labels for the single participant selector.
 *
 * @return {Object} Translated labels.
 */
export const singleParticipantLabels = () => ( {
	unnamed: participantSelectorLabels().unnamed,
	moreResults: ( { shown, total } ) =>
		sprintf(
			/* translators: 1: number of participants shown, 2: number of participants matching */
			__(
				'Showing %1$d of %2$d. Search to narrow the list.',
				'fair-audience'
			),
			shown,
			total
		),
} );

/**
 * The selected and shown counts under the search field.
 *
 * @param {Object} counts          Counts.
 * @param {number} counts.selected Participants selected for the action.
 * @param {number} counts.shown    Participants the search and filters show.
 * @return {string} Translated summary.
 */
export const formatParticipantSelectionSummary = ( { selected, shown } ) =>
	selected > 0
		? sprintf(
				/* translators: 1: number of selected participants, 2: number of participants shown */
				_n(
					'%1$d participant selected, %2$d shown',
					'%1$d participants selected, %2$d shown',
					selected,
					'fair-audience'
				),
				selected,
				shown
			)
		: sprintf(
				/* translators: %d: number of participants shown */
				_n(
					'%d participant available',
					'%d participants available',
					shown,
					'fair-audience'
				),
				shown
			);

/**
 * The confirming button of an Add Participants dialog.
 *
 * @param {number} count Participants it adds.
 * @return {string} Translated label.
 */
export const addSelectedLabel = ( count ) =>
	sprintf(
		/* translators: %d: number of selected participants */
		_n(
			'Add %d participant',
			'Add %d participants',
			count,
			'fair-audience'
		),
		count
	);
