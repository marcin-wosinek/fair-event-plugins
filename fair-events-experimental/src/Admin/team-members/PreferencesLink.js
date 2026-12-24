/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { Button, Notice, Spinner, TextControl } from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import CopyUrlButton from '../components/CopyUrlButton.js';
import ChannelList from './ChannelList.js';
import {
	issuePreferencesLink,
	loadPreferencesLink,
} from './team-members-api.js';

/**
 * The private link with which a member chooses their notifications: create
 * it, copy or share it, and replace it. Shows what the member chose, but
 * leaves the choice to them.
 *
 * @param {Object} props
 * @param {number} props.memberId Team member ID.
 * @param {string} props.name     Team member's saved name.
 * @return {JSX.Element} The section.
 */
export default function PreferencesLink( { memberId, name } ) {
	const [ link, setLink ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const [ isIssuing, setIsIssuing ] = useState( false );
	const replacing = useConfirmAction();

	const load = useCallback( () => {
		setError( null );
		return loadPreferencesLink( memberId ).then( setLink, ( failure ) =>
			setError(
				failure?.message ||
					__(
						'The preferences link could not be loaded.',
						'fair-events-experimental'
					)
			)
		);
	}, [ memberId ] );

	useEffect( () => {
		load();
	}, [ load ] );

	const create = async () => {
		setIsIssuing( true );
		setError( null );
		setNotice( null );
		try {
			setLink( await issuePreferencesLink( memberId, false ) );
			setNotice(
				__(
					'Link created. Send it only to this team member.',
					'fair-events-experimental'
				)
			);
		} catch ( failure ) {
			setError(
				failure?.message ||
					__(
						'The link could not be created. Try again.',
						'fair-events-experimental'
					)
			);
		}
		setIsIssuing( false );
	};

	const replace = () =>
		replacing.run(
			async () => {
				setNotice( null );
				setLink( await issuePreferencesLink( memberId, true ) );
				setNotice(
					__(
						'Link replaced. The old link no longer works; send the new one.',
						'fair-events-experimental'
					)
				);
			},
			__(
				'The link could not be replaced. Try again.',
				'fair-events-experimental'
			)
		);

	const share = () =>
		// Closing the share sheet is not a failure.
		window.navigator
			.share( {
				title: __( 'My notifications', 'fair-events-experimental' ),
				url: link.url,
			} )
			.catch( () => {} );

	const active = 'active' === link?.state;

	return (
		<section className="fair-events-team-members__preferences">
			<h2>{ __( 'Notifications', 'fair-events-experimental' ) }</h2>
			<p className="description">
				{ __(
					'With a private link, this team member chooses the channels and the hour of their reminders. They need no WordPress account, and nothing is sent until they turn a channel on.',
					'fair-events-experimental'
				) }
			</p>
			{ error && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={
						link
							? []
							: [
									{
										label: __(
											'Try again',
											'fair-events-experimental'
										),
										onClick: load,
									},
								]
					}
				>
					{ error }
				</Notice>
			) }
			{ notice && (
				<Notice status="success" onRemove={ () => setNotice( null ) }>
					{ notice }
				</Notice>
			) }
			{ ! link && ! error && <Spinner /> }
			{ link && (
				<>
					{ active && (
						<>
							<TextControl
								label={ __(
									'Private preferences link',
									'fair-events-experimental'
								) }
								value={ link.url }
								readOnly
								onChange={ () => {} }
								onFocus={ ( event ) => event.target.select() }
								help={ sprintf(
									/* translators: 1: date the link was created, 2: date it stops working */
									__(
										'Created on %1$s. Works until %2$s.',
										'fair-events-experimental'
									),
									link.issued_on,
									link.expires_on
								) }
							/>
							<div className="fair-events-team-members__link-actions">
								<CopyUrlButton
									url={ link.url }
									size="default"
									label={ __(
										'Copy link',
										'fair-events-experimental'
									) }
									tooltip={ __(
										'Copy the private link',
										'fair-events-experimental'
									) }
									onError={ () =>
										setError(
											__(
												'The browser did not allow copying. Select the link above and copy it.',
												'fair-events-experimental'
											)
										)
									}
								/>
								{ 'function' ===
									typeof window.navigator.share && (
									<Button
										variant="secondary"
										onClick={ share }
									>
										{ __(
											'Share link…',
											'fair-events-experimental'
										) }
									</Button>
								) }
								<Button
									variant="tertiary"
									isDestructive
									onClick={ () => replacing.open( link ) }
								>
									{ __(
										'Replace link',
										'fair-events-experimental'
									) }
								</Button>
							</div>
						</>
					) }
					{ ! active && (
						<div className="fair-events-team-members__link-actions">
							<Button
								variant="secondary"
								onClick={ create }
								isBusy={ isIssuing }
								disabled={ isIssuing }
							>
								{ 'expired' === link.state
									? __(
											'Create a new link',
											'fair-events-experimental'
										)
									: __(
											'Create link',
											'fair-events-experimental'
										) }
							</Button>
							{ 'expired' === link.state && (
								<span className="description">
									{ sprintf(
										/* translators: %s: date */
										__(
											'The previous link stopped working on %s. Their choices are kept.',
											'fair-events-experimental'
										),
										link.expires_on
									) }
								</span>
							) }
						</div>
					) }
					<h3>
						{ __( 'Chosen channels', 'fair-events-experimental' ) }
					</h3>
					<ChannelList channels={ link.channels } />
				</>
			) }
			{ replacing.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: team member name */
						__(
							'Replace preferences link — %s',
							'fair-events-experimental'
						),
						name
					) }
					confirmLabel={ __(
						'Replace link',
						'fair-events-experimental'
					) }
					isDestructive
					isBusy={ replacing.isBusy }
					error={ replacing.error }
					onConfirm={ replace }
					onCancel={ replacing.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: team member name */
							__(
								'The link you sent to %s stops working at once, also where it is already open. Send them the new one. Their saved choices and connected accounts are kept.',
								'fair-events-experimental'
							),
							name
						) }
					</p>
				</ConfirmActionModal>
			) }
		</section>
	);
}
