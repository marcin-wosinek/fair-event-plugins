/**
 * WordPress dependencies
 */
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	TextControl,
	__experimentalHStack as HStack,
	__experimentalVStack as VStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';
import { eventIdentity } from 'fair-events-shared/src/participant-selection/eventIdentity.js';

const isUrl = ( text ) => /^https?:\/\//i.test( text.trim() );

// Results from configured event sources carry a `source_` ID and have no
// local event date to link to.
const isExternalResult = ( event ) =>
	String( event.id ).startsWith( 'source_' );

const searchEvents = async ( term, { signal } ) => {
	const params = new URLSearchParams( {
		search: term,
		per_page: 10,
		include_sources: true,
	} );
	const events = await apiFetch( {
		path: `/fair-events/v1/event-dates?${ params.toString() }`,
		signal,
	} );
	return ( Array.isArray( events ) ? events : [] ).filter(
		( event ) => event.display_url
	);
};

const identifyEvent = ( event ) =>
	eventIdentity( event, __( '(untitled event)', 'fair-finance' ) );

/**
 * The link of an entry, allocation or transfer: an event found by search, or
 * a URL entered by hand. The choice stays in the dialog until it is saved.
 *
 * @param {Object}   props            Component props.
 * @param {string}   props.value      Linked URL, or ''.
 * @param {boolean}  [props.disabled] Whether the dialog is being saved.
 * @param {Function} props.onChange   `( url, eventDateId )`; the ID is null for external results, entered URLs
 *                                    and a cleared link.
 * @return {Element} Link field.
 */
const EventUrlField = ( { value, disabled = false, onChange } ) => {
	const [ url, setUrl ] = useState( '' );

	const applyUrl = () => {
		if ( isUrl( url ) ) {
			onChange( url.trim(), null );
			setUrl( '' );
		}
	};

	return (
		<fieldset
			disabled={ disabled }
			style={ { border: 0, margin: 0, minInlineSize: 0, padding: 0 } }
		>
			<legend
				style={ { marginBottom: '4px', padding: 0, fontWeight: 600 } }
			>
				{ __( 'Link', 'fair-finance' ) }
			</legend>
			{ value ? (
				<HStack spacing={ 2 }>
					<a
						href={ value }
						target="_blank"
						rel="noopener noreferrer"
						style={ { wordBreak: 'break-all' } }
					>
						{ value }
					</a>
					<Button
						variant="tertiary"
						size="small"
						isDestructive
						onClick={ () => onChange( '', null ) }
					>
						{ __( 'Clear', 'fair-finance' ) }
					</Button>
				</HStack>
			) : (
				<VStack spacing={ 2 }>
					<SingleParticipantSelector
						label={ __( 'Event', 'fair-finance' ) }
						value={ null }
						onChange={ ( event ) =>
							event &&
							onChange(
								event.display_url,
								isExternalResult( event ) ? null : event.id
							)
						}
						searchFn={ searchEvents }
						minSearchLength={ 2 }
						getIdentity={ identifyEvent }
						disabled={ disabled }
						labels={ {
							placeholder: __( 'Search events…', 'fair-finance' ),
							minSearchLength: __(
								'Type at least 2 characters to search.',
								'fair-finance'
							),
							searchError: __(
								'Search failed. Please try again.',
								'fair-finance'
							),
							selected: __( 'Event selected.', 'fair-finance' ),
						} }
					/>
					<TextControl
						label={ __( 'Or enter a URL', 'fair-finance' ) }
						value={ url }
						onChange={ setUrl }
						onKeyDown={ ( event ) => {
							// Enter applies the URL instead of saving the
							// dialog without it.
							if ( event.key === 'Enter' ) {
								event.preventDefault();
								applyUrl();
							}
						} }
						placeholder="https://"
						inputMode="url"
						autoComplete="off"
						__nextHasNoMarginBottom
					/>
					{ isUrl( url ) && (
						<div>
							<Button
								variant="primary"
								size="small"
								onClick={ applyUrl }
							>
								{ __( 'Use this URL', 'fair-finance' ) }
							</Button>
						</div>
					) }
				</VStack>
			) }
		</fieldset>
	);
};

export default EventUrlField;
