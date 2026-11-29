/**
 * Event Row Component
 *
 * One event entry: the title (linked to management or its destination, or
 * read-only), its categories, and an optional destination button. Day cells
 * and the hidden-events dialog render the same rows.
 *
 * @package FairEventsShared
 */

import {
	getEventLinkType,
	getLinkTypeIcon,
	getEventUrl,
} from './eventLinks.js';
import { decodeEntityText } from '../event-utils.js';

/**
 * Title shown for an event, falling back to the consumer's translated label
 * so an untitled event never renders as a blank pill. Stored entities are
 * decoded once (#2300); the result renders as text and in `title`.
 *
 * @param {string|undefined} title    Event title.
 * @param {string}           untitled Fallback label.
 * @return {string} Display title.
 */
function getDisplayTitle( title, untitled ) {
	const decoded = decodeEntityText( title ).trim();
	return decoded ? decoded : untitled;
}

export default function EventRow( { event, manageEventUrl, labels } ) {
	const linkType = getEventLinkType( event );
	const linkTypeIcon = getLinkTypeIcon( linkType );
	const categoryNames = event.categories?.map( ( c ) => c.name ) || [];
	const displayTitle = getDisplayTitle( event.title, labels.untitled );
	const tooltip = categoryNames.length
		? `${ displayTitle }\n${ categoryNames.join( ', ' ) }`
		: displayTitle;
	const eventUrl = getEventUrl( event, manageEventUrl );
	const content = (
		<>
			<span
				className={ `dashicons ${ linkTypeIcon } fair-events-calendar-event-icon` }
			/>
			{ displayTitle }
			{ categoryNames.length > 0 && (
				<span className="fair-events-calendar-event-categories">
					{ categoryNames.join( ', ' ) }
				</span>
			) }
		</>
	);

	return (
		<div
			className={ `fair-events-calendar-event-row link-type-${ linkType }` }
		>
			{ eventUrl ? (
				<a
					href={ eventUrl }
					className="fair-events-calendar-event"
					title={ tooltip }
				>
					{ content }
				</a>
			) : (
				<span
					className="fair-events-calendar-event fair-events-calendar-event-readonly"
					title={ tooltip }
				>
					{ content }
				</span>
			) }
			{ event.url && (
				<a
					href={ event.url }
					className="fair-events-calendar-destination-link"
					title={ labels.openDestination }
					target={ linkType === 'external' ? '_blank' : undefined }
					rel={
						linkType === 'external'
							? 'noopener noreferrer'
							: undefined
					}
					onClick={ ( e ) => e.stopPropagation() }
				>
					<span className="dashicons dashicons-external" />
				</a>
			) }
		</div>
	);
}
