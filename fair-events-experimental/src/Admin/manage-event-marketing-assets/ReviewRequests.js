/**
 * Marketing feedback requests - Manage Event Marketing tab (#2631,
 * revision-scoped since #2733)
 *
 * Organizers ask event team members for feedback on exact revisions of the
 * date's deliverables: single images, ordered frames and videos with their
 * stills. The request card (form, links shown once, replace and revoke) is
 * shared; this module gives it the wording and the revisions. Feedback is
 * shown on each revision of the Marketing tab's deliverable cards.
 *
 * @package FairEventsExperimental
 */

import { useCallback, useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import ReviewRequestsCard from '../components/ReviewRequestsCard.js';
import { reviewableRevisions, reviewsPath } from './reviewsModel.js';

/**
 * A revision as organizers recognize it: the deliverable, the alternative
 * when there are several, and the revision number.
 *
 * @param {Object} deliverable Deliverable.
 * @param {Object} alternative Alternative.
 * @param {number} index       Alternative position, from 0.
 * @param {Object} revision    Revision.
 * @return {string} Label.
 */
export const revisionName = ( deliverable, alternative, index, revision ) => {
	const name =
		deliverable.label?.trim() ||
		__( '(no name)', 'fair-events-experimental' );
	const several = ( deliverable.alternatives || [] ).length > 1;
	const alternativeName =
		alternative.label?.trim() ||
		( several
			? sprintf(
					/* translators: %d: alternative number */
					__( 'Alternative %d', 'fair-events-experimental' ),
					index + 1
				)
			: '' );
	return alternativeName
		? sprintf(
				/* translators: 1: deliverable name, 2: alternative name, 3: revision number */
				__( '%1$s – %2$s, revision %3$d', 'fair-events-experimental' ),
				name,
				alternativeName,
				revision.number
			)
		: sprintf(
				/* translators: 1: deliverable name, 2: revision number */
				__( '%1$s, revision %2$d', 'fair-events-experimental' ),
				name,
				revision.number
			);
};

/**
 * Load a date's requests.
 *
 * @param {number}  eventDateId Event date ID.
 * @param {boolean} enabled     Whether review is available.
 * @return {Object} `{ data, loading, error, reload }`.
 */
export function useMarketingReviews( eventDateId, enabled ) {
	const [ data, setData ] = useState( null );
	const [ loading, setLoading ] = useState( enabled );
	const [ error, setError ] = useState( null );
	const [ key, setKey ] = useState( 0 );

	useEffect( () => {
		if ( ! enabled ) {
			return undefined;
		}
		let cancelled = false;
		setLoading( true );
		setError( null );
		apiFetch( { path: reviewsPath( eventDateId ) } )
			.then( ( loaded ) => {
				if ( ! cancelled ) {
					setData( loaded );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setError(
						err?.message ||
							__(
								'The feedback requests could not be loaded.',
								'fair-events-experimental'
							)
					);
				}
			} )
			.finally( () => {
				if ( ! cancelled ) {
					setLoading( false );
				}
			} );
		return () => {
			cancelled = true;
		};
	}, [ eventDateId, enabled, key ] );

	const reload = useCallback( () => setKey( ( k ) => k + 1 ), [] );

	return { data, loading, error, reload };
}

/**
 * Requests of a date, with each recipient's link state and actions.
 *
 * @param {Object}   props              Props.
 * @param {number}   props.eventDateId  Event date ID.
 * @param {Object}   props.options      Marketing tab options.
 * @param {Object[]} props.deliverables The date's deliverables.
 * @param {Object}   props.reviews      useMarketingReviews() result.
 * @return {JSX.Element} Card.
 */
export default function ReviewRequests( {
	eventDateId,
	options,
	deliverables,
	reviews,
} ) {
	const { data, loading, error, reload } = reviews;
	const { items, names } = reviewableRevisions( deliverables, revisionName );

	const config = {
		requestsPath: reviewsPath( eventDateId ),
		items,
		names,
		team: options.team?.members || [],
		copy: {
			title: __( 'Feedback requests', 'fair-events-experimental' ),
			description: __(
				'Ask team members for feedback on exact revisions: images, frames, videos and stills. They can view and download the files, approve or reject each revision, and write comments. Only organizers see the answers.',
				'fair-events-experimental'
			),
			teamHint: __(
				'Team members whose WordPress account is linked in Team members can also review the latest revision of everything on this date while signed in.',
				'fair-events-experimental'
			),
			legend: __(
				'Revisions (the latest of each alternative)',
				'fair-events-experimental'
			),
			noItems: __(
				'This date has no deliverables yet.',
				'fair-events-experimental'
			),
			selectBlocker: __(
				'Select at least one revision.',
				'fair-events-experimental'
			),
			modalIntro: __(
				'Each selected team member gets a personal link. With it they can view and download only the selected revisions and leave feedback, without a WordPress account.',
				'fair-events-experimental'
			),
			deletedItem: __( '(deleted revision)', 'fair-events-experimental' ),
			requestedItems: ( labels ) =>
				sprintf(
					/* translators: %s: comma-separated revisions */
					_n(
						'Revision: %s',
						'Revisions: %s',
						labels.length,
						'fair-events-experimental'
					),
					labels.join( ', ' ) ||
						__(
							'(every revision was deleted)',
							'fair-events-experimental'
						)
				),
			replaceBody: __(
				'%s gets a new link to the same revisions. Their current link stops working. The feedback they already sent stays.',
				'fair-events-experimental'
			),
		},
	};

	return (
		<ReviewRequestsCard
			config={ config }
			data={ data }
			loading={ loading }
			error={ error }
			reload={ reload }
		/>
	);
}

/**
 * The count of approvals and of rejections, each its own translatable
 * phrase, e.g. "2 approvals" and "1 rejection".
 *
 * @param {Object} counts `{ approve, reject }`.
 * @return {string[]} Phrases.
 */
export function verdictSummary( counts ) {
	return [
		sprintf(
			/* translators: %d: number of approvals */
			_n(
				'%d approval',
				'%d approvals',
				counts.approve,
				'fair-events-experimental'
			),
			counts.approve
		),
		sprintf(
			/* translators: %d: number of rejections */
			_n(
				'%d rejection',
				'%d rejections',
				counts.reject,
				'fair-events-experimental'
			),
			counts.reject
		),
	];
}
