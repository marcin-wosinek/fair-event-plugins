/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	ExternalLink,
	Notice,
	Spinner,
	TextControl,
} from '@wordpress/components';

/**
 * Shared dependencies
 */
import { StatusLabel } from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const PATH = '/fair-events-experimental/v1/telegram';

/**
 * The bot's status label.
 *
 * @param {Object} status Status from the API.
 * @return {{tone: string, label: string}} Label.
 */
export function botStatus( status ) {
	if ( status.unreadable ) {
		return {
			tone: 'error',
			label: __( 'Token cannot be read', 'fair-events-experimental' ),
		};
	}
	if ( ! status.connected ) {
		return {
			tone: 'neutral',
			label: __( 'Not connected', 'fair-events-experimental' ),
		};
	}
	return status.pairing && ! status.error
		? {
				tone: 'success',
				label: __( 'Connected', 'fair-events-experimental' ),
			}
		: {
				tone: 'warning',
				label: __( 'Needs attention', 'fair-events-experimental' ),
			};
}

/**
 * Connects the Telegram bot that reminds team members. The token is sent
 * once and never shown again.
 *
 * @return {JSX.Element} The card.
 */
export default function TelegramSetup() {
	const [ status, setStatus ] = useState( null );
	const [ token, setToken ] = useState( '' );
	const [ pending, setPending ] = useState( '' );
	const [ notice, setNotice ] = useState( null );
	const removal = useConfirmAction();

	const run = useCallback( async ( name, options, success ) => {
		setPending( name );
		setNotice( null );
		try {
			const next = await apiFetch( options );
			setStatus( next );
			if ( success ) {
				setNotice( { status: 'success', message: success } );
			}
			setPending( '' );
			return true;
		} catch ( error ) {
			setNotice( {
				status: 'error',
				message:
					error?.message ||
					__(
						'The request failed. Try again.',
						'fair-events-experimental'
					),
			} );
			setPending( '' );
			return false;
		}
	}, [] );

	useEffect( () => {
		run( 'load', { path: PATH } );
	}, [ run ] );

	const connect = async ( event ) => {
		event.preventDefault();
		const connected = await run(
			'connect',
			{ path: PATH, method: 'POST', data: { bot_token: token.trim() } },
			__( 'Telegram bot connected.', 'fair-events-experimental' )
		);
		if ( connected ) {
			setToken( '' );
		}
	};

	const remove = () =>
		removal.run(
			async () => {
				setStatus( await apiFetch( { path: PATH, method: 'DELETE' } ) );
				setNotice( {
					status: 'success',
					message: __(
						'Telegram bot removed. Nothing is sent on Telegram until you connect one again.',
						'fair-events-experimental'
					),
				} );
			},
			__(
				'The bot could not be removed. Try again.',
				'fair-events-experimental'
			)
		);

	const label = status ? botStatus( status ) : null;
	const known = status && ( status.connected || status.unreadable );

	return (
		<Card className="fair-events-telegram-setup">
			<CardHeader>
				<h2>
					{ __(
						'Telegram for team notifications',
						'fair-events-experimental'
					) }
				</h2>
				{ label && (
					<StatusLabel tone={ label.tone }>
						{ label.label }
					</StatusLabel>
				) }
			</CardHeader>
			<CardBody>
				<p>
					{ __(
						'Team members who choose Telegram connect their own account to this bot and get their reminders there. Create a bot only for this: a bot can serve one site.',
						'fair-events-experimental'
					) }{ ' ' }
					<ExternalLink href="https://core.telegram.org/bots#how-do-i-create-a-bot">
						{ __(
							'How to create a bot',
							'fair-events-experimental'
						) }
					</ExternalLink>
				</p>
				{ notice && (
					<Notice
						status={ notice.status }
						onRemove={ () => setNotice( null ) }
					>
						{ notice.message }
					</Notice>
				) }
				{ ! status && 'load' === pending && <Spinner /> }
				{ ! status && '' === pending && (
					<Button
						variant="secondary"
						onClick={ () => run( 'load', { path: PATH } ) }
					>
						{ __( 'Try again', 'fair-events-experimental' ) }
					</Button>
				) }
				{ known && status.bot && (
					<p>
						{ sprintf(
							/* translators: 1: bot name, 2: bot username */
							__(
								'Bot: %1$s (@%2$s)',
								'fair-events-experimental'
							),
							status.bot.name,
							status.bot.username
						) }
					</p>
				) }
				{ status?.unreadable && (
					<Notice status="error" isDismissible={ false }>
						{ __(
							'The stored bot token can no longer be decrypted, for example because the site’s security keys changed. Enter it again.',
							'fair-events-experimental'
						) }
					</Notice>
				) }
				{ status?.connected && status.message && (
					<Notice status="warning" isDismissible={ false }>
						{ status.message }
						{ status.checked_at &&
							' ' +
								sprintf(
									/* translators: %s: date and time */
									__(
										'Last checked: %s.',
										'fair-events-experimental'
									),
									status.checked_at
								) }
					</Notice>
				) }
				{ status && (
					<form onSubmit={ connect }>
						<TextControl
							type="password"
							autoComplete="off"
							label={
								known
									? __(
											'New bot token',
											'fair-events-experimental'
										)
									: __(
											'Bot token',
											'fair-events-experimental'
										)
							}
							help={
								known
									? __(
											'Only to replace the token. Another bot disconnects every team member’s Telegram account, and each has to connect again.',
											'fair-events-experimental'
										)
									: __(
											'From @BotFather in Telegram. It is stored encrypted and not shown again.',
											'fair-events-experimental'
										)
							}
							value={ token }
							onChange={ setToken }
						/>
						<div className="fair-events-team-members__link-actions">
							<Button
								type="submit"
								variant={ known ? 'secondary' : 'primary' }
								isBusy={ 'connect' === pending }
								disabled={ '' !== pending || ! token.trim() }
							>
								{ known
									? __(
											'Replace bot token',
											'fair-events-experimental'
										)
									: __(
											'Connect bot',
											'fair-events-experimental'
										) }
							</Button>
							{ status.connected && (
								<Button
									variant="secondary"
									isBusy={ 'check' === pending }
									disabled={ '' !== pending }
									onClick={ () =>
										run( 'check', {
											path: `${ PATH }/check`,
											method: 'POST',
										} )
									}
								>
									{ __(
										'Check connection',
										'fair-events-experimental'
									) }
								</Button>
							) }
							{ known && (
								<Button
									variant="tertiary"
									isDestructive
									disabled={ '' !== pending }
									onClick={ () => removal.open( status ) }
								>
									{ __(
										'Remove bot',
										'fair-events-experimental'
									) }
								</Button>
							) }
						</div>
					</form>
				) }
			</CardBody>
			{ removal.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: bot username */
						__(
							'Remove Telegram bot — @%s',
							'fair-events-experimental'
						),
						removal.target.bot?.username || ''
					) }
					confirmLabel={ __(
						'Remove bot',
						'fair-events-experimental'
					) }
					isDestructive
					isBusy={ removal.isBusy }
					error={ removal.error }
					onConfirm={ remove }
					onCancel={ removal.close }
				>
					<p>
						{ __(
							'Team members get no more reminders on Telegram. Their accounts stay connected in case you connect the same bot again.',
							'fair-events-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }
		</Card>
	);
}
