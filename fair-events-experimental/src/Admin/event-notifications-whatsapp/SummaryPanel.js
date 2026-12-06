/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __ } from '@wordpress/i18n';
import { useRef, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	TextareaControl,
	TextControl,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import CopyUrlButton from '../components/CopyUrlButton.js';
import { PATH, summaryProblem } from '../whatsapp-reminders/model.js';

const NOTE_ID = 'fair-whatsapp-feed-summary-unavailable';

/** Longest title and text the server accepts, in characters. */
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;

/**
 * The saved wording of a feed's summary, as the form edits it.
 *
 * @param {Object} feed Feed from the API.
 * @return {Object} `title`, `header` and `footer`; '' uses the default.
 */
export function wordingFromFeed( feed ) {
	const wording = feed?.summary?.wording || {};
	return {
		title: wording.title || '',
		header: wording.header || '',
		footer: wording.footer || '',
	};
}

/**
 * A feed's copy-and-paste weekly summary: a button that opens it and one
 * that copies its link, or why it is unavailable and where to fix that,
 * then the wording the organizer gives the message.
 *
 * The summary needs no WhatsApp connection and no reminder: opening or
 * copying sends nothing. Its wording is saved with its own button, so
 * saving it never touches the reminder below, and the reverse.
 *
 * @param {Object}      props
 * @param {Object}      props.feed       Feed from the API, with `summary`.
 * @param {string|null} props.sourcesUrl Event Feeds page, when available.
 * @param {Object}      props.wording    Wording shown: the draft, or the saved one.
 * @param {boolean}     props.dirty      Whether the wording differs from the saved one.
 * @param {Function}    props.onWording  Receives the next wording draft.
 * @param {Function}    props.onSaved    Receives the feed as saved.
 * @return {JSX.Element} The panel.
 */
export default function SummaryPanel( {
	feed,
	sourcesUrl,
	wording,
	dirty,
	onWording,
	onSaved,
} ) {
	const problem = summaryProblem( feed );
	const fixUrl = feed.feed_url || sourcesUrl;
	const [ pending, setPending ] = useState( false );
	const [ notice, setNotice ] = useState( null );
	const busy = useRef( false );

	const change = ( field ) => ( value ) =>
		onWording( { ...wording, [ field ]: value } );

	const save = async () => {
		if ( busy.current ) {
			return;
		}
		busy.current = true;
		setPending( true );
		setNotice( null );
		try {
			const next = await apiFetch( {
				path: `${ PATH }/${ feed.source_id }/summary`,
				method: 'PUT',
				data: wording,
			} );
			onSaved( next );
			setNotice( {
				status: 'success',
				message: __(
					'Summary wording saved. Open the WhatsApp summary to see the message.',
					'fair-events-experimental'
				),
			} );
		} catch ( error ) {
			setNotice( {
				status: 'error',
				message:
					error?.message ||
					error?.data?.message ||
					__(
						'The summary wording could not be saved. Your changes are kept; try again.',
						'fair-events-experimental'
					),
			} );
		}
		busy.current = false;
		setPending( false );
	};

	return (
		<Card className="fair-whatsapp-feed__summary">
			<CardHeader>
				<h3>
					{ __(
						'Weekly summary to share',
						'fair-events-experimental'
					) }
					{ dirty && (
						<span className="fair-whatsapp-reminders__unsaved">
							{ __(
								'Unsaved changes',
								'fair-events-experimental'
							) }
						</span>
					) }
				</h3>
			</CardHeader>
			<CardBody>
				<p>
					{ __(
						'Opens this week’s events of the feed as a WhatsApp message, ready to copy and post in the community by hand. Share the link with whoever posts it; they need no WordPress account.',
						'fair-events-experimental'
					) }
				</p>
				<div className="fair-whatsapp-feed__summary-actions">
					{ problem ? (
						<Button
							variant="primary"
							disabled
							accessibleWhenDisabled
							aria-describedby={ NOTE_ID }
						>
							{ __(
								'Open WhatsApp summary',
								'fair-events-experimental'
							) }
						</Button>
					) : (
						<>
							<Button
								variant="primary"
								href={ feed.summary_url }
								target="_blank"
								rel="noopener noreferrer"
							>
								{ __(
									'Open WhatsApp summary',
									'fair-events-experimental'
								) }
								<span className="screen-reader-text">
									{ __(
										'(opens in a new tab)',
										'fair-events-experimental'
									) }
								</span>
								<span aria-hidden="true">&nbsp;&#8599;</span>
							</Button>
							<CopyUrlButton
								url={ feed.summary_url }
								size="default"
								label={ __(
									'Copy link',
									'fair-events-experimental'
								) }
								tooltip={ __(
									'Copy the weekly summary link',
									'fair-events-experimental'
								) }
							/>
						</>
					) }
				</div>
				{ problem ? (
					<p
						id={ NOTE_ID }
						className="fair-whatsapp-feed__summary-note"
					>
						{ problem }{ ' ' }
						{ fixUrl && (
							<a href={ fixUrl }>
								{ __(
									'Open the feed in Event Feeds',
									'fair-events-experimental'
								) }
							</a>
						) }
					</p>
				) : (
					<p className="description fair-whatsapp-feed__summary-url">
						{ feed.summary_url }
					</p>
				) }

				<div className="fair-whatsapp-feed__wording">
					<h4>
						{ __( 'Message wording', 'fair-events-experimental' ) }
					</h4>
					<p className="description">
						{ __(
							'The message starts with its title, the page link and the week’s dates. Your text goes above and below the list of events.',
							'fair-events-experimental'
						) }
					</p>
					{ notice && (
						<Notice
							status={ notice.status }
							onRemove={ () => setNotice( null ) }
						>
							{ notice.message }
						</Notice>
					) }
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __(
							'Message title',
							'fair-events-experimental'
						) }
						help={ __(
							'Leave empty to use the title of the feed’s page.',
							'fair-events-experimental'
						) }
						value={ wording.title }
						onChange={ change( 'title' ) }
						maxLength={ MAX_TITLE_LENGTH }
					/>
					<TextareaControl
						__nextHasNoMarginBottom
						label={ __(
							'Text above the list of events',
							'fair-events-experimental'
						) }
						help={ __(
							'Optional. Plain text; line breaks are kept.',
							'fair-events-experimental'
						) }
						value={ wording.header }
						onChange={ change( 'header' ) }
						maxLength={ MAX_TEXT_LENGTH }
						rows={ 4 }
					/>
					<TextareaControl
						__nextHasNoMarginBottom
						label={ __(
							'Text below the list of events',
							'fair-events-experimental'
						) }
						help={ __(
							'Optional. Plain text; line breaks are kept.',
							'fair-events-experimental'
						) }
						value={ wording.footer }
						onChange={ change( 'footer' ) }
						maxLength={ MAX_TEXT_LENGTH }
						rows={ 4 }
					/>
					<div className="fair-whatsapp-feed__wording-actions">
						<Button
							variant="secondary"
							onClick={ save }
							isBusy={ pending }
							aria-disabled={ pending }
						>
							{ __(
								'Save summary wording',
								'fair-events-experimental'
							) }
						</Button>
					</div>
				</div>
			</CardBody>
		</Card>
	);
}
