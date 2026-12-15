/**
 * Marketing tab - editor of a deliverable's details (#2733)
 *
 * Name, format, linked team members (with the public-name confirmation)
 * and the schedule item the deliverable promotes.
 *
 * @package FairEventsExperimental
 */

import {
	Button,
	Card,
	CardBody,
	CardHeader,
	CheckboxControl,
	Notice,
	SelectControl,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import {
	hasMeaningfulText,
	memberName,
	publicationNeeds,
} from './assetsModel.js';
import { isDetailsDirty } from './workflowModel.js';

/**
 * Why the details cannot be saved, or an empty string.
 *
 * @param {Object} form     Form.
 * @param {Object} original Form as opened.
 * @param {Object} needs    From publicationNeeds().
 * @param {Object} options  Marketing options (limits).
 * @return {string} Reason.
 */
function detailsBlocker( form, original, needs, options ) {
	if ( ! hasMeaningfulText( form.label ) ) {
		return __(
			'Name the deliverable to save it.',
			'fair-events-experimental'
		);
	}
	if (
		options.max_label_length &&
		[ ...form.label ].length > options.max_label_length
	) {
		return __( 'Shorten the name to save it.', 'fair-events-experimental' );
	}
	if ( form.format && ! /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test( form.format ) ) {
		return __(
			'Use lowercase letters, digits and hyphens in the format, such as “instagram-story”.',
			'fair-events-experimental'
		);
	}
	if ( needs.added.length && ! form.publishMemberNames ) {
		return __(
			'Confirm that the names of the team members you added will be public to save, or remove them.',
			'fair-events-experimental'
		);
	}
	if ( ! isDetailsDirty( form, original ) ) {
		return __( 'Change something to save.', 'fair-events-experimental' );
	}
	return '';
}

/**
 * Details editor.
 *
 * @param {Object}      props             Props.
 * @param {Object}      props.editor      `{ form, original, deliverable }`.
 * @param {Object}      props.options     Marketing options.
 * @param {boolean}     props.saving      Whether a save is running.
 * @param {Object|null} props.error       Save error.
 * @param {Function}    props.onChange    Receives the next form.
 * @param {Function}    props.onSave      Saves.
 * @param {Function}    props.onCancel    Closes the editor.
 * @return {JSX.Element} Editor.
 */
export default function DetailsEditor( {
	editor,
	options,
	saving,
	error,
	onChange,
	onSave,
	onCancel,
} ) {
	const { form, original, deliverable } = editor;
	const set = ( changes ) => onChange( { ...form, ...changes } );
	const linkedMembers = deliverable.members || [];
	const needs = publicationNeeds( form, original, linkedMembers );
	const blocker = detailsBlocker( form, original, needs, options );
	const fieldErrors = error?.params || {};

	// Occasions (#2745) link no team members or schedule items.
	const links = false !== options.links_available;
	const canAddMembers = links && !! options.team?.available;
	const teamMembers = options.team?.members || [];
	const offered = [ ...teamMembers ];
	linkedMembers.forEach( ( member ) => {
		if ( ! offered.some( ( other ) => other.id === member.id ) ) {
			const [ name, ...rest ] = ( member.name || '' ).split( ' ' );
			offered.push( { id: member.id, name, surname: rest.join( ' ' ) } );
		}
	} );
	const nameOf = ( id ) => {
		const member = offered.find( ( other ) => other.id === id );
		return member ? memberName( member ) : '';
	};
	const becomingPublic = [ ...needs.added, ...needs.unpublished ];
	const offerPublication = canAddMembers && becomingPublic.length > 0;

	const canPickSchedule = !! options.schedule?.available;
	const scheduleItems = options.schedule?.items || [];
	const linkedItemMissing =
		original.scheduleItemId &&
		! scheduleItems.some( ( item ) => item.id === original.scheduleItemId );
	const scheduleOptions = [
		{
			value: '',
			label: __( 'No schedule item', 'fair-events-experimental' ),
		},
		...scheduleItems
			.filter(
				( item ) =>
					canPickSchedule || item.id === original.scheduleItemId
			)
			.map( ( item ) => ( {
				value: String( item.id ),
				label:
					item.title ||
					__(
						'(untitled schedule item)',
						'fair-events-experimental'
					),
			} ) ),
		...( linkedItemMissing
			? [
					{
						value: String( original.scheduleItemId ),
						label: __(
							'(schedule item no longer available)',
							'fair-events-experimental'
						),
					},
				]
			: [] ),
	];

	return (
		<Card className="fair-events-marketing-editor">
			<CardHeader>
				<h3>
					{ sprintf(
						/* translators: %s: deliverable name */
						__( 'Details of %s', 'fair-events-experimental' ),
						deliverable.label
					) }
				</h3>
			</CardHeader>
			<CardBody>
				<VStack spacing={ 4 }>
					<TextControl
						label={ __( 'Name', 'fair-events-experimental' ) }
						value={ form.label }
						onChange={ ( label ) => set( { label } ) }
						help={ fieldErrors.label || undefined }
						maxLength={ options.max_label_length }
						disabled={ saving }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<TextControl
						label={ __(
							'Format (optional)',
							'fair-events-experimental'
						) }
						value={ form.format }
						onChange={ ( format ) => set( { format } ) }
						help={
							fieldErrors.format ||
							__(
								'Where it will be used, in lowercase with hyphens, such as “instagram-story”.',
								'fair-events-experimental'
							)
						}
						disabled={ saving }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>

					{ links && (
						<>
							<fieldset className="fair-events-marketing-fieldset">
								<legend>
									{ __(
										'Team members',
										'fair-events-experimental'
									) }
								</legend>
								<p className="fair-events-marketing-hint">
									{ __(
										'The name and surname of each linked team member are shown on the public marketing assets page, and visitors can filter by them. You confirm this when you save. Contact details are never shown.',
										'fair-events-experimental'
									) }
								</p>
								{ ! canAddMembers && (
									<p className="fair-events-marketing-hint">
										{ __(
											'Team management is turned off, so no team members can be added. Members already linked can be removed.',
											'fair-events-experimental'
										) }
									</p>
								) }
								{ canAddMembers && offered.length === 0 && (
									<p className="fair-events-marketing-hint">
										{ __(
											'This event has no team yet. Add team members in Event Details to link them here.',
											'fair-events-experimental'
										) }
									</p>
								) }
								{ offered
									.filter(
										( member ) =>
											canAddMembers ||
											original.memberIds.includes(
												member.id
											)
									)
									.map( ( member ) => {
										const checked = form.memberIds.includes(
											member.id
										);
										const onTeam = teamMembers.some(
											( other ) => other.id === member.id
										);
										const notPublic = linkedMembers.some(
											( other ) =>
												other.id === member.id &&
												false === other.public
										);
										return (
											<CheckboxControl
												key={ member.id }
												label={
													notPublic
														? sprintf(
																/* translators: %s: team member name */
																__(
																	'%s (name not public)',
																	'fair-events-experimental'
																),
																memberName(
																	member
																)
															)
														: memberName( member )
												}
												checked={ checked }
												disabled={
													saving ||
													( ! checked &&
														( ! canAddMembers ||
															! onTeam ) )
												}
												onChange={ ( isChecked ) =>
													set( {
														memberIds: isChecked
															? [
																	...form.memberIds,
																	member.id,
																]
															: form.memberIds.filter(
																	( id ) =>
																		id !==
																		member.id
																),
													} )
												}
												__nextHasNoMarginBottom
											/>
										);
									} ) }
								{ offerPublication && (
									<CheckboxControl
										label={ __(
											'Show these names on the public marketing assets page',
											'fair-events-experimental'
										) }
										help={
											needs.added.length > 0
												? sprintf(
														/* translators: %s: comma-separated team member names */
														__(
															'Required to link new team members. Becomes public: %s.',
															'fair-events-experimental'
														),
														becomingPublic
															.map( nameOf )
															.join( ', ' )
													)
												: sprintf(
														/* translators: %s: comma-separated team member names */
														__(
															'Optional. Becomes public: %s. Leave it unchecked to keep these names private.',
															'fair-events-experimental'
														),
														becomingPublic
															.map( nameOf )
															.join( ', ' )
													)
										}
										checked={ form.publishMemberNames }
										onChange={ ( publishMemberNames ) =>
											set( { publishMemberNames } )
										}
										disabled={ saving }
										__nextHasNoMarginBottom
									/>
								) }
								{ fieldErrors.member_ids && (
									<p className="fair-events-marketing-problem">
										{ fieldErrors.member_ids }
									</p>
								) }
							</fieldset>

							<SelectControl
								label={ __(
									'Schedule item',
									'fair-events-experimental'
								) }
								value={
									form.scheduleItemId
										? String( form.scheduleItemId )
										: ''
								}
								options={ scheduleOptions }
								onChange={ ( value ) =>
									set( {
										scheduleItemId: value
											? Number.parseInt( value, 10 )
											: null,
									} )
								}
								help={
									fieldErrors.schedule_item_id ||
									( canPickSchedule
										? __(
												'Optional: the workshop or programme item this deliverable promotes.',
												'fair-events-experimental'
											)
										: __(
												'This event’s schedule is turned off, so no schedule item can be linked. A linked item can be removed.',
												'fair-events-experimental'
											) )
								}
								disabled={ saving }
								__next40pxDefaultSize
								__nextHasNoMarginBottom
							/>
						</>
					) }

					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error.message }
						</Notice>
					) }

					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ onSave }
							isBusy={ saving }
							disabled={ saving || !! blocker }
							accessibleWhenDisabled
							aria-describedby={
								blocker
									? 'fair-events-workflow-details-reason'
									: undefined
							}
						>
							{ __( 'Save details', 'fair-events-experimental' ) }
						</Button>
						<Button
							variant="tertiary"
							onClick={ onCancel }
							disabled={ saving }
						>
							{ __( 'Cancel', 'fair-events-experimental' ) }
						</Button>
						{ blocker && (
							<span
								id="fair-events-workflow-details-reason"
								className="fair-events-marketing-hint"
							>
								{ blocker }
							</span>
						) }
					</div>
				</VStack>
			</CardBody>
		</Card>
	);
}
