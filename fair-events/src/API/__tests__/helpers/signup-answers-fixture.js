import {
	createTicketedEvent,
	requestSender,
} from '../../../../../e2e/support/ticketed-event';

/**
 * Read the companion plugin state and seed a linked event for answer tests.
 *
 * @param {Object} api               Playwright request context.
 * @param {Object} headers           Administrator request headers.
 * @param {Object} options
 * @param {string} options.title     Event title.
 * @param {string} options.startDate Event start date.
 * @param {Object} options.track     Tracker for cleanup, including partial setup.
 * @return {Promise<Object>} Event date ID and companion plugin flags.
 */
export async function createSignupAnswersEvent(
	api,
	headers,
	{ title, startDate, track }
) {
	const res = await api.get( '/wp-json/wp/v2/plugins', { headers } );
	const plugins = res.ok() ? await res.json() : [];
	const active = ( slug ) =>
		plugins.some(
			( plugin ) =>
				plugin.plugin?.includes( slug ) && plugin.status === 'active'
		);
	const { eventDateId } = await createTicketedEvent(
		requestSender( api, headers ),
		{
			title,
			date: { start_date: startDate },
			tickets: false,
			track,
		}
	);

	return {
		eventDateId,
		fairFormActive: active( 'fair-form' ),
		fairAudienceActive: active( 'fair-audience' ),
	};
}
