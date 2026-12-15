/**
 * Who owns marketing work: an event date (#2733) or a marketing occasion
 * (#2745). The workflow components read every REST path from the owner,
 * so both use the same editor, cards, review requests and image brief.
 *
 * @package FairEventsExperimental
 */

export const OWNER_EVENT_DATE = 'event_date';
export const OWNER_OCCASION = 'occasion';

/**
 * An event date as an owner.
 *
 * @param {number} eventDateId Event date ID.
 * @return {Object} `{ type, id, paths }`.
 */
export function eventDateOwner( eventDateId ) {
	return {
		type: OWNER_EVENT_DATE,
		id: eventDateId,
		paths: {
			deliverables: `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`,
			options: `/fair-events/v1/event-dates/${ eventDateId }/marketing-assets/options`,
			sources: `/fair-events/v1/event-dates/${ eventDateId }/marketing-assets/sources`,
			imageBrief: `/fair-events-experimental/v1/event-dates/${ eventDateId }/image-brief`,
			reviews: `/fair-events/v1/event-dates/${ eventDateId }/marketing-reviews`,
		},
	};
}

/**
 * A marketing occasion as an owner.
 *
 * @param {number} occasionId Occasion ID.
 * @return {Object} `{ type, id, paths }`.
 */
export function occasionOwner( occasionId ) {
	return {
		type: OWNER_OCCASION,
		id: occasionId,
		paths: {
			deliverables: `/fair-events/v1/marketing-occasions/${ occasionId }/marketing-deliverables`,
			options: `/fair-events/v1/marketing-occasions/${ occasionId }/marketing-deliverables/options`,
			sources: `/fair-events/v1/marketing-occasions/${ occasionId }/marketing-deliverables/sources`,
			imageBrief: `/fair-events-experimental/v1/marketing-occasions/${ occasionId }/image-brief`,
			reviews: `/fair-events/v1/marketing-occasions/${ occasionId }/marketing-reviews`,
		},
	};
}

/**
 * Whether an owner is an occasion.
 *
 * @param {Object} owner Owner.
 * @return {boolean} True for an occasion.
 */
export const isOccasion = ( owner ) => OWNER_OCCASION === owner?.type;
