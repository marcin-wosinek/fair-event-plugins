/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { __, _n, sprintf } from '@wordpress/i18n';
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

/** Longest title, text, link and event line the server accepts, in characters. */
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;
const MAX_LINK_LENGTH = 2000;
const MAX_TEMPLATE_LENGTH = 500;

/** Placeholders an event line may use, as SummaryWording::PLACEHOLDERS. */
export const PLACEHOLDERS = [ 'weekday', 'time', 'title', 'url' ];

/** The ticket's example event line (#2581). */
const EXAMPLE_TEMPLATE = '* *{weekday}, {time}, {title}:* {url}';

const LINK_ERROR_ID = 'fair-whatsapp-feed-agenda-link-error';
const TEMPLATE_ERROR_ID = 'fair-whatsapp-feed-line-template-error';

/**
 * The saved wording of a feed's summary, as the form edits it.
 *
 * @param {Object} feed Feed from the API.
 * @return {Object} `title`, `header`, `footer`, `link` and
 *                  `line_template`; '' uses the default.
 */
export function wordingFromFeed( feed ) {
	const wording = feed?.summary?.wording || {};
	return {
		title: wording.title || '',
		header: wording.header || '',
		footer: wording.footer || '',
		link: wording.link || '',
		line_template: wording.line_template || '',
	};
}

/**
 * Placeholders of an event line that are not supported, in order of first
 * use: `{name}` with letters and underscores is a placeholder, any other
 * braces are text. Mirrors SummaryWording::unknown_placeholders().
 *
 * @param {string} template Event line.
 * @return {string[]} Unknown placeholder names.
 */
export function unknownPlaceholders( template ) {
	const unknown = [];
	for ( const [ , name ] of ( template || '' ).matchAll(
		/\{([A-Za-z_]+)\}/g
	) ) {
		if ( ! PLACEHOLDERS.includes( name ) && ! unknown.includes( name ) ) {
			unknown.push( name );
		}
	}
	return unknown;
}

/**
 * Whether an agenda link is empty or a full HTTP(S) address, as the
 * server checks it.
 *
 * @param {string} link Agenda link.
 * @return {boolean} Whether it can be saved.
 */
export function validLink( link ) {
	const value = ( link || '' ).trim();
	if ( '' === value ) {
		return true;
	}
	if ( /\s/.test( value ) ) {
		return false;
	}
	try {
		const url = new URL( value );
		return [ 'http:', 'https:' ].includes( url.protocol ) && !! url.host;
	} catch {
		return false;
	}
}

const braces = ( names ) => names.map( ( name ) => `{${ name }}` ).join( ', ' );

/**
 * Why an event line can't be saved, or '' when it can.
 *
 * @param {string} template Event line.
 * @return {string} Error message.
 */
function templateError( template ) {
	if ( /[\r\n]/.test( template || '' ) ) {
		return __(
			'Write the event line on a single line.',
			'fair-events-experimental'
		);
	}
	const unknown = unknownPlaceholders( template );
	if ( ! unknown.length ) {
		return '';
	}
	return sprintf(
		/* translators: 1: unknown placeholders, e.g. "{date}", 2: supported placeholders */
		_n(
			'%1$s is not an available placeholder. Use %2$s.',
			'%1$s are not available placeholders. Use %2$s.',
			unknown.length,
			'fair-events-experimental'
		),
		braces( unknown ),
		braces( PLACEHOLDERS )
	);
}

/**
 * An inline field error, read with the field.
 *
 * @param {Object} props
 * @param {string} props.id      Element ID.
 * @param {string} props.message Error message.
 * @return {JSX.Element} The error.
 */
function FieldError( { id, message } ) {
	return (
		<span id={ id } className="fair-whatsapp-feed__field-error">
			{ message }
		</span>
	);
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
 * @param {Function}    props.onSaved    Receives the feed as saved and the wording sent.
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

	const linkError = validLink( wording.link )
		? ''
		: __(
				'Enter a full web address starting with http:// or https://, or leave it empty.',
				'fair-events-experimental'
			);
	const lineError = templateError( wording.line_template );
	const templateOutdated =
		false === feed?.summary?.line_template_supported &&
		'' !== wording.line_template.trim();

	const save = async () => {
		if ( busy.current ) {
			return;
		}
		if ( linkError || lineError ) {
			setNotice( {
				status: 'error',
				message: __(
					'Correct the highlighted fields, then save again.',
					'fair-events-experimental'
				),
			} );
			return;
		}
		busy.current = true;
		setPending( true );
		setNotice( null );
		const sent = wording;
		try {
			const next = await apiFetch( {
				path: `${ PATH }/${ feed.source_id }/summary`,
				method: 'PUT',
				data: sent,
			} );
			onSaved( next, sent );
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
							'The message starts with its title, the agenda link and the week’s dates. Your text goes above and below the list of events, which has one line per event.',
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
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						type="url"
						label={ __(
							'Agenda link',
							'fair-events-experimental'
						) }
						help={
							linkError ? (
								<FieldError
									id={ LINK_ERROR_ID }
									message={ linkError }
								/>
							) : (
								__(
									'Shown next to the title, e.g. your events page. Leave empty to use the link of the feed’s page.',
									'fair-events-experimental'
								)
							)
						}
						aria-invalid={ linkError ? true : undefined }
						value={ wording.link }
						onChange={ change( 'link' ) }
						maxLength={ MAX_LINK_LENGTH }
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
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						className="fair-whatsapp-feed__line-template"
						label={ __( 'Event line', 'fair-events-experimental' ) }
						help={
							lineError ? (
								<FieldError
									id={ TEMPLATE_ERROR_ID }
									message={ lineError }
								/>
							) : (
								sprintf(
									/* translators: 1: placeholders, e.g. "{weekday}, {time}", 2: example event line */
									__(
										'One line per event, written with %1$s. For example, %2$s gives a bulleted line with the day, time and title in bold, followed by the event’s link. Leave empty to use the standard lines.',
										'fair-events-experimental'
									),
									braces( PLACEHOLDERS ),
									EXAMPLE_TEMPLATE
								)
							)
						}
						aria-invalid={ lineError ? true : undefined }
						value={ wording.line_template }
						onChange={ change( 'line_template' ) }
						maxLength={ MAX_TEMPLATE_LENGTH }
						spellCheck={ false }
					/>
					{ templateOutdated && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'This site’s Fair Events plugin can’t fill in an event line yet, so the summary uses the standard lines. Update Fair Events to use your saved event line.',
								'fair-events-experimental'
							) }
						</Notice>
					) }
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
