/**
 * Publication records of Ready to publish items (#2746): the dialogs that
 * record, correct and remove one, and the published version they keep.
 * Shared by the Marketing tab, occasions and the publication history.
 *
 * Recording is a note about something already posted by hand. It sends and
 * publishes nothing.
 *
 * @package FairEventsExperimental
 */

import { useRef, useState } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	SelectControl,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import ConfirmActionModal, { useConfirmAction } from './ConfirmActionModal.js';
import {
	MediaView,
	TextView,
} from '../manage-event-marketing-assets/WorkflowViews.js';
import { channelName, channelOptions } from '../../utils/marketingChannels.js';

const recordPath = ( id ) => `/fair-events/v1/marketing-publications/${ id }`;

/**
 * "Instagram story on Dec 19, 2026".
 *
 * @param {Object} record Record.
 * @return {string} Text.
 */
export const placeText = ( record ) =>
	sprintf(
		/* translators: 1: channel, e.g. "Instagram story", 2: date */
		__( '%1$s on %2$s', 'fair-events-experimental' ),
		channelName( record.channel ),
		formatDateOnly( record.published_on )
	);

/**
 * Fields still to fix before a record can be saved.
 *
 * @param {Object} form  Form.
 * @param {string} today Today in the site's time zone.
 * @return {string} Reason, or an empty string.
 */
export function recordBlocker( form, today ) {
	if ( ! form.channel ) {
		return __(
			'Choose where it was published.',
			'fair-events-experimental'
		);
	}
	if ( ! /^\d{4}-\d{2}-\d{2}$/.test( form.published_on ) ) {
		return __(
			'Enter the date it was published.',
			'fair-events-experimental'
		);
	}
	if ( today && form.published_on > today ) {
		return __(
			'The date cannot be in the future.',
			'fair-events-experimental'
		);
	}
	if ( ! form.published_by.trim() ) {
		return __( 'Enter who published it.', 'fair-events-experimental' );
	}
	return '';
}

/**
 * The version a record keeps: its files in order, and its text.
 *
 * @param {Object} props        Props.
 * @param {Object} props.record Record.
 * @return {JSX.Element} Version.
 */
export function RecordedVersion( { record } ) {
	return (
		<>
			<MediaView kind={ record.item.kind } media={ record.media } />
			{ record.media
				.filter( ( item ) => ! item.file?.available && item.filename )
				.map( ( item ) => (
					<p
						key={ `${ item.role }-${ item.position }` }
						className="fair-events-marketing-hint"
					>
						{ sprintf(
							/* translators: %s: file name */
							__(
								'Unavailable file: %s',
								'fair-events-experimental'
							),
							item.filename
						) }
					</p>
				) ) }
			<TextView text={ record.text } format={ record.text_format } />
		</>
	);
}

/**
 * Record or correct dialog.
 *
 * @param {Object}   props           Props.
 * @param {string}   props.title     Title, naming the item.
 * @param {string}   props.intro     What saving does.
 * @param {Object}   props.initial   Initial form.
 * @param {string}   props.today     Today in the site's time zone.
 * @param {string}   props.saveLabel Label of the save button.
 * @param {Function} props.onSave    Saves a form; rejects on failure.
 * @param {Function} props.onCancel  Closes.
 * @return {JSX.Element} Dialog.
 */
function RecordModal( {
	title,
	intro,
	initial,
	today,
	saveLabel,
	onSave,
	onCancel,
} ) {
	const [ form, setForm ] = useState( initial );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( null );
	const submitting = useRef( false );
	const set = ( field ) => ( value ) =>
		setForm( ( current ) => ( { ...current, [ field ]: value || '' } ) );
	const fieldErrors = error?.data?.params || {};
	const blocker = recordBlocker( form, today );

	const submit = async ( event ) => {
		event.preventDefault();
		if ( submitting.current || blocker ) {
			return;
		}
		submitting.current = true;
		setBusy( true );
		setError( null );
		try {
			await onSave( form );
		} catch ( err ) {
			setError( err || {} );
			setBusy( false );
		} finally {
			submitting.current = false;
		}
	};

	return (
		<Modal
			title={ title }
			onRequestClose={ () => {
				if ( ! busy ) {
					onCancel();
				}
			} }
			isDismissible={ ! busy }
			shouldCloseOnEsc={ ! busy }
			shouldCloseOnClickOutside={ ! busy }
			style={ { maxWidth: '560px', width: '100%' } }
			className="fair-events-publication-modal"
		>
			<form onSubmit={ submit } noValidate>
				<VStack spacing={ 4 }>
					<p style={ { margin: 0 } }>{ intro }</p>
					<SelectControl
						label={ __(
							'Published on (required)',
							'fair-events-experimental'
						) }
						value={ form.channel }
						options={ [
							{
								value: '',
								label: __(
									'Choose a channel',
									'fair-events-experimental'
								),
							},
							...channelOptions(),
						] }
						onChange={ set( 'channel' ) }
						help={ fieldErrors.channel || undefined }
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextControl
						type="date"
						label={ __(
							'Date (required)',
							'fair-events-experimental'
						) }
						value={ form.published_on }
						max={ today || undefined }
						onChange={ set( 'published_on' ) }
						help={ fieldErrors.published_on || undefined }
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextControl
						label={ __(
							'Published by (required)',
							'fair-events-experimental'
						) }
						value={ form.published_by }
						maxLength={ 191 }
						onChange={ set( 'published_by' ) }
						help={ fieldErrors.published_by || undefined }
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextControl
						type="url"
						label={ __(
							'Link to the post',
							'fair-events-experimental'
						) }
						value={ form.url }
						onChange={ set( 'url' ) }
						help={
							fieldErrors.url ||
							__(
								'Optional. Stories and statuses often have none.',
								'fair-events-experimental'
							)
						}
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ Object.keys( fieldErrors ).length
								? [
										...new Set(
											Object.values( fieldErrors )
										),
									].join( ' ' )
								: error.message ||
									__(
										'The publication could not be saved. Nothing was changed — try again.',
										'fair-events-experimental'
									) }
						</Notice>
					) }
					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							type="submit"
							isBusy={ busy }
							disabled={ busy || !! blocker }
							accessibleWhenDisabled
							aria-describedby={
								blocker
									? 'fair-events-publication-reason'
									: undefined
							}
						>
							{ busy
								? __( 'Saving…', 'fair-events-experimental' )
								: saveLabel }
						</Button>
						<Button
							variant="tertiary"
							onClick={ onCancel }
							disabled={ busy }
						>
							{ __( 'Cancel', 'fair-events-experimental' ) }
						</Button>
						{ blocker && (
							<span
								id="fair-events-publication-reason"
								className="fair-events-marketing-hint"
							>
								{ blocker }
							</span>
						) }
					</div>
				</VStack>
			</form>
		</Modal>
	);
}

/**
 * State of the publication dialogs: at most one is open.
 *
 * @return {Object} `{ saving, removal, record, correct, remove, closeSaving }`.
 */
export function usePublicationDialogs() {
	const [ saving, setSaving ] = useState( null );
	const removal = useConfirmAction();
	return {
		saving,
		removal,
		record: ( item ) => setSaving( { item } ),
		correct: ( record ) => setSaving( { record } ),
		remove: removal.open,
		closeSaving: () => setSaving( null ),
	};
}

/**
 * The open publication dialog, if any.
 *
 * @param {Object}   props           Props.
 * @param {Object}   props.dialogs   State from usePublicationDialogs().
 * @param {Object}   props.recording `{ today, publisher }` from the API.
 * @param {Function} [props.pathOf]  Create path of a deliverable.
 * @param {Function} props.onDone    Receives the message of a finished change.
 * @return {JSX.Element|null} Dialog.
 */
export function PublicationDialogs( { dialogs, recording, pathOf, onDone } ) {
	const { saving, removal } = dialogs;
	const today = recording?.today || '';

	if ( saving?.item ) {
		const { item } = saving;
		return (
			<RecordModal
				title={ sprintf(
					/* translators: %s: item name */
					__( 'Record publication — %s', 'fair-events-experimental' ),
					item.label
				) }
				intro={ __(
					'Note where and when the approved version was published. This sends no messages and publishes nothing.',
					'fair-events-experimental'
				) }
				initial={ {
					channel: '',
					published_on: today,
					published_by: recording?.publisher || '',
					url: '',
				} }
				today={ today }
				saveLabel={ __(
					'Record publication',
					'fair-events-experimental'
				) }
				onSave={ async ( form ) => {
					const saved = await apiFetch( {
						path: pathOf( item ),
						method: 'POST',
						data: { ...form, approval_id: item.publication.id },
					} );
					dialogs.closeSaving();
					await onDone(
						sprintf(
							/* translators: 1: item name, 2: channel and date, e.g. "Instagram story on Dec 19, 2026" */
							__(
								'Recorded: “%1$s”, %2$s.',
								'fair-events-experimental'
							),
							item.label,
							placeText( saved )
						)
					);
				} }
				onCancel={ dialogs.closeSaving }
			/>
		);
	}

	if ( saving?.record ) {
		const { record } = saving;
		return (
			<RecordModal
				title={ sprintf(
					/* translators: %s: item name */
					__(
						'Correct publication — %s',
						'fair-events-experimental'
					),
					record.item.label
				) }
				intro={
					record.task
						? sprintf(
								/* translators: %s: task title */
								__(
									'The recorded files and text stay as they are. The task “%s” reopens if the new channel is not the one it asks for.',
									'fair-events-experimental'
								),
								record.task.title
							)
						: __(
								'The recorded files and text stay as they are.',
								'fair-events-experimental'
							)
				}
				initial={ {
					channel: record.channel,
					published_on: record.published_on,
					published_by: record.published_by,
					url: record.url,
				} }
				today={ today }
				saveLabel={ __(
					'Save correction',
					'fair-events-experimental'
				) }
				onSave={ async ( form ) => {
					await apiFetch( {
						path: recordPath( record.id ),
						method: 'PATCH',
						data: form,
					} );
					dialogs.closeSaving();
					await onDone(
						sprintf(
							/* translators: %s: item name */
							__(
								'The publication of “%s” was corrected.',
								'fair-events-experimental'
							),
							record.item.label
						)
					);
				} }
				onCancel={ dialogs.closeSaving }
			/>
		);
	}

	const target = removal.target;
	if ( ! target ) {
		return null;
	}
	return (
		<ConfirmActionModal
			title={ sprintf(
				/* translators: %s: item name */
				__(
					'Remove publication record — %s',
					'fair-events-experimental'
				),
				target.item.label
			) }
			confirmLabel={ __( 'Remove record', 'fair-events-experimental' ) }
			busyLabel={ __( 'Removing…', 'fair-events-experimental' ) }
			isDestructive
			isBusy={ removal.isBusy }
			error={ removal.error }
			onConfirm={ () =>
				removal.run(
					async ( record ) => {
						await apiFetch( {
							path: recordPath( record.id ),
							method: 'DELETE',
						} );
						await onDone(
							sprintf(
								/* translators: %s: item name */
								__(
									'A publication record of “%s” was removed.',
									'fair-events-experimental'
								),
								record.item.label
							)
						);
					},
					__(
						'The record could not be removed. Nothing was changed — try again.',
						'fair-events-experimental'
					)
				)
			}
			onCancel={ removal.close }
		>
			<p>
				{ sprintf(
					/* translators: 1: channel and date, e.g. "Instagram story on Dec 19, 2026", 2: person's name */
					__(
						'The record “%1$s”, by %2$s, is deleted with the text and file list it kept.',
						'fair-events-experimental'
					),
					placeText( target ),
					target.published_by
				) }
			</p>
			{ target.task && (
				<p>
					{ sprintf(
						/* translators: %s: task title */
						__(
							'The task “%s” reopens unless another record completes it.',
							'fair-events-experimental'
						),
						target.task.title
					) }
				</p>
			) }
			<p>
				{ __(
					'An item without another record of its approved version counts as not published. The post itself is not changed. This cannot be undone.',
					'fair-events-experimental'
				) }
			</p>
		</ConfirmActionModal>
	);
}
