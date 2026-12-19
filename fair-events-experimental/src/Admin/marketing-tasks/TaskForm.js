/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	Card,
	CardBody,
	ComboboxControl,
	Notice,
	SelectControl,
	TextareaControl,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import {
	itemOptions,
	memberName,
	missingFields,
	usesOldVersion,
} from './utils.js';
import { channelOptions } from '../../utils/marketingChannels.js';

/**
 * Help text, or the field's error in its place.
 *
 * @param {string|undefined} error Field error from the server.
 * @param {string}           help  Help text.
 * @return {JSX.Element|string} Help content.
 */
function helpOrError( error, help ) {
	if ( ! error ) {
		return help;
	}
	return (
		<span className="fair-events-marketing-tasks__error">{ error }</span>
	);
}

/**
 * The Ready to publish item to post, its intended channel, and what keeps
 * the assignee from posting the current version (#2746).
 *
 * @param {Object}      props          Component props.
 * @param {Object}      props.value    Form state.
 * @param {Function}    props.onChange Receives the next form state.
 * @param {boolean}     props.isSaving Whether a save runs.
 * @param {Object|null} props.task     Saved task, null while adding one.
 * @param {Object|null} props.choices  `{ available, items, error }`, null while loading.
 * @param {Object}      props.errors   Field errors keyed by field.
 * @return {JSX.Element} Fields.
 */
function ItemFields( { value, onChange, isSaving, task, choices, errors } ) {
	const items = choices?.items || [];
	const isDone = !! task?.completed;
	const disabled = isSaving || isDone || ! choices?.available;
	const isOld = usesOldVersion( value, task );
	const ownItem =
		task?.item?.deliverable_id === value.deliverable_id ? task?.item : null;

	let itemHelp = __(
		'Optional. The assignee gets the files and text of its approved version, and the task is done once they record the publication. Leave it empty for a task with instructions only.',
		'fair-events-experimental'
	);
	if ( isDone ) {
		itemHelp = task.item
			? __(
					'This task is done. To change its item or channel, first correct or remove its publication record.',
					'fair-events-experimental'
				)
			: __(
					'This task is done. Mark it as not done to attach an item.',
					'fair-events-experimental'
				);
	} else if ( choices?.error ) {
		itemHelp = choices.error;
	} else if ( choices && ! choices.available ) {
		itemHelp = __(
			'Items cannot be chosen while Marketing assets is turned off.',
			'fair-events-experimental'
		);
	} else if ( choices && ! items.length ) {
		itemHelp = __(
			'Nothing is ready to publish yet. Approve an item in Marketing first.',
			'fair-events-experimental'
		);
	}

	return (
		<>
			<ComboboxControl
				label={ __(
					'Ready to publish item',
					'fair-events-experimental'
				) }
				value={
					value.deliverable_id ? String( value.deliverable_id ) : ''
				}
				options={ itemOptions( items, task ) }
				onChange={ ( next ) => {
					const id = Number( next ) || 0;
					if ( id === value.deliverable_id ) {
						return;
					}
					const chosen = items.find(
						( item ) => item.deliverable_id === id
					);
					// Going back to the saved item keeps its saved version,
					// so the new one is still an explicit choice.
					const saved =
						task?.item?.deliverable_id === id ? task.item : null;
					onChange( {
						...value,
						deliverable_id: id,
						approval_id:
							saved?.approval_id || chosen?.approval_id || 0,
						channel: id ? value.channel : '',
					} );
				} }
				help={ helpOrError( errors.deliverable_id, itemHelp ) }
				disabled={ disabled }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			{ isOld && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'A newer version of this item was approved. The assignee still sees the earlier one.',
						'fair-events-experimental'
					) }{ ' ' }
					<Button
						variant="link"
						onClick={ () =>
							onChange( {
								...value,
								approval_id: task.item.current_approval_id,
							} )
						}
						disabled={ isSaving }
					>
						{ __(
							'Use the newest approved version',
							'fair-events-experimental'
						) }
					</Button>
				</Notice>
			) }
			{ ownItem && 'available' !== ownItem.status && (
				<Notice status="warning" isDismissible={ false }>
					{ 'feature_off' === ownItem.status
						? __(
								'Marketing assets is turned off, so the assignee cannot see this item. It comes back when the feature is turned on.',
								'fair-events-experimental'
							)
						: __(
								'This item was removed, so the assignee cannot see it. Choose another item, or clear the field.',
								'fair-events-experimental'
							) }
				</Notice>
			) }
			{ value.deliverable_id > 0 && (
				<SelectControl
					label={ __( 'Publish on', 'fair-events-experimental' ) }
					value={ value.channel }
					options={ [
						{
							value: '',
							label: __(
								'Any channel',
								'fair-events-experimental'
							),
						},
						...channelOptions(),
					] }
					onChange={ ( channel ) =>
						onChange( { ...value, channel } )
					}
					help={ helpOrError(
						errors.channel,
						__(
							'With a channel chosen, only a publication there completes the task. Add one task per channel to follow each.',
							'fair-events-experimental'
						)
					) }
					disabled={ isSaving || isDone }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
			) }
		</>
	);
}

/**
 * Editor of one marketing task.
 *
 * Every field but the item is required. The save button stays disabled until the form
 * is complete and lists what is missing; server-side field errors replace
 * each field's help text, so the typed values stay in place for a retry.
 *
 * @param {Object}   props           Component props.
 * @param {Object}   props.value     Form state.
 * @param {Function} props.onChange  Receives the next form state.
 * @param {Function} props.onSubmit  Saves the form.
 * @param {boolean}  props.isSaving  Whether a save runs.
 * @param {boolean}  props.isNew     Whether the task is new.
 * @param {Object[]} props.assignees Team members, each with `assignable`.
 * @param {Object}   props.errors    Field errors keyed by field.
 * @param {Object}   props.task      Saved task, null while adding one.
 * @param {Object}   props.choices   Items to attach, see ItemFields.
 * @return {JSX.Element} The form.
 */
export default function TaskForm( {
	value,
	onChange,
	onSubmit,
	isSaving,
	isNew,
	assignees,
	errors = {},
	task = null,
	choices = null,
} ) {
	const set = ( field ) => ( next ) =>
		onChange( { ...value, [ field ]: next } );
	const missing = missingFields( value, assignees );
	const isComplete = 0 === Object.keys( missing ).length;

	const handleSubmit = ( event ) => {
		event.preventDefault();
		if ( ! isComplete || isSaving ) {
			return;
		}
		onSubmit();
	};

	const options = [
		{
			value: '0',
			label: __( 'Choose a team member', 'fair-events-experimental' ),
		},
		...assignees.map( ( member ) => ( {
			value: String( member.id ),
			label: member.assignable
				? memberName( member )
				: sprintf(
						/* translators: %s: team member name */
						__(
							'%s (no linked account)',
							'fair-events-experimental'
						),
						memberName( member )
					),
			disabled: ! member.assignable,
		} ) ),
	];

	return (
		<form onSubmit={ handleSubmit } noValidate>
			<Card>
				<CardBody>
					<VStack spacing={ 4 }>
						<TextControl
							label={ __(
								'Title (required)',
								'fair-events-experimental'
							) }
							value={ value.title }
							onChange={ set( 'title' ) }
							help={ helpOrError(
								errors.title,
								__(
									'For example: Share the weekly summary in the WhatsApp groups.',
									'fair-events-experimental'
								)
							) }
							disabled={ isSaving }
							__next40pxDefaultSize
							__nextHasNoMarginBottom
						/>
						<div className="fair-events-marketing-tasks__grid">
							<TextControl
								type="date"
								label={ __(
									'Due date (required)',
									'fair-events-experimental'
								) }
								value={ value.due_date }
								onChange={ set( 'due_date' ) }
								help={ helpOrError(
									errors.due_date,
									__(
										'The assignee sees the task under Past due, Today, Next 7 days or Later, by this date in the site’s time zone.',
										'fair-events-experimental'
									)
								) }
								disabled={ isSaving }
								__next40pxDefaultSize
								__nextHasNoMarginBottom
							/>
							<SelectControl
								label={ __(
									'Assigned to (required)',
									'fair-events-experimental'
								) }
								value={ String( value.member_id || 0 ) }
								options={ options }
								onChange={ ( next ) =>
									onChange( {
										...value,
										member_id: Number( next ) || 0,
									} )
								}
								help={ helpOrError(
									errors.member_id,
									__(
										'Only team members linked to a WordPress account can sign in to see their tasks.',
										'fair-events-experimental'
									)
								) }
								disabled={ isSaving }
								__next40pxDefaultSize
								__nextHasNoMarginBottom
							/>
						</div>
						<TextareaControl
							label={ __(
								'Instructions (required)',
								'fair-events-experimental'
							) }
							value={ value.instructions }
							onChange={ set( 'instructions' ) }
							rows={ 8 }
							help={ helpOrError(
								errors.instructions,
								__(
									'Say what to do and where, e.g. which message to copy and which groups to share it with, or what to post as a WhatsApp Status or on Instagram. Web addresses become links for the assignee.',
									'fair-events-experimental'
								)
							) }
							disabled={ isSaving }
							__nextHasNoMarginBottom
						/>
						<ItemFields
							value={ value }
							onChange={ onChange }
							isSaving={ isSaving }
							task={ task }
							choices={ choices }
							errors={ errors }
						/>
						<p className="description" style={ { margin: 0 } }>
							{ __(
								'Saving a task sends no messages and publishes nothing. The assignee finds it in My Marketing Tasks.',
								'fair-events-experimental'
							) }
						</p>
						<div>
							<Button
								variant="primary"
								type="submit"
								isBusy={ isSaving }
								disabled={ isSaving || ! isComplete }
								accessibleWhenDisabled
								aria-describedby={
									isComplete
										? undefined
										: 'fair-events-marketing-tasks-missing'
								}
								__next40pxDefaultSize
							>
								{ isSaving &&
									__(
										'Saving…',
										'fair-events-experimental'
									) }
								{ ! isSaving &&
									( isNew
										? __(
												'Add task',
												'fair-events-experimental'
											)
										: __(
												'Save task',
												'fair-events-experimental'
											) ) }
							</Button>
							{ ! isComplete && (
								<ul
									id="fair-events-marketing-tasks-missing"
									className="fair-events-marketing-tasks__missing"
								>
									{ Object.entries( missing ).map(
										( [ field, message ] ) => (
											<li key={ field }>{ message }</li>
										)
									) }
								</ul>
							) }
						</div>
					</VStack>
				</CardBody>
			</Card>
		</form>
	);
}
