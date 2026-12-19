/**
 * My Marketing Tasks page - what completes a task (#2746)
 *
 * A task with a Ready to publish item shows the assigned version's files
 * and text to download and copy, and a form noting where it was published.
 * Any other task is marked as done by hand. Plain elements only: the page
 * doesn't load the admin component stack.
 *
 * @package FairEventsExperimental
 */

import { __, sprintf } from '@wordpress/i18n';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import { channelName, channelOptions } from '../../utils/marketingChannels.js';
import { imageSaving } from '../marketing-assets/model.js';
import { copyText, hasMeaningfulText } from '../marketing-occasion/model.js';
import {
	publicationBlocker,
	recordPublication,
	setCompletion,
} from './model.js';

const BLOCK = 'fair-marketing-tasks';

/**
 * Error of the last change.
 *
 * @param {Object} props         Component props.
 * @param {string} props.message Message, or an empty string.
 * @return {JSX.Element|null} Error.
 */
const ActionError = ( { message } ) =>
	message ? (
		<p
			role="alert"
			className={ `${ BLOCK }__notice ${ BLOCK }__notice--error` }
		>
			{ message }
		</p>
	) : null;

/**
 * Name of a file in its version, e.g. "Frame 2".
 *
 * @param {Object} file Media item.
 * @return {string} Name.
 */
function fileName( file ) {
	switch ( file.role ) {
		case 'frame':
			return sprintf(
				/* translators: %d: frame number, from 1 */
				__( 'Frame %d', 'fair-events-experimental' ),
				file.position
			);
		case 'still':
			return sprintf(
				/* translators: %d: still number, from 1 */
				__( 'Still %d', 'fair-events-experimental' ),
				file.position
			);
		case 'video':
			return __( 'Video', 'fair-events-experimental' );
		default:
			return __( 'Image', 'fair-events-experimental' );
	}
}

/**
 * One file with its download link. A file on another domain opens instead,
 * as browsers don't download those.
 *
 * @param {Object} props      Component props.
 * @param {Object} props.file Media item.
 * @return {JSX.Element} File.
 */
function MediaFile( { file } ) {
	const name = fileName( file );
	if ( ! file.available || ! file.url ) {
		return (
			<p className={ `${ BLOCK }__notice` }>
				{ sprintf(
					/* translators: %s: file, e.g. "Frame 2" */
					__(
						'%s is no longer available. Ask an organizer.',
						'fair-events-experimental'
					),
					name
				) }
			</p>
		);
	}
	const saving = imageSaving( file.url, window.location.origin );
	return (
		<figure className={ `${ BLOCK }__file` }>
			{ 'video' === file.role ? (
				// eslint-disable-next-line jsx-a11y/media-has-caption -- Organizer uploads carry no caption track.
				<video src={ file.url } controls preload="metadata" />
			) : (
				<img src={ file.url } alt={ name } />
			) }
			<figcaption>
				{ saving.download ? (
					<a href={ file.url } download={ saving.filename || true }>
						{ sprintf(
							/* translators: %s: file, e.g. "Frame 2" */
							__( 'Download: %s', 'fair-events-experimental' ),
							name
						) }
					</a>
				) : (
					<a
						href={ file.url }
						target="_blank"
						rel="noopener noreferrer"
					>
						{ sprintf(
							/* translators: %s: file, e.g. "Frame 2" */
							__( 'Open: %s', 'fair-events-experimental' ),
							name
						) }
					</a>
				) }
			</figcaption>
		</figure>
	);
}

/**
 * The text to publish with its copy button.
 *
 * @param {Object}   props          Component props.
 * @param {Object}   props.item     Item.
 * @param {string}   props.copied   Outcome of the last copy.
 * @param {Function} props.dispatch Reducer dispatch.
 * @return {JSX.Element|null} Text.
 */
function ItemText( { item, copied, dispatch } ) {
	if ( ! hasMeaningfulText( item.text ) ) {
		return null;
	}
	const copy = async () => {
		dispatch( { type: 'copied', result: '' } );
		try {
			await copyText( item );
			dispatch( { type: 'copied', result: 'ok' } );
		} catch {
			dispatch( { type: 'copied', result: 'error' } );
		}
	};
	return (
		<>
			{ 'html' === item.text_format ? (
				<div
					className={ `${ BLOCK }__text` }
					// Sanitized on the server when saved.
					// eslint-disable-next-line react/no-danger
					dangerouslySetInnerHTML={ { __html: item.text } }
				/>
			) : (
				<p className={ `${ BLOCK }__text ${ BLOCK }__text--plain` }>
					{ item.text }
				</p>
			) }
			<p>
				<button
					type="button"
					className={ `${ BLOCK }__button` }
					onClick={ () => void copy() }
				>
					{ __( 'Copy text', 'fair-events-experimental' ) }
				</button>{ ' ' }
				<span role="status">
					{ 'ok' === copied &&
						__( 'Copied.', 'fair-events-experimental' ) }
					{ 'error' === copied &&
						__(
							'Copying is not available in this browser. Select the text and copy it.',
							'fair-events-experimental'
						) }
				</span>
			</p>
		</>
	);
}

/**
 * Form noting where the item was published.
 *
 * @param {Object}   props          Component props.
 * @param {Object}   props.state    Page state.
 * @param {Function} props.dispatch Reducer dispatch.
 * @return {JSX.Element} Form.
 */
function PublicationForm( { state, dispatch } ) {
	const { data: task, form, fieldErrors } = state;
	const busy = '' !== state.busy;
	const blocker = publicationBlocker( form, task.today );
	const reasons = {
		channel: __(
			'Choose where you published it.',
			'fair-events-experimental'
		),
		date: __(
			'Enter the date you published it.',
			'fair-events-experimental'
		),
		future: __(
			'The date cannot be in the future.',
			'fair-events-experimental'
		),
	};
	const set = ( field ) => ( event ) =>
		dispatch( {
			type: 'edited',
			changes: { [ field ]: event.target.value },
		} );
	const submit = ( event ) => {
		event.preventDefault();
		if ( busy || blocker ) {
			return;
		}
		void recordPublication(
			task,
			form,
			dispatch,
			__(
				'The publication could not be recorded. Check your connection and try again.',
				'fair-events-experimental'
			)
		);
	};
	const field = ( name, label, control ) => (
		<p className={ `${ BLOCK }__field` }>
			<label htmlFor={ `${ BLOCK }-${ name }` }>{ label }</label>
			{ control }
		</p>
	);
	const props = ( name ) => ( {
		id: `${ BLOCK }-${ name }`,
		value: form[ name ],
		onChange: set( name ),
		disabled: busy,
		'aria-invalid': !! fieldErrors[ name ],
	} );

	return (
		<form
			className={ `${ BLOCK }__form` }
			onSubmit={ submit }
			noValidate
		>
			<h3 className={ `${ BLOCK }__section-title` }>
				{ __( 'Record the publication', 'fair-events-experimental' ) }
			</h3>
			<p>
				{ task.channel
					? sprintf(
							/* translators: %s: channel, e.g. "Instagram story" */
							__(
								'Post it yourself first, then note it here. The task is done once you record it on: %s.',
								'fair-events-experimental'
							),
							channelName( task.channel )
						)
					: __(
							'Post it yourself first, then note here where and when. The task is done once you record it.',
							'fair-events-experimental'
						) }
			</p>
			{ field(
				'channel',
				__( 'Published on', 'fair-events-experimental' ),
				<select { ...props( 'channel' ) }>
					<option value="">
						{ __( 'Choose a channel', 'fair-events-experimental' ) }
					</option>
					{ channelOptions().map( ( option ) => (
						<option key={ option.value } value={ option.value }>
							{ option.label }
						</option>
					) ) }
				</select>
			) }
			{ task.channel &&
				form.channel &&
				form.channel !== task.channel && (
					<p className={ `${ BLOCK }__notice` }>
						{ sprintf(
							/* translators: %s: channel, e.g. "Instagram story" */
							__(
								'This is kept, but the task stays open until you record it on: %s.',
								'fair-events-experimental'
							),
							channelName( task.channel )
						) }
					</p>
				) }
			{ field(
				'published_on',
				__( 'Date', 'fair-events-experimental' ),
				<input
					type="date"
					max={ task.today }
					{ ...props( 'published_on' ) }
				/>
			) }
			{ field(
				'url',
				__( 'Link to the post (optional)', 'fair-events-experimental' ),
				<input
					type="url"
					placeholder="https://"
					{ ...props( 'url' ) }
				/>
			) }
			<ActionError message={ state.actionError } />
			<p>
				<button
					type="submit"
					className={ `${ BLOCK }__button` }
					disabled={ busy || '' !== blocker }
					aria-describedby={
						blocker ? `${ BLOCK }-blocker` : undefined
					}
				>
					{ busy
						? __( 'Saving…', 'fair-events-experimental' )
						: __(
								'Record publication',
								'fair-events-experimental'
							) }
				</button>{ ' ' }
				{ blocker && (
					<span id={ `${ BLOCK }-blocker` }>
						{ reasons[ blocker ] }
					</span>
				) }
			</p>
		</form>
	);
}

/**
 * The assigned version of a Ready to publish item, and its publications.
 *
 * @param {Object}   props          Component props.
 * @param {Object}   props.state    Page state.
 * @param {Function} props.dispatch Reducer dispatch.
 * @return {JSX.Element} Item.
 */
export function TaskItem( { state, dispatch } ) {
	const task = state.data;
	const { item, publications } = task;
	const available = 'available' === item.status;
	return (
		<>
			<h3 className={ `${ BLOCK }__section-title` }>
				{ sprintf(
					/* translators: %s: item name */
					__( 'To publish: %s', 'fair-events-experimental' ),
					item.label
				) }
			</h3>
			{ ! available && (
				<p className={ `${ BLOCK }__notice` }>
					{ 'feature_off' === item.status
						? __(
								'The files and text are not available now: an organizer turned marketing items off.',
								'fair-events-experimental'
							)
						: __(
								'This item was removed. Ask an organizer what to publish instead.',
								'fair-events-experimental'
							) }
				</p>
			) }
			{ available && item.outdated && ! task.completed && (
				<p className={ `${ BLOCK }__notice` }>
					{ __(
						'The organizers approved a newer version of this item. Ask them to update the task before you publish it.',
						'fair-events-experimental'
					) }
				</p>
			) }
			{ available && (
				<>
					<div className={ `${ BLOCK }__files` }>
						{ item.media.map( ( file ) => (
							<MediaFile
								key={ `${ file.role }-${ file.position }` }
								file={ file }
							/>
						) ) }
					</div>
					<ItemText
						item={ item }
						copied={ state.copied }
						dispatch={ dispatch }
					/>
				</>
			) }
			<div role="status">
				{ 'publication' === state.done && (
					<p className={ `${ BLOCK }__notice` }>
						{ task.completed
							? __(
									'Publication recorded. This task is done.',
									'fair-events-experimental'
								)
							: __(
									'Publication recorded. This task is still open.',
									'fair-events-experimental'
								) }
					</p>
				) }
			</div>
			{ publications.length > 0 && (
				<>
					<h3 className={ `${ BLOCK }__section-title` }>
						{ __( 'Published', 'fair-events-experimental' ) }
					</h3>
					<ul>
						{ publications.map( ( publication ) => (
							<li key={ publication.id }>
								{ sprintf(
									/* translators: 1: channel, e.g. "Instagram story", 2: date, 3: person's name */
									__(
										'%1$s on %2$s, by %3$s',
										'fair-events-experimental'
									),
									channelName( publication.channel ),
									formatDateOnly( publication.published_on ),
									publication.published_by
								) }{ ' ' }
								{ publication.url && (
									<a
										href={ publication.url }
										target="_blank"
										rel="noopener noreferrer"
									>
										{ __(
											'Open post',
											'fair-events-experimental'
										) }
									</a>
								) }
							</li>
						) ) }
					</ul>
					<p>
						{ __(
							'Something wrong here? An organizer can correct it.',
							'fair-events-experimental'
						) }
					</p>
				</>
			) }
			{ available && ! task.completed && (
				<PublicationForm state={ state } dispatch={ dispatch } />
			) }
		</>
	);
}

/**
 * Marks a task with instructions only as done or not done.
 *
 * @param {Object}   props          Component props.
 * @param {Object}   props.state    Page state.
 * @param {Function} props.dispatch Reducer dispatch.
 * @return {JSX.Element} Button and outcome.
 */
export function TaskCompletion( { state, dispatch } ) {
	const task = state.data;
	const busy = '' !== state.busy;
	const label = task.completed
		? __( 'Mark as not done', 'fair-events-experimental' )
		: __( 'Mark as done', 'fair-events-experimental' );
	return (
		<div className={ `${ BLOCK }__form` }>
			<ActionError message={ state.actionError } />
			<button
				type="button"
				className={ `${ BLOCK }__button` }
				disabled={ busy }
				onClick={ () =>
					void setCompletion(
						task,
						! task.completed,
						dispatch,
						__(
							'The task could not be saved. Check your connection and try again.',
							'fair-events-experimental'
						)
					)
				}
			>
				{ busy ? __( 'Saving…', 'fair-events-experimental' ) : label }
			</button>{ ' ' }
			<span role="status">
				{ 'completion' === state.done &&
					( task.completed
						? __(
								'Saved. This task is done.',
								'fair-events-experimental'
							)
						: __(
								'Saved. This task is open again.',
								'fair-events-experimental'
							) ) }
			</span>
		</div>
	);
}
