/**
 * Marketing tab - move a revision to Ready to publish (#2733)
 *
 * The organizer's approval: one revision of one alternative, with its
 * accompanying text and optional usage days. Reviewer verdicts are shown
 * to inform the choice; they never block it.
 *
 * @package FairEventsExperimental
 */

import { useRef } from '@wordpress/element';
import {
	Button,
	Modal,
	Notice,
	SelectControl,
	TextControl,
	TextareaControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { verdictSummary } from './ReviewRequests.js';
import { FORMAT_HTML, FORMAT_PLAIN } from './assetsModel.js';
import { MediaView, revisionName } from './WorkflowViews.js';
import {
	allRevisions,
	choosePublishRevision,
	publishBlocker,
} from './workflowModel.js';

/**
 * Publish dialog.
 *
 * @param {Object}      props             Props.
 * @param {Object}      props.deliverable Deliverable.
 * @param {Object}      props.form        Publish form.
 * @param {Object}      props.options     Marketing options (limits).
 * @param {boolean}     props.busy        Whether the save is running.
 * @param {Object|null} props.error       Save error.
 * @param {Function}    props.onChange    Receives the next form.
 * @param {Function}    props.onConfirm   Saves.
 * @param {Function}    props.onCancel    Closes.
 * @return {JSX.Element} Dialog.
 */
export default function PublishModal( {
	deliverable,
	form,
	options,
	busy,
	error,
	onChange,
	onConfirm,
	onCancel,
} ) {
	const submitting = useRef( false );
	const set = ( changes ) => onChange( { ...form, ...changes } );
	const entries = allRevisions( deliverable );
	const chosen = entries.find(
		( entry ) => entry.revision.id === form.revisionId
	);
	const publication = deliverable.publication;
	const updating = !! publication;
	const fieldErrors = error?.params || {};

	const blocker = publishBlocker(
		form,
		deliverable,
		{
			revision: __(
				'Choose the revision to approve.',
				'fair-events-experimental'
			),
			range: __(
				'The last day cannot be before the first day.',
				'fair-events-experimental'
			),
			content: __(
				'This revision’s files are no longer in the Media Library. Add text or choose another revision.',
				'fair-events-experimental'
			),
			tooLong: __(
				'Shorten the text to save.',
				'fair-events-experimental'
			),
		},
		{ maxText: options.max_text_length }
	);

	const confirm = async () => {
		if ( submitting.current || busy || blocker ) {
			return;
		}
		submitting.current = true;
		try {
			await onConfirm();
		} finally {
			submitting.current = false;
		}
	};

	const title = updating
		? sprintf(
				/* translators: %s: deliverable name */
				__(
					'Update Ready to publish item — %s',
					'fair-events-experimental'
				),
				deliverable.label
			)
		: sprintf(
				/* translators: %s: deliverable name */
				__(
					'Move to Ready to publish — %s',
					'fair-events-experimental'
				),
				deliverable.label
			);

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
			style={ { maxWidth: '640px', width: '100%' } }
			className="fair-events-workflow-publish"
		>
			<VStack spacing={ 4 }>
				<p>
					{ updating
						? __(
								'Saving replaces the approved version with this revision, text and days, and records you as the approver now. The earlier approval stays in the history. Production work is not changed.',
								'fair-events-experimental'
							)
						: __(
								'Saving approves this revision with its text and days and records you as the approver now. Reviewer verdicts are shown to help you decide; they don’t have to agree. Later revisions don’t change the approved version until you update it here.',
								'fair-events-experimental'
							) }
				</p>
				<SelectControl
					label={ __( 'Revision', 'fair-events-experimental' ) }
					value={ String( form.revisionId || '' ) }
					options={ entries.map( ( entry ) => ( {
						value: String( entry.revision.id ),
						label:
							publication?.source?.revision_id ===
							entry.revision.id
								? sprintf(
										/* translators: %s: alternative name and revision number */
										__(
											'%s (approved now)',
											'fair-events-experimental'
										),
										revisionName(
											entry.alternative,
											entry.alternativeIndex,
											entry.revision
										)
									)
								: revisionName(
										entry.alternative,
										entry.alternativeIndex,
										entry.revision
									),
					} ) ) }
					onChange={ ( value ) =>
						onChange(
							choosePublishRevision(
								form,
								deliverable,
								Number.parseInt( value, 10 )
							)
						)
					}
					help={ fieldErrors.revision_id || undefined }
					disabled={ busy }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
				{ chosen && (
					<>
						<MediaView
							kind={ deliverable.kind }
							media={ chosen.revision.media }
						/>
						<p className="fair-events-marketing-verdict-counts">
							{ verdictSummary(
								chosen.revision.feedback.counts
							).map( ( text ) => (
								<span key={ text }>{ text }</span>
							) ) }
						</p>
					</>
				) }
				<SelectControl
					label={ __( 'Text format', 'fair-events-experimental' ) }
					value={ form.textFormat }
					options={ [
						{
							value: FORMAT_PLAIN,
							label: __(
								'Plain text',
								'fair-events-experimental'
							),
						},
						{
							value: FORMAT_HTML,
							label: __( 'HTML', 'fair-events-experimental' ),
						},
					] }
					onChange={ ( textFormat ) => set( { textFormat } ) }
					disabled={ busy }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
				<TextareaControl
					label={ __(
						'Text to publish',
						'fair-events-experimental'
					) }
					value={ form.text }
					onChange={ ( text ) => set( { text } ) }
					help={
						fieldErrors.text ||
						__(
							'Starts as the revision’s text. Change it here to publish other words without a new revision.',
							'fair-events-experimental'
						)
					}
					rows={ 6 }
					disabled={ busy }
					__nextHasNoMarginBottom
				/>
				<fieldset className="fair-events-marketing-dates-fields">
					<legend>
						{ __( 'Use between', 'fair-events-experimental' ) }
					</legend>
					<TextControl
						label={ __( 'From', 'fair-events-experimental' ) }
						type="date"
						value={ form.useFrom }
						onChange={ ( value ) =>
							set( { useFrom: value || '' } )
						}
						help={ fieldErrors.use_from || undefined }
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextControl
						label={ __( 'To', 'fair-events-experimental' ) }
						type="date"
						value={ form.useTo }
						onChange={ ( value ) => set( { useTo: value || '' } ) }
						help={
							fieldErrors.use_to ||
							__(
								'Optional guidance for collaborators: the item stays available on every day.',
								'fair-events-experimental'
							)
						}
						disabled={ busy }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
				</fieldset>
				{ ( error?.params?.content || ( error && ! error.params ) ) && (
					<Notice status="error" isDismissible={ false }>
						{ error.params?.content || error.message }
					</Notice>
				) }
				<div className="fair-events-marketing-buttons">
					<Button
						variant="primary"
						onClick={ confirm }
						isBusy={ busy }
						disabled={ busy || !! blocker }
						accessibleWhenDisabled
						aria-describedby={
							blocker
								? 'fair-events-workflow-publish-reason'
								: undefined
						}
					>
						{ busy
							? __( 'Saving…', 'fair-events-experimental' )
							: updating
								? __(
										'Update Ready to publish item',
										'fair-events-experimental'
									)
								: __(
										'Move to Ready to publish',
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
							id="fair-events-workflow-publish-reason"
							className="fair-events-marketing-hint"
						>
							{ blocker }
						</span>
					) }
				</div>
			</VStack>
		</Modal>
	);
}
