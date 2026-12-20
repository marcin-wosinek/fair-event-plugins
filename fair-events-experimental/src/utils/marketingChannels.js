/**
 * Words about publishing Ready to publish items (#2746), for the organizer
 * screens and the assignee's task page. Keep the channels in step with
 * `MarketingPublications::CHANNELS`.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * The channels with their names, in display order.
 *
 * @return {Array<{value: string, label: string}>} Options.
 */
export const channelOptions = () => [
	{
		value: 'instagram-post',
		label: __( 'Instagram post', 'fair-events-experimental' ),
	},
	{
		value: 'instagram-story',
		label: __( 'Instagram story', 'fair-events-experimental' ),
	},
	{
		value: 'whatsapp-status',
		label: __( 'WhatsApp Status', 'fair-events-experimental' ),
	},
	{
		value: 'whatsapp-group',
		label: __( 'WhatsApp group', 'fair-events-experimental' ),
	},
	{
		value: 'other',
		label: __( 'Somewhere else', 'fair-events-experimental' ),
	},
];

/**
 * Name of a channel.
 *
 * @param {string} channel Channel.
 * @return {string} Name.
 */
export const channelName = ( channel ) =>
	channelOptions().find( ( option ) => option.value === channel )?.label ||
	channel;

/**
 * "N not published yet".
 *
 * @param {number} count Ready items without a publication record.
 * @return {string} Text.
 */
export const unpublishedText = ( count ) =>
	sprintf(
		/* translators: %d: number of ready items not published yet */
		_n(
			'%d not published yet',
			'%d not published yet',
			count,
			'fair-events-experimental'
		),
		count
	);
