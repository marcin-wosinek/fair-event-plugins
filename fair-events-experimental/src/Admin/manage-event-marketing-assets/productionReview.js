/**
 * Marketing tab - review links for production videos and stills (#2633)
 *
 * Wording and items of the shared review request card for the production
 * workflow, which keeps reviewing the date's production assets.
 *
 * @package FairEventsExperimental
 */

import { __, sprintf } from '@wordpress/i18n';

/**
 * The assets a production review request can include, as the request
 * card lists them.
 *
 * @param {Object[]} assets Production assets of the date.
 * @return {Object[]} `{ id, label, thumb }`.
 */
export const productionReviewItems = ( assets ) =>
	( assets || [] ).map( ( asset ) => ( {
		id: asset.id,
		label: asset.title,
		thumb: asset.image?.available ? asset.image.url : null,
	} ) );

/**
 * Wording of the review request card for production.
 *
 * @return {Object} Copy.
 */
export const productionReviewCopy = () => ( {
	title: __( 'Video and still feedback', 'fair-events-experimental' ),
	description: __(
		'Send teammates a personal link to the videos and stills you select. They can play and download them, approve or reject each one and leave written feedback without a WordPress account. Copy each link and send it yourself.',
		'fair-events-experimental'
	),
	teamHint: __(
		'Team members whose WordPress account is linked in Team members can also review every video and still of this date while signed in.',
		'fair-events-experimental'
	),
	legend: __( 'Production assets', 'fair-events-experimental' ),
	noItems: __(
		'Add a video or a still before asking for feedback.',
		'fair-events-experimental'
	),
	selectBlocker: __(
		'Select at least one video or still.',
		'fair-events-experimental'
	),
	modalIntro: __(
		'Each selected team member gets a personal link. With it they can play and download only the selected assets and leave feedback, without a WordPress account.',
		'fair-events-experimental'
	),
	deletedItem: __( '(removed asset)', 'fair-events-experimental' ),
	requestedItems: ( labels ) =>
		sprintf(
			/* translators: %s: comma-separated production assets */
			__( 'Assets: %s', 'fair-events-experimental' ),
			labels.join( ', ' ) ||
				__( '(every asset was removed)', 'fair-events-experimental' )
		),
	replaceBody: __(
		'%s gets a new link to the same assets. Their current link stops working. The feedback they already sent stays.',
		'fair-events-experimental'
	),
} );
