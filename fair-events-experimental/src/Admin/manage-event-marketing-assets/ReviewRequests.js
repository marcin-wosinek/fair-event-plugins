/**
 * Marketing design review - Manage Event Marketing tab (#2631)
 *
 * Organizers ask event team members for feedback on selected asset
 * versions. The request card (form, links shown once, replace and revoke)
 * is shared with the Production tab; this module gives it the marketing
 * wording and versions. Feedback is shown beside each asset version (see
 * AssetFeedback).
 *
 * @package FairEventsExperimental
 */

import { useCallback, useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import ReviewRequestsCard, { when } from '../components/ReviewRequestsCard.js';
import { personName, reviewsPath, verdictCounts } from './reviewsModel.js';

const ASSETS_PER_PAGE = 100;

const assetName = ( asset ) =>
	asset?.label?.trim() || __( '(no use case)', 'fair-events-experimental' );

const assetFile = ( asset ) =>
	asset?.image?.filename || asset?.image?.title || asset?.source?.filename;

/**
 * An asset version as organizers recognize it: use case and file name.
 *
 * @param {Object|undefined} asset Asset.
 * @return {string} Label.
 */
export const versionLabel = ( asset ) => {
	if ( ! asset ) {
		return __( '(deleted asset)', 'fair-events-experimental' );
	}
	const file = assetFile( asset );
	return file
		? sprintf(
				/* translators: 1: asset use case, 2: file name */
				__( '%1$s (%2$s)', 'fair-events-experimental' ),
				assetName( asset ),
				file
			)
		: assetName( asset );
};

/**
 * Load a date's requests and feedback, and every asset of the date to
 * name the versions they refer to.
 *
 * @param {number}  eventDateId Event date ID.
 * @param {boolean} enabled     Whether design review is available.
 * @return {Object} `{ data, assets, loading, error, reload }`.
 */
export function useMarketingReviews( eventDateId, enabled ) {
	const [ data, setData ] = useState( null );
	const [ assets, setAssets ] = useState( [] );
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
		const loadAssets = async () => {
			const all = [];
			for ( let page = 1; ; page++ ) {
				const list = await apiFetch( {
					path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-assets?per_page=${ ASSETS_PER_PAGE }&page=${ page }`,
				} );
				all.push( ...( list.items || [] ) );
				if ( page >= ( list.total_pages || 1 ) ) {
					return all;
				}
			}
		};
		Promise.all( [
			apiFetch( { path: reviewsPath( eventDateId ) } ),
			loadAssets(),
		] )
			.then( ( [ loaded, list ] ) => {
				if ( ! cancelled ) {
					setData( loaded );
					setAssets( list );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setError(
						err?.message ||
							__(
								'The feedback could not be loaded.',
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

	return { data, assets, loading, error, reload };
}

/**
 * Requests of a date, with each recipient's link state and actions.
 *
 * @param {Object} props             Props.
 * @param {number} props.eventDateId Event date ID.
 * @param {Object} props.options     Marketing tab options.
 * @param {Object} props.reviews     useMarketingReviews() result.
 * @return {JSX.Element} Card.
 */
export default function ReviewRequests( { eventDateId, options, reviews } ) {
	const { data, assets, loading, error, reload } = reviews;

	const config = {
		requestsPath: reviewsPath( eventDateId ),
		items: assets.map( ( asset ) => ( {
			id: asset.id,
			label: versionLabel( asset ),
			thumb: asset.image?.available ? asset.image.url : null,
		} ) ),
		team: options.team?.members || [],
		copy: {
			title: __( 'Design feedback', 'fair-events-experimental' ),
			description: __(
				'Ask team members for feedback on selected versions. They can download the files, approve or reject each one, and write comments. Only organizers see the answers.',
				'fair-events-experimental'
			),
			teamHint: __(
				'Team members whose WordPress account is linked in Team members can also review every asset of this date while signed in.',
				'fair-events-experimental'
			),
			legend: __( 'Asset versions', 'fair-events-experimental' ),
			noItems: __(
				'This date has no assets yet.',
				'fair-events-experimental'
			),
			selectBlocker: __(
				'Select at least one asset version.',
				'fair-events-experimental'
			),
			modalIntro: __(
				'Each selected team member gets a personal link. With it they can view and download only the selected versions and leave feedback, without a WordPress account.',
				'fair-events-experimental'
			),
			deletedItem: __( '(deleted asset)', 'fair-events-experimental' ),
			requestedItems: ( labels ) =>
				sprintf(
					/* translators: %s: comma-separated asset versions */
					_n(
						'Version: %s',
						'Versions: %s',
						labels.length,
						'fair-events-experimental'
					),
					labels.join( ', ' ) ||
						__(
							'(every version was deleted)',
							'fair-events-experimental'
						)
				),
			replaceBody: __(
				'%s gets a new link to the same versions. Their current link stops working. The feedback they already sent stays.',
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
 * Feedback on one asset version, for its card: the count of approvals and
 * rejections, each reviewer's verdict by name, and the comments. Stored
 * reactions predate the wording (#2744): `love` is shown as Approve and
 * `dislike` as Reject.
 *
 * @param {Object} props          Props.
 * @param {Object} props.feedback `{ comments, reactions }`.
 * @return {JSX.Element|null} Feedback list.
 */
export function AssetFeedback( { feedback } ) {
	if (
		! feedback ||
		( feedback.comments.length === 0 && feedback.reactions.length === 0 )
	) {
		return null;
	}
	const verdictText = {
		love: __( 'Approve', 'fair-events-experimental' ),
		dislike: __( 'Reject', 'fair-events-experimental' ),
	};
	const counts = verdictCounts( feedback.reactions );
	return (
		<div className="fair-events-marketing-feedback">
			<h4>{ __( 'Feedback', 'fair-events-experimental' ) }</h4>
			{ feedback.reactions.length > 0 && (
				<p className="fair-events-marketing-verdict-counts">
					{ verdictSummary( counts ).map( ( text ) => (
						<span key={ text }>{ text }</span>
					) ) }
				</p>
			) }
			<ul>
				{ feedback.reactions.map( ( reaction ) => (
					<li key={ `r-${ reaction.member_id }` }>
						{ sprintf(
							/* translators: 1: team member name, 2: verdict, "Approve" or "Reject" */
							__( '%1$s: %2$s', 'fair-events-experimental' ),
							personName( reaction.member ),
							verdictText[ reaction.reaction ] ||
								reaction.reaction
						) }
					</li>
				) ) }
				{ feedback.comments.map( ( comment ) => (
					<li key={ `c-${ comment.id }` }>
						<strong>{ personName( comment.member ) }</strong>{ ' ' }
						<span className="fair-events-marketing-hint">
							{ when( comment.created_at ) }
						</span>
						<p className="fair-events-marketing-feedback-body">
							{ comment.body }
						</p>
					</li>
				) ) }
			</ul>
		</div>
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
