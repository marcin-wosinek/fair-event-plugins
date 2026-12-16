/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	Card,
	CardBody,
	SelectControl,
	TextareaControl,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import { memberName, missingFields } from './utils.js';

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
 * Editor of one marketing task.
 *
 * Every field is required. The save button stays disabled until the form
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
