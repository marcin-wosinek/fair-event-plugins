/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	SelectControl,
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
import ChannelList from '../team-members/ChannelList.js';
import {
	PATH,
	templateKey,
	templatesForFeed,
} from '../whatsapp-reminders/model.js';
import { SendList } from './DatedHistory.js';
import { datedPayload, datedProblem, datedStatus } from './dated.js';

/**
 * Editor of a feed's reminder on a date: which team member is reminded and
 * on which day. The channels and the hour are the member's own choice, so
 * they are shown but not edited here. Works without WhatsApp.
 *
 * @param {Object}      props
 * @param {Object}      props.feed           Feed from the API.
 * @param {Object}      props.draft          Unsaved state of the form.
 * @param {Function}    props.onDraft        Receives the next draft.
 * @param {boolean}     props.dirty          Whether the draft differs from what is saved.
 * @param {Object[]}    props.members        Members with their channels.
 * @param {string}      props.today          Today in the site's time zone.
 * @param {string|null} props.teamMembersUrl Team members page.
 * @param {boolean}     props.whatsappOn     Whether the WhatsApp feature is on.
 * @param {Object}      props.templates      `{ items, error, loading }` of the account's templates.
 * @param {Function}    props.onSaved        Receives the saved feed.
 * @return {JSX.Element} The editor.
 */
export default function DateReminder( {
	feed,
	draft,
	onDraft,
	dirty,
	members,
	today,
	teamMembersUrl,
	whatsappOn,
	templates,
	onSaved,
} ) {
	const [ pending, setPending ] = useState( false );
	const [ notice, setNotice ] = useState( null );
	const busy = useRef( false );
	const conversion = useConfirmAction();
	const removal = useConfirmAction();

	const saved = feed.dated.pending;
	const weeklyOn = whatsappOn && !! feed.reminder?.enabled;
	const locked = !! saved?.locked;
	const member = members.find(
		( { id } ) => String( id ) === draft.member_id
	);
	const problem = datedProblem( draft, members, today, saved?.send_date );
	const status = saved ? datedStatus( saved ) : null;
	const path = `${ PATH }/${ feed.source_id }/date`;
	const change = ( field ) => ( value ) =>
		onDraft( { ...draft, [ field ]: value } );

	const templateOptions = templatesForFeed(
		templates.items || [],
		feed.summary_url
	);
	// A chosen template stays selectable while the list is unavailable.
	if (
		draft.template &&
		! templateOptions.some(
			( template ) => templateKey( template ) === draft.template
		)
	) {
		const [ name, language ] = draft.template.split( '|' );
		templateOptions.unshift( { name, language } );
	}

	const put = async ( convert ) => {
		onSaved(
			await apiFetch( {
				path,
				method: 'PUT',
				data: datedPayload( draft, convert ),
			} )
		);
		setNotice( {
			status: 'success',
			message: convert
				? __(
						'Reminder saved. The weekly reminder is off.',
						'fair-events-experimental'
					)
				: __( 'Reminder saved.', 'fair-events-experimental' ),
		} );
	};

	const failed = __(
		'The reminder could not be saved. Try again.',
		'fair-events-experimental'
	);

	const save = async () => {
		if ( busy.current || problem ) {
			return;
		}
		if ( weeklyOn ) {
			conversion.open( feed );
			return;
		}
		busy.current = true;
		setPending( true );
		setNotice( null );
		try {
			await put( false );
		} catch ( error ) {
			setNotice( {
				status: 'error',
				message: error?.message || failed,
			} );
		}
		busy.current = false;
		setPending( false );
	};

	const remove = () =>
		removal.run(
			async () => {
				onSaved( await apiFetch( { path, method: 'DELETE' } ) );
				setNotice( {
					status: 'success',
					message: __(
						'Reminder removed. Nothing more is sent for it.',
						'fair-events-experimental'
					),
				} );
			},
			__(
				'The reminder could not be removed. Try again.',
				'fair-events-experimental'
			)
		);

	return (
		<Card className="fair-whatsapp-reminders__editor">
			<CardHeader>
				<h2>
					{ __( 'Reminder on a date', 'fair-events-experimental' ) }
					{ dirty && (
						<span className="fair-whatsapp-reminders__unsaved">
							{ __(
								'Unsaved changes',
								'fair-events-experimental'
							) }
						</span>
					) }
				</h2>
				{ status && (
					<StatusLabel tone={ status.tone }>
						{ status.label }
					</StatusLabel>
				) }
			</CardHeader>
			<CardBody>
				{ notice && (
					<Notice
						status={ notice.status }
						onRemove={ () => setNotice( null ) }
					>
						{ notice.message }
					</Notice>
				) }
				<p>
					{ __(
						'Reminds a team member once to share the week’s events. You choose the day; they choose the channels and the hour on their own preferences page.',
						'fair-events-experimental'
					) }
				</p>
				{ saved && (
					<>
						<p>
							{ sprintf(
								/* translators: 1: team member name, 2: date and time */
								__(
									'Next chance to send to %1$s: %2$s.',
									'fair-events-experimental'
								),
								saved.member_name,
								saved.next_send
							) }
						</p>
						{ status.detail && (
							<Notice
								status={
									'warning' === status.tone
										? 'warning'
										: 'info'
								}
								isDismissible={ false }
							>
								{ status.detail }
							</Notice>
						) }
						{ 0 < saved.sends.length && (
							<SendList sends={ saved.sends } />
						) }
						{ 0 === saved.sends.length && (
							<ChannelList channels={ saved.channels } />
						) }
					</>
				) }
				{ locked && (
					<p className="description">
						{ __(
							'It has started to go out, so it can only be removed.',
							'fair-events-experimental'
						) }
					</p>
				) }

				{ ! locked && (
					<>
						<div className="fair-whatsapp-reminders__fields">
							<SelectControl
								label={ __(
									'Remind',
									'fair-events-experimental'
								) }
								value={ draft.member_id }
								options={ [
									{
										value: '',
										label: __(
											'Choose a team member',
											'fair-events-experimental'
										),
									},
									...members.map( ( shown ) => ( {
										value: String( shown.id ),
										label: shown.opted_in
											? shown.name
											: sprintf(
													/* translators: %s: team member name */
													__(
														'%s — no channel turned on',
														'fair-events-experimental'
													),
													shown.name
												),
									} ) ),
								] }
								onChange={ change( 'member_id' ) }
								help={
									teamMembersUrl ? (
										<a
											href={
												member
													? `${ teamMembersUrl }&member_id=${ member.id }`
													: teamMembersUrl
											}
										>
											{ member
												? __(
														'Open their preferences link',
														'fair-events-experimental'
													)
												: __(
														'Open Team members',
														'fair-events-experimental'
													) }
										</a>
									) : null
								}
							/>
							<TextControl
								type="date"
								label={ __(
									'Date',
									'fair-events-experimental'
								) }
								min={ today }
								value={ draft.send_date }
								onChange={ change( 'send_date' ) }
								help={
									member
										? sprintf(
												/* translators: 1: start time, 2: end time, e.g. "09:00" and "10:00" */
												__(
													'Sent between %1$s and %2$s, the hour they chose. If that hour is missed, it goes out the next day.',
													'fair-events-experimental'
												),
												`${ String(
													member.hour
												).padStart( 2, '0' ) }:00`,
												`${ String(
													( member.hour + 1 ) % 24
												).padStart( 2, '0' ) }:00`
											)
										: null
								}
							/>
						</div>
						{ member &&
							( ! saved || saved.member_id !== member.id ) && (
								<ChannelList channels={ member.channels } />
							) }
						{ whatsappOn && (
							<SelectControl
								label={ __(
									'WhatsApp template',
									'fair-events-experimental'
								) }
								value={ draft.template }
								options={ [
									{
										value: '',
										label: __(
											'No template',
											'fair-events-experimental'
										),
									},
									...templateOptions.map( ( template ) => ( {
										value: templateKey( template ),
										label: sprintf(
											/* translators: 1: template name, 2: template language code */
											__(
												'%1$s (%2$s)',
												'fair-events-experimental'
											),
											template.name,
											template.language
										),
									} ) ),
								] }
								onChange={ change( 'template' ) }
								help={
									templates.error ||
									__(
										'Only used if they chose WhatsApp. Lists approved templates whose button opens this feed’s summary.',
										'fair-events-experimental'
									)
								}
							/>
						) }
					</>
				) }

				<div className="fair-whatsapp-reminders__actions">
					{ ! locked && (
						<Button
							variant="primary"
							onClick={ save }
							isBusy={ pending }
							disabled={ pending || !! problem }
						>
							{ weeklyOn
								? __(
										'Replace weekly reminder…',
										'fair-events-experimental'
									)
								: __(
										'Save date reminder',
										'fair-events-experimental'
									) }
						</Button>
					) }
					{ saved && (
						<Button
							variant="secondary"
							isDestructive
							disabled={ pending }
							onClick={ () => removal.open( saved ) }
						>
							{ __(
								'Remove date reminder',
								'fair-events-experimental'
							) }
						</Button>
					) }
				</div>
				{ ! locked && problem && (
					<p className="description fair-whatsapp-reminders__problem">
						{ problem }
					</p>
				) }
			</CardBody>

			{ conversion.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: event feed name */
						__(
							'Replace weekly reminder — %s',
							'fair-events-experimental'
						),
						feed.name
					) }
					confirmLabel={ __(
						'Replace weekly reminder',
						'fair-events-experimental'
					) }
					isBusy={ conversion.isBusy }
					error={ conversion.error }
					onConfirm={ () =>
						conversion.run( () => put( true ), failed )
					}
					onCancel={ conversion.close }
				>
					<p>
						{ sprintf(
							/* translators: 1: event feed name, 2: team member name */
							__(
								'The weekly WhatsApp reminder for %1$s is turned off, and %2$s is reminded once on the date you chose, on the channels they turned on. The weekly settings, consent and history are kept, so you can turn it on again later.',
								'fair-events-experimental'
							),
							feed.name,
							member?.name || ''
						) }
					</p>
				</ConfirmActionModal>
			) }
			{ removal.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: event feed name */
						__(
							'Remove date reminder — %s',
							'fair-events-experimental'
						),
						feed.name
					) }
					confirmLabel={ __(
						'Remove date reminder',
						'fair-events-experimental'
					) }
					isDestructive
					isBusy={ removal.isBusy }
					error={ removal.error }
					onConfirm={ remove }
					onCancel={ removal.close }
				>
					<p>
						{ sprintf(
							/* translators: 1: team member name, 2: date */
							__(
								'%1$s will not be reminded for %2$s. Messages already sent stay in the history.',
								'fair-events-experimental'
							),
							removal.target.member_name,
							removal.target.send_date_local
						) }
					</p>
				</ConfirmActionModal>
			) }
		</Card>
	);
}
