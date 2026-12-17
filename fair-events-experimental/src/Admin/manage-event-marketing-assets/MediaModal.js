/**
 * Marketing tab - edit the files of a Ready to publish item (#2808)
 *
 * Starts from the files of the approved version, also when newer work is in
 * Production. Saving makes them the next revision and approves it with the
 * published text and days; earlier revisions keep their files and feedback.
 *
 * @package FairEventsExperimental
 */

import { useEffect, useRef } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { WorkFiles, useSourceUploads } from './WorkEditor.js';
import {
	KIND_FRAMES,
	KIND_IMAGE,
	KIND_VIDEO,
	MAX_FRAMES,
	newerRevisions,
	workBlocker,
} from './workflowModel.js';

/**
 * Media editing dialog.
 *
 * @param {Object}      props             Props.
 * @param {Object}      props.owner       Owner of the work (see owner.js).
 * @param {Object}      props.deliverable Deliverable with a publication.
 * @param {Object}      props.form        Work form (see mediaFormFor()).
 * @param {Object}      props.original    Form as opened.
 * @param {boolean}     props.saving      Whether the save is running.
 * @param {Object|null} props.error       Save error.
 * @param {Function}    props.onFiles     Receives the next file rows.
 * @param {Function}    props.onSave      Saves.
 * @param {Function}    props.onCancel    Closes.
 * @param {Function}    props.onMediaUnavailable Called when the picker cannot open.
 * @return {JSX.Element} Dialog.
 */
export default function MediaModal( {
	owner,
	deliverable,
	form,
	original,
	saving,
	error,
	onFiles,
	onSave,
	onCancel,
	onMediaUnavailable,
} ) {
	const submitting = useRef( false );
	const content = useRef( null );
	const { uploads, uploading, uploadSource } = useSourceUploads(
		owner,
		form.files,
		onFiles
	);
	// An upload that finished after closing would change a closed editor.
	const busy = saving || uploading;
	const newer = newerRevisions( deliverable ).length;

	// Removing a file also removes the button that had the focus: keep it
	// in the dialog.
	useEffect( () => {
		const { ownerDocument } = content.current;
		if ( ownerDocument.activeElement === ownerDocument.body ) {
			content.current.focus();
		}
	}, [ form.files ] );

	const blocker = workBlocker( form, original, 'revision', {
		files: {
			[ KIND_IMAGE ]: __(
				'Choose an image to save. This item has no text to publish without one.',
				'fair-events-experimental'
			),
			[ KIND_FRAMES ]: sprintf(
				/* translators: %d: maximum number of frames */
				__( 'Add 1 to %d frames to save.', 'fair-events-experimental' ),
				MAX_FRAMES
			),
			[ KIND_VIDEO ]: __(
				'Choose the video to save.',
				'fair-events-experimental'
			),
		}[ form.kind ],
		problem: __(
			'Replace or remove the files that cannot be used to save.',
			'fair-events-experimental'
		),
		same: __(
			'Change a file or the order to save.',
			'fair-events-experimental'
		),
	} );

	const save = async () => {
		if ( submitting.current || busy || blocker ) {
			return;
		}
		submitting.current = true;
		try {
			await onSave();
		} finally {
			submitting.current = false;
		}
	};

	return (
		<Modal
			title={ sprintf(
				/* translators: %s: deliverable name */
				__( 'Edit media — %s', 'fair-events-experimental' ),
				deliverable.label
			) }
			onRequestClose={ () => {
				if ( ! busy ) {
					onCancel();
				}
			} }
			isDismissible={ ! busy }
			shouldCloseOnEsc={ ! busy }
			shouldCloseOnClickOutside={ ! busy }
			style={ { maxWidth: '640px', width: '100%' } }
			className="fair-events-workflow-media-modal"
		>
			<div ref={ content } tabIndex={ -1 }>
				<VStack spacing={ 4 }>
					<p>
						{ __(
							'These are the files assigned team members can download. Saving approves your selection as a new revision, with you as the approver. The published text and dates stay the same, and earlier revisions keep their files and feedback.',
							'fair-events-experimental'
						) }
					</p>
					{ newer > 0 && (
						<Notice status="warning" isDismissible={ false }>
							{ sprintf(
								/* translators: %d: number of newer revisions */
								_n(
									'%d newer revision was saved after this approval. You are editing the approved files, not that revision. After you save, it no longer counts as pending work and stays in the history with its feedback.',
									'%d newer revisions were saved after this approval. You are editing the approved files, not those revisions. After you save, they no longer count as pending work and stay in the history with their feedback.',
									newer,
									'fair-events-experimental'
								),
								newer
							) }
						</Notice>
					) }
					<WorkFiles
						kind={ form.kind }
						files={ form.files }
						disabled={ busy }
						uploads={ uploads }
						onFiles={ onFiles }
						onUploadSource={ uploadSource }
						onMediaUnavailable={ onMediaUnavailable }
					/>
					<p className="fair-events-marketing-hint">
						{ __(
							'Anyone with a file’s link can open it as soon as it is uploaded. Files you remove here stay in the Media Library.',
							'fair-events-experimental'
						) }
					</p>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ Object.values( error.params || {} )[ 0 ] ||
								error.message }
						</Notice>
					) }
					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ save }
							isBusy={ saving }
							disabled={ busy || !! blocker }
							accessibleWhenDisabled
							aria-describedby={
								blocker
									? 'fair-events-workflow-media-reason'
									: undefined
							}
						>
							{ saving
								? __( 'Saving…', 'fair-events-experimental' )
								: __(
										'Save media',
										'fair-events-experimental'
									) }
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
								id="fair-events-workflow-media-reason"
								className="fair-events-marketing-hint"
							>
								{ blocker }
							</span>
						) }
					</div>
				</VStack>
			</div>
		</Modal>
	);
}
