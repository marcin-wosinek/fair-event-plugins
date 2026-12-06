/**
 * Calendar Header Component
 *
 * Month/year title with Previous, Today, Next and an optional Add event button.
 * With `groupNavigation`, the month controls sit beside the title as one
 * secondary group, and Today is disabled while the current month is shown.
 *
 * @package FairEventsShared
 */

import { Button } from '@wordpress/components';
import { formatMonthLabel } from '../dateTime.js';

/**
 * Whether `date` falls in the month containing today.
 *
 * @param {Date} date Displayed month.
 * @return {boolean} True for the current month.
 */
function isCurrentMonth( date ) {
	const today = new Date();
	return (
		date.getFullYear() === today.getFullYear() &&
		date.getMonth() === today.getMonth()
	);
}

export default function CalendarHeader( {
	currentDate,
	onPrevMonth,
	onNextMonth,
	onToday,
	onAddEvent,
	groupNavigation = false,
	labels,
	locale,
} ) {
	// Disabled but still focusable, so keyboard users can find it and its
	// state is announced.
	const isTodayDisabled = groupNavigation && isCurrentMonth( currentDate );

	return (
		<div
			className={
				groupNavigation
					? 'fair-events-calendar-header is-nav-grouped'
					: 'fair-events-calendar-header'
			}
		>
			<h2 className="fair-events-calendar-title">
				{ formatMonthLabel( currentDate, locale ) }
			</h2>
			<div className="fair-events-calendar-nav">
				<Button variant="secondary" onClick={ onPrevMonth }>
					{ labels.previous }
				</Button>
				<Button
					variant={ groupNavigation ? 'secondary' : 'primary' }
					onClick={ onToday }
					disabled={ isTodayDisabled }
					accessibleWhenDisabled
				>
					{ labels.today }
				</Button>
				<Button variant="secondary" onClick={ onNextMonth }>
					{ labels.next }
				</Button>
				{ onAddEvent && (
					<Button variant="primary" onClick={ onAddEvent }>
						{ labels.addEvent }
					</Button>
				) }
			</div>
		</div>
	);
}
