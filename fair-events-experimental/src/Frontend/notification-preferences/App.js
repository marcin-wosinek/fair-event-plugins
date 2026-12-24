/**
 * Notification preferences page
 *
 * Where a team member with a private link chooses on which channels and at
 * which hour they are reminded, agrees to WhatsApp messages and connects
 * their Telegram account.
 *
 * @package FairEventsExperimental
 */

/**
 * WordPress dependencies
 */
import {
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

/**
 * Internal dependencies
 */
import {
	INVALID_LINK,
	asksConsent,
	channelHelp,
	draftFromData,
	hourOptions,
	isDirty,
	payload,
	request,
} from './model.js';

const BLOCK = 'fair-notification-preferences';

const invalidLinkText = () =>
	__(
		'This link does not work. It may have expired or been replaced. Ask the organizer for a new one.',
		'fair-events-experimental'
	);

/**
 * One channel: whether to use it, where it goes and what it still needs.
 *
 * @param {Object}    props
 * @param {string}    props.channel    Channel key.
 * @param {string}    props.label      Channel name.
 * @param {Object}    props.state      Channel from the API.
 * @param {boolean}   props.checked    Whether it is chosen in the form.
 * @param {Function}  props.onChange   Receives the new choice.
 * @param {boolean}   props.disabled   Whether a request runs.
 * @param {*}         [props.children] More controls of the channel.
 * @return {JSX.Element} The channel.
 */
function Channel( {
	channel,
	label,
	state,
	checked,
	onChange,
	disabled,
	children,
} ) {
	const id = useId();
	const help = channelHelp( channel, { ...state, enabled: checked } );
	return (
		<div className={ `${ BLOCK }__channel` }>
			<label className={ `${ BLOCK }__choice` } htmlFor={ id }>
				<input
					id={ id }
					type="checkbox"
					checked={ checked }
					disabled={ disabled }
					aria-describedby={ `${ id }-help` }
					onChange={ ( event ) => onChange( event.target.checked ) }
				/>
				<span>{ label }</span>
			</label>
			<div id={ `${ id }-help` } className={ `${ BLOCK }__help` }>
				{ state.destination && <p>{ state.destination }</p> }
				{ help && <p>{ help }</p> }
			</div>
			{ children }
		</div>
	);
}

/**
 * Connecting, confirming and disconnecting a Telegram account. Each button
 * acts at once and leaves the form's unsaved choices alone.
 *
 * @param {Object}      props
 * @param {Object}      props.telegram     Channel from the API.
 * @param {Object|null} props.pairing      `{ url, minutes }` while connecting.
 * @param {boolean}     props.disabled     Whether a request runs.
 * @param {Function}    props.onStart      Starts connecting.
 * @param {Function}    props.onCheck      Reads the state again.
 * @param {Function}    props.onConfirm    Confirms the account shown.
 * @param {Function}    props.onDisconnect Disconnects.
 * @return {JSX.Element|null} The controls.
 */
function TelegramAccount( {
	telegram,
	pairing,
	disabled,
	onStart,
	onCheck,
	onConfirm,
	onDisconnect,
} ) {
	if ( telegram.candidate ) {
		return (
			<div className={ `${ BLOCK }__telegram` }>
				<p>
					{ __(
						'Is this your Telegram account?',
						'fair-events-experimental'
					) }{ ' ' }
					<strong>
						<bdi>{ telegram.candidate.label }</bdi>
					</strong>
				</p>
				<div className={ `${ BLOCK }__buttons` }>
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						disabled={ disabled }
						onClick={ onConfirm }
					>
						{ __(
							'Yes, use this account',
							'fair-events-experimental'
						) }
					</button>
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						disabled={ disabled }
						onClick={ onStart }
					>
						{ __(
							'No, connect another one',
							'fair-events-experimental'
						) }
					</button>
				</div>
			</div>
		);
	}
	if ( pairing ) {
		return (
			<div className={ `${ BLOCK }__telegram` }>
				<ol>
					<li>
						<a
							href={ pairing.url }
							target="_blank"
							rel="noopener noreferrer"
						>
							{ sprintf(
								/* translators: %s: Telegram bot name, e.g. "@my_bot" */
								__(
									'Open %s in Telegram',
									'fair-events-experimental'
								),
								telegram.bot
							) }
						</a>
					</li>
					<li>
						{ __(
							'Press Start there.',
							'fair-events-experimental'
						) }
					</li>
					<li>
						{ __(
							'Come back here and confirm your account.',
							'fair-events-experimental'
						) }
					</li>
				</ol>
				<p>
					{ sprintf(
						/* translators: %d: number of minutes */
						__(
							'The Telegram link works once, for %d minutes.',
							'fair-events-experimental'
						),
						pairing.minutes
					) }
				</p>
				<div className={ `${ BLOCK }__buttons` }>
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						disabled={ disabled }
						onClick={ onCheck }
					>
						{ __( 'I pressed Start', 'fair-events-experimental' ) }
					</button>
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						disabled={ disabled }
						onClick={ onStart }
					>
						{ __(
							'Get a new Telegram link',
							'fair-events-experimental'
						) }
					</button>
				</div>
			</div>
		);
	}
	const connected = '' !== telegram.destination;
	if ( ! connected && ! telegram.connectable ) {
		return null;
	}
	return (
		<div className={ `${ BLOCK }__buttons` }>
			{ telegram.connectable && (
				<button
					type="button"
					className={ `${ BLOCK }__button` }
					disabled={ disabled }
					onClick={ onStart }
				>
					{ connected
						? __(
								'Connect another Telegram account',
								'fair-events-experimental'
							)
						: __( 'Connect Telegram', 'fair-events-experimental' ) }
				</button>
			) }
			{ connected && (
				<button
					type="button"
					className={ `${ BLOCK }__button` }
					disabled={ disabled }
					onClick={ onDisconnect }
				>
					{ __( 'Disconnect Telegram', 'fair-events-experimental' ) }
				</button>
			) }
		</div>
	);
}

/**
 * The page.
 *
 * @param {Object} props
 * @param {string} props.token Token of the private link.
 * @return {JSX.Element} The page.
 */
export default function App( { token } ) {
	const [ state, setState ] = useState( {
		data: null,
		draft: null,
		pending: '',
		pairing: null,
		blocked: '',
	} );
	const [ message, setMessage ] = useState( null );
	const busy = useRef( false );
	const { data, draft, pending, pairing, blocked } = state;
	const hourId = useId();

	/**
	 * Run one request at a time.
	 *
	 * @param {string}   name     What runs.
	 * @param {Function} call     Returns the request.
	 * @param {Function} onAnswer Gives the state changes for its answer.
	 */
	const run = useCallback( async ( name, call, onAnswer ) => {
		if ( busy.current ) {
			return;
		}
		busy.current = true;
		setState( ( current ) => ( { ...current, pending: name } ) );
		setMessage( null );
		try {
			const answer = await call();
			const { text, ...changes } = onAnswer( answer );
			setState( ( current ) => ( {
				...current,
				...( 'function' === typeof changes.update
					? changes.update( current )
					: {} ),
				pending: '',
			} ) );
			if ( text ) {
				setMessage( { type: 'status', text } );
			}
		} catch ( error ) {
			const text =
				error?.message ||
				__(
					'Something went wrong. Check your connection and try again.',
					'fair-events-experimental'
				);
			setState( ( current ) => ( {
				...current,
				pending: '',
				// A link replaced meanwhile shows nothing personal any more.
				...( INVALID_LINK === error?.code
					? { data: null, draft: null, blocked: text }
					: {} ),
			} ) );
			setMessage( { type: 'alert', text } );
		}
		busy.current = false;
	}, [] );

	const load = useCallback(
		() =>
			run(
				'load',
				() => request( token ),
				( answer ) => ( {
					update: ( current ) => ( {
						data: answer,
						draft: current.draft || draftFromData( answer ),
						pairing: answer.channels.telegram.candidate
							? null
							: current.pairing,
					} ),
				} )
			),
		[ run, token ]
	);

	useEffect( () => {
		if ( token ) {
			load();
		} else {
			setState( ( current ) => ( {
				...current,
				blocked: invalidLinkText(),
			} ) );
		}
	}, [ load, token ] );

	// The member comes back from Telegram: look for their start message.
	useEffect( () => {
		if ( ! pairing ) {
			return undefined;
		}
		const onVisible = () => {
			if ( 'visible' === document.visibilityState ) {
				load();
			}
		};
		document.addEventListener( 'visibilitychange', onVisible );
		return () =>
			document.removeEventListener( 'visibilitychange', onVisible );
	}, [ pairing, load ] );

	const dirty = !! draft && isDirty( state );
	useEffect( () => {
		if ( ! dirty ) {
			return undefined;
		}
		const warn = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', warn );
		return () => window.removeEventListener( 'beforeunload', warn );
	}, [ dirty ] );

	if ( ! data ) {
		return blocked || message ? (
			<div
				className={ `${ BLOCK }__notice ${ BLOCK }__notice--error` }
				role="alert"
			>
				<p>{ blocked || message.text }</p>
				{ ! blocked && (
					<button
						type="button"
						className={ `${ BLOCK }__button` }
						disabled={ '' !== pending }
						onClick={ load }
					>
						{ __( 'Try again', 'fair-events-experimental' ) }
					</button>
				) }
			</div>
		) : (
			<p role="status">
				{ __(
					'Loading your preferences…',
					'fair-events-experimental'
				) }
			</p>
		);
	}

	const { channels } = data;
	const disabled = '' !== pending;
	const consentNeeded = asksConsent( state );
	const change = ( field ) => ( value ) => {
		setMessage( null );
		setState( ( current ) => ( {
			...current,
			draft: { ...current.draft, [ field ]: value },
		} ) );
	};

	const save = ( event ) => {
		event.preventDefault();
		run(
			'save',
			() => request( token, '', 'PUT', payload( state ) ),
			( answer ) => ( {
				text: __(
					'Your preferences are saved.',
					'fair-events-experimental'
				),
				update: () => ( {
					data: answer,
					draft: draftFromData( answer ),
				} ),
			} )
		);
	};

	const startTelegram = () =>
		run(
			'telegram',
			() => request( token, '/telegram', 'POST' ),
			( answer ) => ( {
				update: ( current ) => ( {
					pairing: answer,
					data: {
						...current.data,
						channels: {
							...current.data.channels,
							telegram: {
								...current.data.channels.telegram,
								candidate: null,
							},
						},
					},
				} ),
			} )
		);

	const checkTelegram = () =>
		run(
			'telegram',
			() => request( token ),
			( answer ) => ( {
				text: answer.channels.telegram.candidate
					? ''
					: __(
							'Telegram has not told us about your account yet. Press Start in Telegram and check again, or get a new Telegram link.',
							'fair-events-experimental'
						),
				update: ( current ) => ( {
					data: answer,
					pairing: answer.channels.telegram.candidate
						? null
						: current.pairing,
				} ),
			} )
		);

	const confirmTelegram = () =>
		run(
			'telegram',
			() =>
				request( token, '/telegram/confirm', 'POST', {
					candidate: channels.telegram.candidate.key,
				} ),
			( answer ) => ( {
				text: answer.channels.telegram.enabled
					? __(
							'Your Telegram account is connected.',
							'fair-events-experimental'
						)
					: __(
							'Your Telegram account is connected. Tick Telegram and save to get reminders there.',
							'fair-events-experimental'
						),
				update: () => ( { data: answer, pairing: null } ),
			} )
		);

	const disconnectTelegram = () =>
		run(
			'telegram',
			() => request( token, '/telegram', 'DELETE' ),
			( answer ) => ( {
				text: __(
					'Your Telegram account is disconnected. Nothing is sent there any more.',
					'fair-events-experimental'
				),
				update: ( current ) => ( {
					data: answer,
					draft: { ...current.draft, telegram: false },
					pairing: null,
				} ),
			} )
		);

	const nothingChosen = ! draft.email && ! draft.whatsapp && ! draft.telegram;

	return (
		<form className={ `${ BLOCK }__form` } onSubmit={ save }>
			<p>
				{ sprintf(
					/* translators: 1: team member's first name, 2: site name */
					__(
						'Hello %1$s. Choose how %2$s reminds you to share its events.',
						'fair-events-experimental'
					),
					data.name,
					data.site
				) }
			</p>

			<fieldset className={ `${ BLOCK }__channels` }>
				<legend>
					{ __( 'Where to remind me', 'fair-events-experimental' ) }
				</legend>
				<Channel
					channel="email"
					label={ __( 'Email', 'fair-events-experimental' ) }
					state={ channels.email }
					checked={ draft.email }
					onChange={ change( 'email' ) }
					disabled={ disabled }
				/>
				<Channel
					channel="whatsapp"
					label={ __( 'WhatsApp', 'fair-events-experimental' ) }
					state={ channels.whatsapp }
					checked={ draft.whatsapp }
					onChange={ change( 'whatsapp' ) }
					disabled={ disabled }
				>
					{ consentNeeded && (
						<label className={ `${ BLOCK }__consent` }>
							<input
								type="checkbox"
								checked={ draft.consent }
								disabled={ disabled }
								onChange={ ( event ) =>
									change( 'consent' )( event.target.checked )
								}
							/>
							<span>
								{ sprintf(
									/* translators: 1: phone number, partly hidden, 2: WhatsApp sender name */
									__(
										'I agree to get reminders to share events on WhatsApp at %1$s from %2$s. I can answer STOP at any time.',
										'fair-events-experimental'
									),
									channels.whatsapp.destination,
									channels.whatsapp.sender || data.site
								) }
							</span>
						</label>
					) }
				</Channel>
				<Channel
					channel="telegram"
					label={ __( 'Telegram', 'fair-events-experimental' ) }
					state={ channels.telegram }
					checked={ draft.telegram }
					onChange={ change( 'telegram' ) }
					disabled={ disabled }
				>
					<TelegramAccount
						telegram={ channels.telegram }
						pairing={ pairing }
						disabled={ disabled }
						onStart={ startTelegram }
						onCheck={ checkTelegram }
						onConfirm={ confirmTelegram }
						onDisconnect={ disconnectTelegram }
					/>
				</Channel>
			</fieldset>
			{ nothingChosen && (
				<p>
					{ __(
						'No channel is ticked, so you get no reminders.',
						'fair-events-experimental'
					) }
				</p>
			) }

			<div className={ `${ BLOCK }__field` }>
				<label htmlFor={ hourId }>
					{ __( 'When to remind me', 'fair-events-experimental' ) }
				</label>
				<select
					id={ hourId }
					value={ draft.hour }
					disabled={ disabled }
					aria-describedby={ `${ hourId }-help` }
					onChange={ ( event ) =>
						change( 'hour' )( Number( event.target.value ) )
					}
				>
					{ hourOptions().map( ( { value, label } ) => (
						<option key={ value } value={ value }>
							{ label }
						</option>
					) ) }
				</select>
				<p id={ `${ hourId }-help` } className={ `${ BLOCK }__help` }>
					{ sprintf(
						/* translators: %s: time zone, e.g. "Europe/Madrid" */
						__( 'Time zone: %s', 'fair-events-experimental' ),
						data.timezone
					) }
				</p>
			</div>

			<div className={ `${ BLOCK }__buttons` }>
				<button
					type="submit"
					className={ `${ BLOCK }__button ${ BLOCK }__button--primary` }
					disabled={ disabled }
				>
					{ 'save' === pending
						? __( 'Saving…', 'fair-events-experimental' )
						: __( 'Save preferences', 'fair-events-experimental' ) }
				</button>
				{ dirty && (
					<span>
						{ __( 'Unsaved changes', 'fair-events-experimental' ) }
					</span>
				) }
			</div>
			<p
				role="status"
				className={
					'status' === message?.type
						? `${ BLOCK }__notice`
						: `${ BLOCK }__live`
				}
			>
				{ 'status' === message?.type ? message.text : '' }
			</p>
			{ 'alert' === message?.type && (
				<p
					role="alert"
					className={ `${ BLOCK }__notice ${ BLOCK }__notice--error` }
				>
					{ message.text }
				</p>
			) }

			<p className={ `${ BLOCK }__help` }>
				{ sprintf(
					/* translators: %s: date */
					__(
						'This link is only for you and works until %s. Anyone who has it can change these choices, so do not share it.',
						'fair-events-experimental'
					),
					data.expires_on
				) }
			</p>
		</form>
	);
}
