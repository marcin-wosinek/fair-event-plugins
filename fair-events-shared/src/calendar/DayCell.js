/**
 * Day Cell Component
 *
 * Individual day cell with day number, optional add button, and event list.
 * With `revealHiddenEvents`, "+N more" opens a dialog listing the events the
 * grid hides. With `onSelectDate`, an empty day of the displayed month is
 * one date-labelled button that starts creating an event on that date.
 *
 * @package FairEventsShared
 */

import { useState } from '@wordpress/element';
import { Button, Modal } from '@wordpress/components';
import { formatDateLabel } from '../intlLocale.js';
import EventRow from './EventRow.js';

/**
 * Grid mode shows this many event rows per day, then "+N more". The clamp
 * itself is CSS (style.css) so the mobile agenda can list every event; keep
 * both in sync.
 */
export const MAX_VISIBLE_EVENTS = 3;

/**
 * Date formatting for the hidden-events button name and dialog title.
 */
const FULL_DATE_OPTIONS = {
	weekday: 'long',
	day: 'numeric',
	month: 'long',
	year: 'numeric',
};

export default function DayCell( {
	date,
	events,
	isCurrentMonth,
	isToday,
	isPast,
	onAddEvent,
	onSelectDate,
	manageEventUrl,
	revealHiddenEvents = false,
	labels,
	locale,
} ) {
	// Cells are keyed by grid position, so remember which date the dialog
	// was opened for: a cell reused for another month never reopens it.
	const [ openedFor, setOpenedFor ] = useState( null );
	const isMoreOpen = openedFor === date.getTime();
	const dayNumber = date.getDate();
	const monthName = formatDateLabel( date, locale, { month: 'long' } );
	const hasEvents = events.length > 0;
	// The count and the dialog come from the same ordered, already-filtered
	// list, so they can't disagree. When new events leave nothing hidden,
	// the dialog closes instead of showing stale rows.
	const hiddenEvents = events.slice( MAX_VISIBLE_EVENTS );
	const hiddenCount = hiddenEvents.length;
	const showMoreDialog = revealHiddenEvents && isMoreOpen && hiddenCount > 0;
	// The whole empty cell is the control, so it replaces the "+" button
	// there instead of adding a second tab stop for the same action.
	const isSelectable = !! onSelectDate && isCurrentMonth && ! hasEvents;
	const fullDate =
		revealHiddenEvents || isSelectable
			? formatDateLabel( date, locale, FULL_DATE_OPTIONS )
			: '';

	const cellClasses = [
		'fair-events-calendar-day',
		isCurrentMonth ? 'current-month' : 'other-month',
		isToday ? 'today' : '',
		isPast ? 'past' : '',
		hasEvents ? 'has-events' : '',
		isSelectable ? 'is-selectable' : '',
	]
		.filter( Boolean )
		.join( ' ' );

	const handleAddClick = ( e ) => {
		e.stopPropagation();
		onAddEvent( date );
	};

	let moreControl = null;
	if ( hiddenCount > 0 ) {
		moreControl = revealHiddenEvents ? (
			<Button
				variant="link"
				className="fair-events-calendar-more fair-events-calendar-more-button"
				label={ labels.showMore( hiddenCount, fullDate ) }
				aria-haspopup="dialog"
				onClick={ () => setOpenedFor( date.getTime() ) }
			>
				{ labels.more( hiddenCount ) }
			</Button>
		) : (
			<span className="fair-events-calendar-more">
				{ labels.more( hiddenCount ) }
			</span>
		);
	}

	if ( isSelectable ) {
		return (
			<div className={ cellClasses }>
				<button
					type="button"
					className="fair-events-calendar-day-select"
					aria-label={ labels.addEventOn( fullDate ) }
					onClick={ () => onSelectDate( date ) }
				>
					<span
						className="fair-events-calendar-day-number"
						data-month-name={ monthName }
					>
						{ dayNumber }
					</span>
					<span
						className="fair-events-calendar-day-select-icon"
						aria-hidden="true"
					>
						+
					</span>
				</button>
			</div>
		);
	}

	return (
		<div className={ cellClasses }>
			<div className="fair-events-calendar-day-header">
				<span
					className="fair-events-calendar-day-number"
					data-month-name={ monthName }
				>
					{ dayNumber }
				</span>
				{ onAddEvent && (
					<Button
						className="fair-events-calendar-add-btn"
						onClick={ handleAddClick }
						label={ labels.addEvent }
						icon="plus"
						size="small"
					/>
				) }
			</div>
			{ hasEvents && (
				<div className="fair-events-calendar-day-events">
					{ events.map( ( event, index ) => (
						<EventRow
							key={ index }
							event={ event }
							manageEventUrl={ manageEventUrl }
							labels={ labels }
						/>
					) ) }
					{ moreControl }
				</div>
			) }
			{ showMoreDialog && (
				<Modal
					title={ fullDate }
					onRequestClose={ () => setOpenedFor( null ) }
					className="fair-events-calendar-more-modal"
					style={ { maxWidth: '560px', width: '100%' } }
				>
					<div className="fair-events-calendar-more-events">
						{ hiddenEvents.map( ( event, index ) => (
							<EventRow
								key={ index }
								event={ event }
								manageEventUrl={ manageEventUrl }
								labels={ labels }
							/>
						) ) }
					</div>
				</Modal>
			) }
		</div>
	);
}
