/**
 * Marketing design review - Manage Event Marketing tab (#2631)
 *
 * Organizers ask event team members for feedback on selected asset
 * versions. Each recipient gets a personal link, shown once when it is
 * created; a lost link is replaced, which closes the old one. Feedback is
 * shown beside each asset version (see AssetFeedback).
 *
 * @package FairEventsExperimental
 */

import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CheckboxControl,
	Modal,
	Notice,
	Spinner,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';
import apiFetch from '@wordpress/api-fetch';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import CopyUrlButton from '../components/CopyUrlButton.js';
import {
	personName,
	requestBlocker,
	reviewsPath,
	toggleId,
} from './reviewsModel.js';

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

const when = ( iso ) =>
	dateI18n(
		getSettings().formats.datetime,
		iso,
		getSettings().timezone.string || undefined
	);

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
 * Dialog that creates a request: select versions and team members, then
 * copy each person's link.
 *
 * @param {Object}   props             Props.
 * @param {number}   props.eventDateId Event date ID.
 * @param {Object[]} props.assets      Every asset of the date.
 * @param {Object[]} props.team        Team members `{ id, name, surname }`.
 * @param {Function} props.onCreated   Called after a request was created.
 * @param {Function} props.onClose     Called when the dialog closes.
 * @return {JSX.Element} Dialog.
 */
function RequestModal( { eventDateId, assets, team, onCreated, onClose } ) {
	const [ assetIds, setAssetIds ] = useState( [] );
	const [ memberIds, setMemberIds ] = useState( [] );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ links, setLinks ] = useState( null );
	const inFlight = useRef( false );

	const blocker = requestBlocker(
		{ assetIds, memberIds },
		{
			assets: __(
				'Select at least one asset version.',
				'fair-events-experimental'
			),
			members: __(
				'Select at least one team member.',
				'fair-events-experimental'
			),
		}
	);

	const submit = async () => {
		if ( inFlight.current || blocker ) {
			return;
		}
		inFlight.current = true;
		setBusy( true );
		setError( null );
		try {
			const result = await apiFetch( {
				path: reviewsPath( eventDateId ),
				method: 'POST',
				data: { asset_ids: assetIds, member_ids: memberIds },
			} );
			setLinks( result.links );
			onCreated();
		} catch ( err ) {
			setError(
				err?.message ||
					__(
						'The request could not be created. Your selection is kept — try again.',
						'fair-events-experimental'
					)
			);
		} finally {
			inFlight.current = false;
			setBusy( false );
		}
	};

	const close = () => {
		if ( ! busy ) {
			onClose();
		}
	};

	return (
		<Modal
			title={ __( 'Request feedback', 'fair-events-experimental' ) }
			onRequestClose={ close }
			isDismissible={ ! busy }
			shouldCloseOnEsc={ ! busy }
			shouldCloseOnClickOutside={ false }
			className="fair-events-marketing-review-modal"
			style={ { maxWidth: '640px', width: '100%' } }
		>
			{ links ? (
				<VStack spacing={ 3 }>
					<Notice status="success" isDismissible={ false }>
						{ __(
							'Request created. Copy each person’s link now and send it to them: links are shown only once. A lost link can be replaced.',
							'fair-events-experimental'
						) }
					</Notice>
					<ul className="fair-events-marketing-review-links">
						{ links.map( ( link ) => (
							<li key={ link.invitation_id }>
								<span>{ personName( link.member ) }</span>
								<CopyUrlButton
									url={ link.url }
									label={ sprintf(
										/* translators: %s: team member name */
										__(
											'Copy link for %s',
											'fair-events-experimental'
										),
										personName( link.member )
									) }
								/>
							</li>
						) ) }
					</ul>
					<div className="fair-events-marketing-buttons">
						<Button variant="primary" onClick={ onClose }>
							{ __( 'Done', 'fair-events-experimental' ) }
						</Button>
					</div>
				</VStack>
			) : (
				<VStack spacing={ 3 }>
					<p>
						{ __(
							'Each selected team member gets a personal link. With it they can view and download only the selected versions and leave feedback, without a WordPress account.',
							'fair-events-experimental'
						) }
					</p>
					<fieldset className="fair-events-marketing-fieldset">
						<legend>
							{ __(
								'Asset versions',
								'fair-events-experimental'
							) }
						</legend>
						{ assets.length === 0 && (
							<p className="fair-events-marketing-hint">
								{ __(
									'This date has no assets yet.',
									'fair-events-experimental'
								) }
							</p>
						) }
						<ul className="fair-events-marketing-review-choices">
							{ assets.map( ( asset ) => (
								<li key={ asset.id }>
									{ asset.image?.available &&
										asset.image.url && (
											<img
												className="fair-events-marketing-review-thumb"
												src={ asset.image.url }
												alt=""
											/>
										) }
									<CheckboxControl
										label={ versionLabel( asset ) }
										checked={ assetIds.includes(
											asset.id
										) }
										onChange={ ( checked ) =>
											setAssetIds( ( ids ) =>
												toggleId(
													ids,
													asset.id,
													checked
												)
											)
										}
										disabled={ busy }
										__nextHasNoMarginBottom
									/>
								</li>
							) ) }
						</ul>
					</fieldset>
					<fieldset className="fair-events-marketing-fieldset">
						<legend>
							{ __( 'Team members', 'fair-events-experimental' ) }
						</legend>
						{ team.length === 0 && (
							<p className="fair-events-marketing-hint">
								{ __(
									'This event has no team members yet. Add them in the Team section of this event.',
									'fair-events-experimental'
								) }
							</p>
						) }
						<ul className="fair-events-marketing-review-choices">
							{ team.map( ( member ) => (
								<li key={ member.id }>
									<CheckboxControl
										label={ personName( member ) }
										checked={ memberIds.includes(
											member.id
										) }
										onChange={ ( checked ) =>
											setMemberIds( ( ids ) =>
												toggleId(
													ids,
													member.id,
													checked
												)
											)
										}
										disabled={ busy }
										__nextHasNoMarginBottom
									/>
								</li>
							) ) }
						</ul>
					</fieldset>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }
					{ blocker && (
						<p className="fair-events-marketing-hint">
							{ blocker }
						</p>
					) }
					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ submit }
							isBusy={ busy }
							disabled={ busy || !! blocker }
							accessibleWhenDisabled
						>
							{ busy
								? __(
										'Creating links…',
										'fair-events-experimental'
									)
								: __(
										'Create links',
										'fair-events-experimental'
									) }
						</Button>
						<Button
							variant="tertiary"
							onClick={ close }
							disabled={ busy }
						>
							{ __( 'Cancel', 'fair-events-experimental' ) }
						</Button>
					</div>
				</VStack>
			) }
		</Modal>
	);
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
	const [ requesting, setRequesting ] = useState( false );
	const [ issued, setIssued ] = useState( {} );
	const [ notice, setNotice ] = useState( null );
	const revocation = useConfirmAction();
	const replacement = useConfirmAction();
	const { data, assets, loading, error, reload } = reviews;
	const byId = new Map( assets.map( ( asset ) => [ asset.id, asset ] ) );
	const team = options.team?.members || [];

	const confirmRevoke = () =>
		revocation.run(
			async ( invitation ) => {
				await apiFetch( {
					path: `${ reviewsPath( eventDateId ) }/invitations/${ invitation.id }/revoke`,
					method: 'POST',
				} );
				setNotice(
					sprintf(
						/* translators: %s: team member name */
						__(
							'The link for %s no longer works. Their feedback stays.',
							'fair-events-experimental'
						),
						personName( invitation.member )
					)
				);
				reload();
			},
			__(
				'The link could not be revoked. Try again.',
				'fair-events-experimental'
			)
		);

	const confirmReplace = () =>
		replacement.run(
			async ( invitation ) => {
				const link = await apiFetch( {
					path: `${ reviewsPath( eventDateId ) }/invitations/${ invitation.id }/replace`,
					method: 'POST',
				} );
				setIssued( ( prev ) => ( {
					...prev,
					[ link.invitation_id ]: link.url,
				} ) );
				setNotice(
					sprintf(
						/* translators: %s: team member name */
						__(
							'New link for %s created. Copy it below and send it to them: it is shown only now. The old link no longer works.',
							'fair-events-experimental'
						),
						personName( invitation.member )
					)
				);
				reload();
			},
			__(
				'A new link could not be created. The old link still works — try again.',
				'fair-events-experimental'
			)
		);

	return (
		<Card className="fair-events-marketing-reviews">
			<CardBody>
				<div className="fair-events-marketing-intro">
					<div>
						<h2>
							{ __(
								'Design feedback',
								'fair-events-experimental'
							) }
						</h2>
						<p>
							{ __(
								'Ask team members for feedback on selected versions. They can download the files and answer “I love it”, “Please don’t”, or in writing. Only organizers see the answers.',
								'fair-events-experimental'
							) }
						</p>
						<p className="fair-events-marketing-hint">
							{ __(
								'Team members whose WordPress account is linked in Team members can also review every asset of this date while signed in.',
								'fair-events-experimental'
							) }{ ' ' }
							{ data?.team_review_url && (
								<CopyUrlButton
									url={ data.team_review_url }
									label={ __(
										'Copy team review page link',
										'fair-events-experimental'
									) }
								/>
							) }
						</p>
					</div>
					<div className="fair-events-marketing-buttons">
						<Button
							variant="secondary"
							onClick={ () => {
								setNotice( null );
								setRequesting( true );
							} }
							disabled={ loading || !! error }
							accessibleWhenDisabled
						>
							{ __(
								'Request feedback',
								'fair-events-experimental'
							) }
						</Button>
					</div>
				</div>

				{ loading && <Spinner /> }
				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }{ ' ' }
						<Button variant="link" onClick={ reload }>
							{ __( 'Try again', 'fair-events-experimental' ) }
						</Button>
					</Notice>
				) }
				{ notice && (
					<Notice
						status="success"
						isDismissible
						onRemove={ () => setNotice( null ) }
					>
						{ notice }
					</Notice>
				) }

				{ data && data.reviews.length > 0 && (
					<ul className="fair-events-marketing-review-requests">
						{ data.reviews.map( ( review ) => (
							<li key={ review.id }>
								<h3>
									{ sprintf(
										/* translators: %s: date and time the request was created */
										__(
											'Request of %s',
											'fair-events-experimental'
										),
										when( review.created_at )
									) }
								</h3>
								<p>
									{ sprintf(
										/* translators: %s: comma-separated asset versions */
										_n(
											'Version: %s',
											'Versions: %s',
											review.asset_ids.length,
											'fair-events-experimental'
										),
										review.asset_ids
											.map( ( id ) =>
												versionLabel( byId.get( id ) )
											)
											.join( ', ' ) ||
											__(
												'(every version was deleted)',
												'fair-events-experimental'
											)
									) }
								</p>
								<ul className="fair-events-marketing-review-recipients">
									{ review.invitations.map(
										( invitation ) => (
											<li key={ invitation.id }>
												<span>
													{ personName(
														invitation.member
													) }
												</span>
												<span className="fair-events-marketing-review-status">
													{ invitation.active
														? __(
																'Link active',
																'fair-events-experimental'
															)
														: __(
																'Link revoked',
																'fair-events-experimental'
															) }
												</span>
												{ issued[ invitation.id ] && (
													<CopyUrlButton
														url={
															issued[
																invitation.id
															]
														}
														label={ __(
															'Copy new link',
															'fair-events-experimental'
														) }
													/>
												) }
												{ invitation.active && (
													<span className="fair-events-marketing-buttons">
														<Button
															variant="tertiary"
															size="small"
															onClick={ () =>
																replacement.open(
																	invitation
																)
															}
															disabled={
																! invitation.on_team
															}
															accessibleWhenDisabled
															label={ sprintf(
																/* translators: %s: team member name */
																__(
																	'Issue a new link for %s',
																	'fair-events-experimental'
																),
																personName(
																	invitation.member
																)
															) }
														>
															{ __(
																'New link',
																'fair-events-experimental'
															) }
														</Button>
														<Button
															variant="tertiary"
															size="small"
															isDestructive
															onClick={ () =>
																revocation.open(
																	invitation
																)
															}
															label={ sprintf(
																/* translators: %s: team member name */
																__(
																	'Revoke the link for %s',
																	'fair-events-experimental'
																),
																personName(
																	invitation.member
																)
															) }
														>
															{ __(
																'Revoke',
																'fair-events-experimental'
															) }
														</Button>
													</span>
												) }
											</li>
										)
									) }
								</ul>
							</li>
						) ) }
					</ul>
				) }
			</CardBody>

			{ requesting && (
				<RequestModal
					eventDateId={ eventDateId }
					assets={ assets }
					team={ team }
					onCreated={ reload }
					onClose={ () => setRequesting( false ) }
				/>
			) }

			{ revocation.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: team member name */
						__(
							'Revoke review link — %s',
							'fair-events-experimental'
						),
						personName( revocation.target.member )
					) }
					confirmLabel={ __(
						'Revoke link',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Revoking…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ revocation.isBusy }
					error={ revocation.error }
					onConfirm={ confirmRevoke }
					onCancel={ revocation.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: team member name */
							__(
								'%s’s link stops working right away and cannot be turned back on. The feedback they already sent stays. Files they already downloaded, or file links they copied, keep working.',
								'fair-events-experimental'
							),
							personName( revocation.target.member )
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ replacement.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: team member name */
						__(
							'Issue a new review link — %s',
							'fair-events-experimental'
						),
						personName( replacement.target.member )
					) }
					confirmLabel={ __(
						'Issue new link',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Creating…', 'fair-events-experimental' ) }
					isBusy={ replacement.isBusy }
					error={ replacement.error }
					onConfirm={ confirmReplace }
					onCancel={ replacement.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: team member name */
							__(
								'%s gets a new link to the same versions. Their current link stops working. The feedback they already sent stays.',
								'fair-events-experimental'
							),
							personName( replacement.target.member )
						) }
					</p>
				</ConfirmActionModal>
			) }
		</Card>
	);
}

/**
 * Feedback on one asset version, for its card.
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
	const reactionText = {
		love: __( 'I love it', 'fair-events-experimental' ),
		dislike: __( 'Please don’t', 'fair-events-experimental' ),
	};
	return (
		<div className="fair-events-marketing-feedback">
			<h4>{ __( 'Feedback', 'fair-events-experimental' ) }</h4>
			<ul>
				{ feedback.reactions.map( ( reaction ) => (
					<li key={ `r-${ reaction.member_id }` }>
						{ sprintf(
							/* translators: 1: team member name, 2: reaction, e.g. "I love it" */
							__( '%1$s: %2$s', 'fair-events-experimental' ),
							personName( reaction.member ),
							reactionText[ reaction.reaction ] ||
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
