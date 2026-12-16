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
import { reviewableRevisions } from './reviewsModel.js';
import { eventDateOwner, isOccasion } from './owner.js';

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
 * Load an owner's requests.
 *
 * @param {Object|number} owner   Owner (see owner.js), or an event date ID.
 * @param {boolean}       enabled Whether review is available.
 * @return {Object} `{ data, loading, error, reload }`.
 */
export function useMarketingReviews( owner, enabled ) {
	const path = ( 'object' === typeof owner ? owner : eventDateOwner( owner ) )
		.paths.reviews;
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
		apiFetch( { path } )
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
	}, [ path, enabled, key ] );

	const reload = useCallback( () => setKey( ( k ) => k + 1 ), [] );

	return { data, loading, error, reload };
}

/**
 * Requests of a date, with each recipient's link state and actions.
 *
 * @param {Object}   props              Props.
 * @param {number}   props.eventDateId  Event date ID, when `owner` is not given.
 * @param {Object}   props.owner        Owner (see owner.js).
 * @param {Object}   props.options      Marketing tab options.
 * @param {Object[]} props.deliverables The date's deliverables.
 * @param {Object}   props.reviews      useMarketingReviews() result.
 * @return {JSX.Element} Card.
 */
export default function ReviewRequests( {
	eventDateId,
	owner = eventDateOwner( eventDateId ),
	options,
	deliverables,
	reviews,
} ) {
	const { data, loading, error, reload } = reviews;
	const { items, names } = reviewableRevisions( deliverables, revisionName );

	const occasion = isOccasion( owner );
	const config = {
		requestsPath: owner.paths.reviews,
		items,
		names,
		team: options.team?.members || [],

		copy: occasion
			? occasionCopy()
			: {
					title: __(
						'Feedback requests',
						'fair-events-experimental'
					),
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
					deletedItem: __(
						'(deleted revision)',
						'fair-events-experimental'
					),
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
 * Wording of an occasion's requests (#2745): reviewers are assigned team
 * members, each with a personal link (#2805); those with a linked account
 * can also review signed in.
 *
 * @return {Object} Card copy.
 */
function occasionCopy() {
	return {
		title: __( 'Feedback requests', 'fair-events-experimental' ),
		description: __(
			'Ask team members assigned to this occasion for feedback on exact revisions: images, frames, videos and stills. They can view and download the files, approve or reject each revision, and write comments. Only organizers see the answers.',
			'fair-events-experimental'
		),
		teamHint: __(
			'Requested team members whose WordPress account is linked in Team members can also review the revisions of their requests on the review page while signed in.',
			'fair-events-experimental'
		),
		legend: __(
			'Revisions (the latest of each alternative)',
			'fair-events-experimental'
		),
		noItems: __(
			'This occasion has no deliverables yet.',
			'fair-events-experimental'
		),
		noTeam: __(
			'No team members are assigned to this occasion yet. Assign them in the occasion’s team.',
			'fair-events-experimental'
		),
		selectBlocker: __(
			'Select at least one revision.',
			'fair-events-experimental'
		),
		modalIntro: __(
			'Each selected team member gets a personal link. With it they can view and download only the selected revisions and leave feedback, without a WordPress account. The link stops working if they are removed from the occasion.',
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
		/* translators: %s: team member name */
		replaceBody: __(
			'%s gets a new link to the same revisions. Any earlier link stops working. The feedback they already sent stays.',
			'fair-events-experimental'
		),
		/* translators: %s: team member name */
		revokedNotice: __(
			'The link for %s no longer works, and they can no longer review this request while signed in. Their feedback stays.',
			'fair-events-experimental'
		),
		/* translators: %s: team member name */
		revokeBody: __(
			'%s’s link stops working right away and cannot be turned back on, and they can no longer review this request while signed in. The feedback they already sent stays. Files they already downloaded, or file links they copied, keep working.',
			'fair-events-experimental'
		),
	};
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
