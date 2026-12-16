/**
 * Review requests card - feedback requests on marketing work (#2631,
 * revisions since #2733)
 *
 * Organizers ask event team members for feedback on selected revisions. Each
 * recipient gets a personal link, shown once when it is created; a lost link
 * is replaced, which closes the old one, or revoked. The card holds the
 * request form, recipient selection, link display and the replace and revoke
 * controls; the tab supplies its REST path, its selectable revisions and its
 * wording (`config`).
 *
 * `config`:
 * - `requestsPath`: REST path of the date's requests; invitations are
 *   under `{requestsPath}/invitations/{id}/revoke|replace`;
 * - `items`: `[ { id, label, thumb } ]` every revision a new request can
 *   include;
 * - `names`: optional `[ { id, label } ]` naming every revision earlier
 *   requests may list, `items` by default;
 * - `team`: `[ { id, name, surname, has_wordpress_user } ]` current teammates;
 * - `signedIn`: true for marketing occasions (#2745), whose reviewers review
 *   while signed in: no personal links are issued or replaced, a member
 *   needs a linked WordPress account, and revoking removes their access to
 *   that request;
 * - `copy`: translated wording.
 *
 * @package FairEventsExperimental
 */

import { useRef, useState } from '@wordpress/element';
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
import { __, sprintf } from '@wordpress/i18n';
import { dateI18n, getSettings } from '@wordpress/date';
import apiFetch from '@wordpress/api-fetch';
import ConfirmActionModal, { useConfirmAction } from './ConfirmActionModal.js';
import CopyUrlButton from './CopyUrlButton.js';
import {
	personName,
	requestBlocker,
	toggleId,
} from '../manage-event-marketing-assets/reviewsModel.js';

/**
 * A stored UTC time in the site's date format.
 *
 * @param {string} iso ISO 8601 time.
 * @return {string} Text.
 */
export const when = ( iso ) =>
	dateI18n(
		getSettings().formats.datetime,
		iso,
		getSettings().timezone.string || undefined
	);

/**
 * A recipient's state: their link, or for a signed-in review their access.
 *
 * @param {Object}  invitation Invitation.
 * @param {boolean} signedIn   Whether the request is reviewed signed in.
 * @return {string} Status.
 */
function invitationStatus( invitation, signedIn ) {
	if ( signedIn ) {
		return invitation.active
			? __( 'Can review', 'fair-events-experimental' )
			: __( 'Access removed', 'fair-events-experimental' );
	}
	return invitation.active
		? __( 'Link active', 'fair-events-experimental' )
		: __( 'Link revoked', 'fair-events-experimental' );
}

/**
 * Dialog that creates a request: select versions and team members, then
 * copy each person's link.
 *
 * @param {Object}   props             Props.
 * @param {Object}   props.config      Card config.
 * @param {Function} props.onCreated   Called after a request was created.
 * @param {Function} props.onClose     Called when the dialog closes.
 * @return {JSX.Element} Dialog.
 */
function RequestModal( { config, onCreated, onClose } ) {
	const { requestsPath, items, team, copy, signedIn } = config;
	const [ revisionIds, setRevisionIds ] = useState( [] );
	const [ memberIds, setMemberIds ] = useState( [] );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ links, setLinks ] = useState( null );
	const [ reviewUrl, setReviewUrl ] = useState( null );
	const inFlight = useRef( false );

	const blocker = requestBlocker(
		{ revisionIds, memberIds },
		{
			revisions: copy.selectBlocker,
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
				path: requestsPath,
				method: 'POST',
				data: { revision_ids: revisionIds, member_ids: memberIds },
			} );
			setLinks( result.links || [] );
			setReviewUrl( result.review_url || null );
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
			className="fair-events-review-modal"
			style={ { maxWidth: '640px', width: '100%' } }
		>
			{ links && signedIn && (
				<VStack spacing={ 3 }>
					<Notice status="success" isDismissible={ false }>
						{ __(
							'Request sent. The selected team members review these revisions on the review page while signed in. Send them its link.',
							'fair-events-experimental'
						) }
					</Notice>
					{ reviewUrl && (
						<CopyUrlButton
							url={ reviewUrl }
							label={ __(
								'Copy review page link',
								'fair-events-experimental'
							) }
						/>
					) }
					<div className="fair-events-review-buttons">
						<Button variant="primary" onClick={ onClose }>
							{ __( 'Done', 'fair-events-experimental' ) }
						</Button>
					</div>
				</VStack>
			) }
			{ links && ! signedIn && (
				<VStack spacing={ 3 }>
					<Notice status="success" isDismissible={ false }>
						{ __(
							'Request created. Copy each person’s link now and send it to them: links are shown only once. A lost link can be replaced.',
							'fair-events-experimental'
						) }
					</Notice>
					<ul className="fair-events-review-links">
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
					<div className="fair-events-review-buttons">
						<Button variant="primary" onClick={ onClose }>
							{ __( 'Done', 'fair-events-experimental' ) }
						</Button>
					</div>
				</VStack>
			) }
			{ ! links && (
				<VStack spacing={ 3 }>
					<p>{ copy.modalIntro }</p>
					<fieldset className="fair-events-review-fieldset">
						<legend>{ copy.legend }</legend>
						{ items.length === 0 && (
							<p className="fair-events-review-hint">
								{ copy.noItems }
							</p>
						) }
						<ul className="fair-events-review-choices">
							{ items.map( ( item ) => (
								<li key={ item.id }>
									{ item.thumb && (
										<img
											className="fair-events-review-thumb"
											src={ item.thumb }
											alt=""
										/>
									) }
									<CheckboxControl
										label={ item.label }
										checked={ revisionIds.includes(
											item.id
										) }
										onChange={ ( checked ) =>
											setRevisionIds( ( ids ) =>
												toggleId(
													ids,
													item.id,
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
					<fieldset className="fair-events-review-fieldset">
						<legend>
							{ __( 'Team members', 'fair-events-experimental' ) }
						</legend>
						{ team.length === 0 && (
							<p className="fair-events-review-hint">
								{ copy.noTeam ||
									__(
										'This event has no team members yet. Add them in the Team section of this event.',
										'fair-events-experimental'
									) }
							</p>
						) }
						<ul className="fair-events-review-choices">
							{ team.map( ( member ) => (
								<li key={ member.id }>
									<CheckboxControl
										label={ personName( member ) }
										help={
											signedIn &&
											! member.has_wordpress_user
												? __(
														'No linked WordPress account, so they cannot review while signed in.',
														'fair-events-experimental'
													)
												: undefined
										}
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
										disabled={
											busy ||
											( signedIn &&
												! member.has_wordpress_user )
										}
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
						<p className="fair-events-review-hint">{ blocker }</p>
					) }
					<div className="fair-events-review-buttons">
						<Button
							variant="primary"
							onClick={ submit }
							isBusy={ busy }
							disabled={ busy || !! blocker }
							accessibleWhenDisabled
						>
							{ busy &&
								signedIn &&
								__( 'Sending…', 'fair-events-experimental' ) }
							{ ! busy &&
								signedIn &&
								__(
									'Send request',
									'fair-events-experimental'
								) }
							{ busy &&
								! signedIn &&
								__(
									'Creating links…',
									'fair-events-experimental'
								) }
							{ ! busy &&
								! signedIn &&
								__(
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
 * @param {Object}      props         Props.
 * @param {Object}      props.config  Card config.
 * @param {Object|null} props.data    `{ reviews, team_review_url }` from the API.
 * @param {boolean}     props.loading Whether the requests are loading.
 * @param {string|null} props.error   Load error.
 * @param {Function}    props.reload  Reloads the requests.
 * @return {JSX.Element} Card.
 */
export default function ReviewRequestsCard( {
	config,
	data,
	loading,
	error,
	reload,
} ) {
	const { requestsPath, items, names, copy, signedIn } = config;
	const [ requesting, setRequesting ] = useState( false );
	const [ issued, setIssued ] = useState( {} );
	const [ notice, setNotice ] = useState( null );
	const revocation = useConfirmAction();
	const replacement = useConfirmAction();
	const byId = new Map(
		( names || items ).map( ( item ) => [ item.id, item ] )
	);

	const confirmRevoke = () =>
		revocation.run(
			async ( invitation ) => {
				await apiFetch( {
					path: `${ requestsPath }/invitations/${ invitation.id }/revoke`,
					method: 'POST',
				} );
				setNotice(
					sprintf(
						signedIn
							? /* translators: %s: team member name */
								__(
									'%s can no longer review the revisions of this request. Their feedback stays.',
									'fair-events-experimental'
								)
							: /* translators: %s: team member name */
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
					path: `${ requestsPath }/invitations/${ invitation.id }/replace`,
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
		<Card className="fair-events-review-reviews">
			<CardBody>
				<div className="fair-events-review-intro">
					<div>
						<h2>{ copy.title }</h2>
						<p>{ copy.description }</p>
						<p className="fair-events-review-hint">
							{ copy.teamHint }{ ' ' }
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
					<div className="fair-events-review-buttons">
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
					<ul className="fair-events-review-requests">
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
									{ copy.requestedItems(
										review.revision_ids.map( ( id ) =>
											byId.has( id )
												? byId.get( id ).label
												: copy.deletedItem
										)
									) }
								</p>
								<ul className="fair-events-review-recipients">
									{ review.invitations.map(
										( invitation ) => (
											<li key={ invitation.id }>
												<span>
													{ personName(
														invitation.member
													) }
												</span>
												<span className="fair-events-review-status">
													{ invitationStatus(
														invitation,
														signedIn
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
													<span className="fair-events-review-buttons">
														{ ! signedIn && (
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
														) }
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
																signedIn
																	? /* translators: %s: team member name */
																		__(
																			'Remove the access of %s to this request',
																			'fair-events-experimental'
																		)
																	: /* translators: %s: team member name */
																		__(
																			'Revoke the link for %s',
																			'fair-events-experimental'
																		),
																personName(
																	invitation.member
																)
															) }
														>
															{ signedIn
																? __(
																		'Remove access',
																		'fair-events-experimental'
																	)
																: __(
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
					config={ config }
					onCreated={ reload }
					onClose={ () => setRequesting( false ) }
				/>
			) }

			{ revocation.target && (
				<ConfirmActionModal
					title={ sprintf(
						signedIn
							? /* translators: %s: team member name */
								__(
									'Remove review access — %s',
									'fair-events-experimental'
								)
							: /* translators: %s: team member name */
								__(
									'Revoke review link — %s',
									'fair-events-experimental'
								),
						personName( revocation.target.member )
					) }
					confirmLabel={
						signedIn
							? __( 'Remove access', 'fair-events-experimental' )
							: __( 'Revoke link', 'fair-events-experimental' )
					}
					busyLabel={
						signedIn
							? __( 'Removing…', 'fair-events-experimental' )
							: __( 'Revoking…', 'fair-events-experimental' )
					}
					isDestructive
					isBusy={ revocation.isBusy }
					error={ revocation.error }
					onConfirm={ confirmRevoke }
					onCancel={ revocation.close }
				>
					<p>
						{ sprintf(
							signedIn
								? /* translators: %s: team member name */
									__(
										'%s can no longer review the revisions of this request, right away. The feedback they already sent stays. Files they already downloaded, or file links they copied, keep working.',
										'fair-events-experimental'
									)
								: /* translators: %s: team member name */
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
							copy.replaceBody,
							personName( replacement.target.member )
						) }
					</p>
				</ConfirmActionModal>
			) }
		</Card>
	);
}
