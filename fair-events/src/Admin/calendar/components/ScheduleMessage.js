/**
 * Schedule message above the admin calendar grid (#2654).
 *
 * Says when the displayed month is empty and what the following three
 * months hold: the last event before a gap, the next event after an empty
 * month (with a shortcut to its month), or the confirmed empty range. It
 * only makes claims the caller derived from successful responses; while
 * the lookahead loads it says so instead. A failed lookahead is reported
 * by LookaheadErrorNotice, rendered outside the schedule's status region so
 * the Notice's own announcement isn't repeated by that region.
 *
 * @package FairEvents
 */

import { Button, Notice } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { formatDateLabel } from 'fair-events-shared/src/intlLocale.js';
import { formatMonthLabel } from 'fair-events-shared/src/dateTime.js';

const DAY_MONTH = { day: 'numeric', month: 'long' };

/**
 * The sentence about the displayed month alone, for an empty month whose
 * lookahead hasn't produced a full-range sentence.
 *
 * @param {string|null} categoryName Selected category label, or null.
 * @return {string} Sentence.
 */
function emptyMonthSentence( categoryName ) {
	return categoryName
		? sprintf(
				/* translators: %s: category name */
				__( 'No events in "%s" this month.', 'fair-events' ),
				categoryName
			)
		: __( 'No events this month.', 'fair-events' );
}

function gapSentence( summary, categoryName, locale ) {
	const last = formatDateLabel( summary.lastDate, locale, DAY_MONTH );
	const end = formatDateLabel( summary.endDate, locale, DAY_MONTH );
	return categoryName
		? sprintf(
				/* translators: 1: date of the last event, e.g. "30 December", 2: category name, 3: end of the checked period, e.g. "31 March" */
				__(
					'After %1$s, no events in "%2$s" are scheduled through %3$s.',
					'fair-events'
				),
				last,
				categoryName,
				end
			)
		: sprintf(
				/* translators: 1: date of the last event, e.g. "30 December", 2: end of the checked period, e.g. "31 March" */
				__(
					'After %1$s, no events are scheduled through %2$s.',
					'fair-events'
				),
				last,
				end
			);
}

function nextSentence( summary, categoryName, locale ) {
	const next = formatDateLabel( summary.nextDate, locale, DAY_MONTH );
	return categoryName
		? sprintf(
				/* translators: 1: category name, 2: date of the next event, e.g. "14 March" */
				__( 'The next event in "%1$s" is on %2$s.', 'fair-events' ),
				categoryName,
				next
			)
		: sprintf(
				/* translators: %s: date of the next event, e.g. "14 March" */
				__( 'The next event is on %s.', 'fair-events' ),
				next
			);
}

function emptyRangeSentence( summary, categoryName, locale ) {
	const start = formatDateLabel( summary.startDate, locale, DAY_MONTH );
	const end = formatDateLabel( summary.endDate, locale, DAY_MONTH );
	return categoryName
		? sprintf(
				/* translators: 1: category name, 2: first day of the range, e.g. "1 December", 3: last day of the range, e.g. "31 March" */
				__(
					'No events in "%1$s" are scheduled from %2$s through %3$s.',
					'fair-events'
				),
				categoryName,
				start,
				end
			)
		: sprintf(
				/* translators: 1: first day of the range, e.g. "1 December", 2: last day of the range, e.g. "31 March" */
				__(
					'No events are scheduled from %1$s through %2$s.',
					'fair-events'
				),
				start,
				end
			);
}

/**
 * @param {Object}      props
 * @param {boolean}     props.monthHasEvents Whether the displayed month has events.
 * @param {Object}      props.lookahead      `{ status: 'loading'|'error'|'success', summary? }`.
 * @param {string|null} props.categoryName   Selected category label, or null.
 * @param {string}      props.locale         Intl locale tag.
 * @param {Function}    props.onJumpToMonth  Show the month of a date.
 * @param {Function}    props.onAddEvent     Open Quick Add.
 * @param {Function}    props.onShowAll      Clear the category filter.
 */
export default function ScheduleMessage( {
	monthHasEvents,
	lookahead,
	categoryName,
	locale,
	onJumpToMonth,
	onAddEvent,
	onShowAll,
} ) {
	const summary =
		lookahead.status === 'success' ? lookahead.summary : undefined;
	const sentences = [];
	const actions = [];

	if ( summary?.kind === 'empty' ) {
		sentences.push( emptyRangeSentence( summary, categoryName, locale ) );
		actions.push(
			<Button key="add" variant="secondary" onClick={ onAddEvent }>
				{ __( 'Add event', 'fair-events' ) }
			</Button>
		);
	} else if ( ! monthHasEvents ) {
		sentences.push( emptyMonthSentence( categoryName ) );
	}

	if ( summary?.kind === 'gap' ) {
		sentences.push( gapSentence( summary, categoryName, locale ) );
	} else if ( summary?.kind === 'next' ) {
		sentences.push( nextSentence( summary, categoryName, locale ) );
		actions.push(
			<Button
				key="jump"
				variant="secondary"
				onClick={ () => onJumpToMonth( summary.nextDate ) }
			>
				{ sprintf(
					/* translators: %s: month and year, e.g. "March 2027" */
					__( 'Go to %s', 'fair-events' ),
					formatMonthLabel( summary.nextDate, locale )
				) }
			</Button>
		);
	}

	if ( categoryName && ! monthHasEvents ) {
		actions.push(
			<Button key="all" variant="tertiary" onClick={ onShowAll }>
				{ __( 'Show all categories', 'fair-events' ) }
			</Button>
		);
	}

	const lookupPending = lookahead.status === 'loading';

	if ( ! sentences.length && ! lookupPending && ! actions.length ) {
		return null;
	}

	return (
		<div className="fair-events-calendar-schedule-message">
			{ sentences.length > 0 && <p>{ sentences.join( ' ' ) }</p> }
			{ lookupPending && (
				<p className="fair-events-calendar-schedule-pending">
					{ __( 'Checking the next three months…', 'fair-events' ) }
				</p>
			) }
			{ actions.length > 0 && (
				<div className="fair-events-calendar-schedule-actions">
					{ actions }
				</div>
			) }
		</div>
	);
}

/**
 * Warning for a failed lookahead, with a retry. The month above it stays
 * usable, so it is a warning rather than an error, and it stays until a
 * retry succeeds or the view changes.
 *
 * @param {Object}   props
 * @param {string}   props.error   Server message, may be empty.
 * @param {Function} props.onRetry Retry the lookahead.
 */
export function LookaheadErrorNotice( { error, onRetry } ) {
	return (
		<Notice
			status="warning"
			isDismissible={ false }
			className="fair-events-calendar-schedule-error"
			actions={ [
				{
					label: __( 'Try again', 'fair-events' ),
					onClick: onRetry,
					variant: 'link',
				},
			] }
		>
			{ __( 'Could not check the next three months.', 'fair-events' ) }
			{ error ? ` ${ error }` : '' }
		</Notice>
	);
}
