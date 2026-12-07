/**
 * Draft state of an "A la carta" ticket in the Manage Event ticket editor.
 *
 * The saved configuration names tickets, activities and sale periods by
 * stored ID; the draft names activities by their editor key and periods by
 * `periodKey()` so a ticket, activity or period that is not saved yet can
 * take part. A blank activity price means the activity is unavailable in that
 * period; zero means free.
 */

export const KIND_A_LA_CARTA = 'a_la_carta';

export const isALaCarta = ( type ) => type?.kind === KIND_A_LA_CARTA;

/**
 * Key of a sale period: its stored ID, or its position while unsaved.
 *
 * @param {Object} period Sale period.
 * @param {number} index  Position in the list.
 * @return {string} Period key.
 */
export const periodKey = ( period, index ) =>
	period && period.id ? String( period.id ) : `new-${ index }`;

export const activityPriceKey = ( optionKey, periodKeyValue ) =>
	`${ optionKey }|${ periodKeyValue }`;

/**
 * Add the offered activities and activity prices of a response to its ticket
 * types, as `offered_keys` and `activity_prices_map`.
 *
 * @param {Array}  ticketTypes  Ticket types of the response.
 * @param {Object} response     Tickets response.
 * @param {Object} optionKeyById Editor key of each loaded activity, by ID.
 * @return {Array} Ticket types with their draft configuration.
 */
export const withALaCartaDraft = ( ticketTypes, response, optionKeyById ) =>
	ticketTypes.map( ( type ) => {
		if ( ! isALaCarta( type ) ) {
			return type;
		}
		const offeredKeys = ( response.ticket_type_activities || [] )
			.filter( ( row ) => row.ticket_type_id === type.id )
			.map( ( row ) => optionKeyById[ row.ticket_option_id ] )
			.filter( Boolean );
		const pricesMap = {};
		( response.activity_prices || [] )
			.filter( ( row ) => row.ticket_type_id === type.id )
			.forEach( ( row ) => {
				const optionKey = optionKeyById[ row.ticket_option_id ];
				if ( optionKey ) {
					pricesMap[
						activityPriceKey(
							optionKey,
							String( row.sale_period_id )
						)
					] = String( row.price );
				}
			} );
		return {
			...type,
			offered_keys: offeredKeys,
			activity_prices_map: pricesMap,
		};
	} );

/**
 * Remove the draft-only fields before a ticket type is sent.
 *
 * @param {Object} type Ticket type draft.
 * @return {Object} Ticket type as the server stores it.
 */
export const withoutALaCartaDraft = ( type ) => {
	const {
		offered_keys: _offered,
		activity_prices_map: _prices,
		...rest
	} = type;
	return rest;
};

/**
 * The offered activities and activity prices of every A la carta ticket, as
 * rows that name their records by position in the saved lists. Activities and
 * periods that no longer exist, and blank prices, are left out.
 *
 * @param {Array} ticketTypes Ticket type drafts.
 * @param {Array} options     Activity drafts (each with `client_key`).
 * @param {Array} salePeriods Sale period drafts.
 * @return {{ticket_type_activities: Array, activity_prices: Array}} Rows.
 */
export const serializeALaCarta = ( ticketTypes, options, salePeriods ) => {
	const activities = [];
	const prices = [];
	ticketTypes.forEach( ( type, typeIndex ) => {
		if ( ! isALaCarta( type ) ) {
			return;
		}
		const offered = new Set( type.offered_keys || [] );
		options.forEach( ( option, optionIndex ) => {
			if ( ! offered.has( option.client_key ) ) {
				return;
			}
			activities.push( {
				ticket_type_index: typeIndex,
				option_index: optionIndex,
			} );
			salePeriods.forEach( ( period, periodIndex ) => {
				const raw =
					type.activity_prices_map?.[
						activityPriceKey(
							option.client_key,
							periodKey( period, periodIndex )
						)
					];
				if ( raw === undefined || raw === null || raw === '' ) {
					return;
				}
				prices.push( {
					ticket_type_index: typeIndex,
					option_index: optionIndex,
					sale_period_index: periodIndex,
					price: Number.parseFloat( raw ) || 0,
				} );
			} );
		} );
	} );
	return { ticket_type_activities: activities, activity_prices: prices };
};

/**
 * Number of offered activities that still exist, for the minimum rule.
 *
 * @param {Object} type    Ticket type draft.
 * @param {Array}  options Activity drafts.
 * @return {number} Count.
 */
export const offeredCount = ( type, options ) => {
	const offered = new Set( type.offered_keys || [] );
	return options.filter( ( option ) => offered.has( option.client_key ) )
		.length;
};
