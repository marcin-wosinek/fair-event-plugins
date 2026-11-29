/**
 * Event link settings of a Group block (#2507).
 */

import { __, sprintf } from '@wordpress/i18n';
import { useState } from '@wordpress/element';
import {
	Button,
	Notice,
	PanelBody,
	SelectControl,
} from '@wordpress/components';

import { ATTRIBUTE } from './claims.js';

/**
 * Text of a linked Group's editor-canvas indicator.
 *
 * @param {{state: string, target: Object|null}} status From linkStatus().
 * @return {string} Indicator text.
 */
export function indicatorText( status ) {
	if ( 'unavailable' === status.state ) {
		return __( 'Event link unavailable', 'fair-events-experimental' );
	}
	if ( 'duplicate' === status.state ) {
		return sprintf(
			/* translators: %s: schedule item title or team member name */
			__(
				'Event link: %s (also linked from another group)',
				'fair-events-experimental'
			),
			status.target.label
		);
	}
	return sprintf(
		/* translators: %s: schedule item title or team member name */
		__( 'Event link: %s', 'fair-events-experimental' ),
		status.target.label
	);
}

/**
 * Inspector panel to link, change or remove a Group's event link.
 *
 * @param {Object}      props
 * @param {string}      props.clientId          This Group's client ID.
 * @param {Object}      props.config            Editor configuration from PHP.
 * @param {Object}      props.targets           Targets from buildTargets().
 * @param {Object|null} props.status            From linkStatus().
 * @param {Set<string>} props.takenKeys         Keys linked from other Groups now.
 * @param {Function}    props.findOtherLinkedBy Reads the latest tree: client ID of another Group linking a key, or null.
 * @param {Function}    props.setAttributes     Block setAttributes.
 * @return {Element} Panel.
 */
export default function EventLinkPanel( {
	clientId,
	config,
	targets,
	status,
	takenKeys,
	findOtherLinkedBy,
	setAttributes,
} ) {
	const [ error, setError ] = useState( '' );

	const currentKey = status?.target?.key || null;
	const available = ( list ) =>
		list.filter(
			( target ) =>
				target.key === currentKey || ! takenKeys.has( target.key )
		);
	const schedule = available( targets.schedule );
	const team = available( targets.team );
	const hasTargets = targets.schedule.length + targets.team.length > 0;

	let value = '';
	if ( status ) {
		value = status.target ? status.target.value : 'unavailable';
	}

	const onChange = ( next ) => {
		setError( '' );
		if ( '' === next ) {
			setAttributes( { [ ATTRIBUTE ]: undefined } );
			return;
		}
		const [ type, rawId ] = next.split( ':' );
		const target = [ ...targets.schedule, ...targets.team ].find(
			( entry ) => entry.type === type && entry.id === Number( rawId )
		);
		if ( ! target ) {
			return;
		}
		// Check the latest article again: another Group may have taken
		// this target since the list was drawn.
		if ( findOtherLinkedBy( target.key, clientId ) ) {
			setError(
				sprintf(
					/* translators: %s: schedule item title or team member name */
					__(
						'%s is already linked from another group in this article. Choose something else or remove that link first.',
						'fair-events-experimental'
					),
					target.label
				)
			);
			return;
		}
		setAttributes( {
			[ ATTRIBUTE ]: {
				eventId: config.eventId,
				type: target.type,
				id: target.id,
			},
		} );
	};

	return (
		<PanelBody
			title={ __( 'Event link', 'fair-events-experimental' ) }
			className="fair-events-group-event-link-panel"
		>
			<p>
				{ __(
					'Link this group to a schedule item or team member of this event. Each one can be linked from one group in this article.',
					'fair-events-experimental'
				) }
			</p>

			{ 'unavailable' === status?.state && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'The linked schedule item or team member is no longer part of this event. Choose another one or remove the link. The group’s content stays as it is.',
						'fair-events-experimental'
					) }
				</Notice>
			) }

			{ 'duplicate' === status?.state && (
				<Notice status="warning" isDismissible={ false }>
					{ sprintf(
						/* translators: %s: schedule item title or team member name */
						__(
							'Another group in this article is already linked to %s. Choose something else for this group or remove its link.',
							'fair-events-experimental'
						),
						status.target.label
					) }
				</Notice>
			) }

			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }

			{ hasTargets || status ? (
				<SelectControl
					__next40pxDefaultSize
					__nextHasNoMarginBottom
					label={ __( 'Linked to', 'fair-events-experimental' ) }
					value={ value }
					onChange={ onChange }
				>
					<option value="">
						{ __( 'Not linked', 'fair-events-experimental' ) }
					</option>
					{ 'unavailable' === value && (
						<option value="unavailable" disabled>
							{ __( 'Unavailable', 'fair-events-experimental' ) }
						</option>
					) }
					{ schedule.length > 0 && (
						<optgroup
							label={ __(
								'Schedule',
								'fair-events-experimental'
							) }
						>
							{ schedule.map( ( target ) => (
								<option
									key={ target.key }
									value={ target.value }
								>
									{ target.label }
								</option>
							) ) }
						</optgroup>
					) }
					{ team.length > 0 && (
						<optgroup
							label={ __(
								'Team members',
								'fair-events-experimental'
							) }
						>
							{ team.map( ( target ) => (
								<option
									key={ target.key }
									value={ target.value }
								>
									{ target.label }
								</option>
							) ) }
						</optgroup>
					) }
				</SelectControl>
			) : (
				<p>
					{ config.teamAvailable
						? __(
								'This event has no schedule entries or team members to link yet.',
								'fair-events-experimental'
							)
						: __(
								'This event has no schedule entries to link yet.',
								'fair-events-experimental'
							) }
				</p>
			) }

			{ status && (
				<Button
					variant="secondary"
					onClick={ () => onChange( '' ) }
					style={ { marginTop: '12px' } }
				>
					{ __( 'Remove link', 'fair-events-experimental' ) }
				</Button>
			) }
		</PanelBody>
	);
}
