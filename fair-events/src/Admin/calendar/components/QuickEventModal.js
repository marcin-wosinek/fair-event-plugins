/**
 * Quick Event Modal Component
 *
 * Modal for creating standalone events from the calendar.
 *
 * @package FairEvents
 */

import { Fragment, useState, useEffect } from '@wordpress/element';
import {
	Modal,
	TextControl,
	SelectControl,
	RadioControl,
	PanelBody,
	Button,
	Notice,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
	__experimentalToggleGroupControl as ToggleGroupControl,
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { applyFilters } from '@wordpress/hooks';
import apiFetch from '@wordpress/api-fetch';
import {
	decodeEntityText,
	formatLocalDate,
	RecurrenceControl,
	buildRRule,
} from 'fair-events-shared';
import EventTimingFields from '../../components/EventTimingFields.js';
import { getTimingError } from '../../components/eventTiming.js';
import { getLookupTiming } from '../../components/lookupTiming.js';
import CategoryInput, {
	mergeCategories,
} from '../../components/CategoryInput.js';
import InlineVenueCreator, {
	ADD_NEW_VENUE_VALUE,
} from '../../components/InlineVenueCreator.js';

export default function QuickEventModal( { date, onClose, onSuccess } ) {
	const dateStr = formatLocalDate( date );

	const [ title, setTitle ] = useState( '' );
	const [ allDay, setAllDay ] = useState( false );
	const [ startDate, setStartDate ] = useState( dateStr );
	const [ startTime, setStartTime ] = useState( '10:00' );
	const [ endDate, setEndDate ] = useState( dateStr );
	const [ endTime, setEndTime ] = useState( '12:00' );
	// Whether the user changed any timing field. Until then the times are
	// only the popup's defaults, which a lookup must not leave looking like
	// values read from the page.
	const [ timingEdited, setTimingEdited ] = useState( false );
	const [ venueId, setVenueId ] = useState( '' );
	const [ venues, setVenues ] = useState( [] );
	const [ isCreatingVenue, setIsCreatingVenue ] = useState( false );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );

	// From-URL tab.
	const [ activeTab, setActiveTab ] = useState( 'manual' );
	const [ lookupUrl, setLookupUrl ] = useState( '' );
	const [ isLookingUp, setIsLookingUp ] = useState( false );
	const [ lookupError, setLookupError ] = useState( null );
	const [ fetchedLocation, setFetchedLocation ] = useState( null );
	const [ missingFields, setMissingFields ] = useState( [] );
	// The page listed several sessions, so its timing was left empty.
	const [ timingAmbiguous, setTimingAmbiguous ] = useState( false );

	// Categories.
	const [ categories, setCategories ] = useState( [] );

	// Values of fields other plugins add, keyed by field name.
	const [ extensionValues, setExtensionValues ] = useState( {} );
	const [ availableCategories, setAvailableCategories ] = useState( [] );

	// Link type: 'none' | 'external' | 'post'.
	const [ linkType, setLinkType ] = useState( 'none' );
	const [ externalUrl, setExternalUrl ] = useState( '' );
	const [ searchResults, setSearchResults ] = useState( [] );
	const [ linkPostId, setLinkPostId ] = useState( '' );

	// Recurrence.
	const [ recurrence, setRecurrence ] = useState( {
		enabled: false,
		frequency: 'weekly',
		endType: 'count',
		count: 10,
		until: '',
	} );

	useEffect( () => {
		apiFetch( { path: '/fair-events/v1/venues' } )
			.then( ( data ) => setVenues( data ) )
			.catch( () => {
				// Venues are optional, ignore errors.
			} );

		// Every configured language, as in Manage Event (#2292).
		apiFetch( {
			path: '/fair-events/v1/sources/categories?all_languages=true',
		} )
			.then( ( data ) =>
				setAvailableCategories( ( prev ) =>
					mergeCategories( prev, data )
				)
			)
			.catch( () => {
				// Categories are optional, ignore errors.
			} );
	}, [] );

	const handleSearchPosts = async ( searchTerm ) => {
		if ( ! searchTerm || searchTerm.length < 2 ) {
			setSearchResults( [] );
			return;
		}

		try {
			const results = await apiFetch( {
				path: `/wp/v2/search?search=${ encodeURIComponent(
					searchTerm
				) }&type=post&subtype=any&per_page=10`,
			} );
			setSearchResults( results );
		} catch {
			// Ignore search errors.
		}
	};

	const handleLookup = async () => {
		if ( isLookingUp ) {
			return;
		}
		if ( ! lookupUrl.trim() ) {
			setLookupError( __( 'Enter a URL to look up.', 'fair-events' ) );
			return;
		}

		setIsLookingUp( true );
		setLookupError( null );
		setTimingAmbiguous( false );

		// The pasted URL becomes the external link regardless of outcome.
		setLinkType( 'external' );
		setExternalUrl( lookupUrl );

		try {
			const metadata = await apiFetch( {
				path: '/fair-events/v1/lookup-url',
				method: 'POST',
				data: { url: lookupUrl },
			} );

			if ( metadata.title ) {
				setTitle( metadata.title );
			}

			// The page's own timing, or none: the popup's default end must
			// not stand in for a time the page didn't give.
			const timing = getLookupTiming( metadata );

			if ( timing ) {
				setAllDay( timing.allDay );
				setStartDate( timing.startDate );
				setStartTime( timing.startTime );
				setEndDate( timing.endDate );
				setEndTime( timing.endTime );
			} else if ( ! timingEdited ) {
				// The page gave no start: drop the default or previously
				// imported times, so nothing looks imported. A single
				// event keeps the day picked in the calendar; when the
				// page lists several sessions, that day is no better than
				// a guess, so the date is cleared and must be entered.
				// Timing the user entered is kept.
				const day = metadata.timing_ambiguous ? '' : dateStr;
				setAllDay( false );
				setStartDate( day );
				setStartTime( '' );
				setEndDate( day );
				setEndTime( '' );
			}

			setTimingAmbiguous( Boolean( metadata.timing_ambiguous ) );

			setFetchedLocation( metadata.location || null );

			if ( metadata.location ) {
				const match = venues.find(
					( v ) =>
						v.name.toLowerCase() === metadata.location.toLowerCase()
				);
				if ( match ) {
					setVenueId( String( match.id ) );
				}
			}

			const found = metadata.found || [];
			setMissingFields(
				[ 'start', 'end', 'location' ].filter(
					( field ) => ! found.includes( field )
				)
			);

			setActiveTab( 'manual' );
		} catch ( err ) {
			setLookupError(
				err.message ||
					__( 'Could not look up that page.', 'fair-events' )
			);
		} finally {
			setIsLookingUp( false );
		}
	};

	const timingSetters = {
		allDay: setAllDay,
		startDate: setStartDate,
		startTime: setStartTime,
		endDate: setEndDate,
		endTime: setEndTime,
	};

	const handleTimingChange = ( patch ) => {
		setTimingEdited( true );
		// After a lookup cleared both dates, the first start date entered
		// also fills the empty end date, which saving would use anyway.
		const fields =
			patch.startDate && ! endDate && ! ( 'endDate' in patch )
				? { ...patch, endDate: patch.startDate }
				: patch;
		Object.entries( fields ).forEach( ( [ field, next ] ) =>
			timingSetters[ field ]( next )
		);
	};

	/*
	 * Fields other plugins add above Categories. Each is
	 * `{ name, render: ( { value, onChange, disabled } ) => ReactNode,
	 * requestData: ( value ) => Object }`; the popup keeps each field's
	 * value and merges its requestData() into the create request.
	 */
	const extensionFields = applyFilters(
		'fairEvents.calendar.quickEventFields',
		[]
	);

	const setExtensionValue = ( name, value ) =>
		setExtensionValues( ( prev ) => ( { ...prev, [ name ]: value } ) );

	const extensionRequestData = () =>
		extensionFields.reduce(
			( data, field ) => ( {
				...data,
				...( field.requestData?.( extensionValues[ field.name ] ) ||
					{} ),
			} ),
			{}
		);

	const timingError = getTimingError(
		{ startDate, endDate, startTime, endTime, allDay },
		{ requireDate: true }
	);

	const handleSubmit = async ( e ) => {
		e.preventDefault();

		// A double click or Enter can arrive before the busy re-render.
		if ( isSaving ) {
			return;
		}

		if ( ! title.trim() ) {
			setError( __( 'Title is required.', 'fair-events' ) );
			return;
		}

		if ( timingError ) {
			return;
		}

		setIsSaving( true );
		setError( null );

		// An empty time field is sent as null (not set), and an all-day
		// event has no times.
		const timeValue = ( time ) =>
			! allDay && time ? `${ time }:00` : null;

		try {
			const eventDate = await apiFetch( {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					...extensionRequestData(),
					title,
					start_date: startDate,
					end_date: endDate || startDate,
					start_time: timeValue( startTime ),
					end_time: timeValue( endTime ),
					all_day: allDay,
					venue_id: venueId
						? Number.parseInt( venueId, 10 )
						: undefined,
					link_type: linkType === 'post' ? 'none' : linkType,
					external_url:
						linkType === 'external' ? externalUrl : undefined,
					categories,
					rrule: buildRRule( recurrence ),
				},
			} );

			if ( linkType === 'post' && linkPostId ) {
				try {
					await apiFetch( {
						path: `/fair-events/v1/event-dates/${ eventDate.id }/link-post`,
						method: 'POST',
						data: {
							post_id: Number.parseInt( linkPostId, 10 ),
						},
					} );
				} catch ( linkErr ) {
					// The event exists, so the popup closes and the calendar
					// reports the partial result with a retry for this event.
					const linkedPost = searchResults.find(
						( result ) => String( result.id ) === linkPostId
					);
					onSuccess( eventDate, {
						linkFailure: {
							postId: Number.parseInt( linkPostId, 10 ),
							postTitle: linkedPost
								? decodeEntityText( linkedPost.title )
								: '',
							message: linkErr.message || '',
						},
					} );
					return;
				}
			}

			onSuccess( eventDate );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to create event.', 'fair-events' )
			);
		} finally {
			setIsSaving( false );
		}
	};

	const venueOptions = [
		{ label: __( '— No venue —', 'fair-events' ), value: '' },
		...venues.map( ( v ) => ( { label: v.name, value: String( v.id ) } ) ),
		{
			label: __( 'Add new venue', 'fair-events' ),
			value: ADD_NEW_VENUE_VALUE,
		},
	];

	const handleVenueChange = ( value ) => {
		if ( value === ADD_NEW_VENUE_VALUE ) {
			setIsCreatingVenue( true );
			return;
		}
		setVenueId( value );
	};

	const handleVenueCreated = ( venue ) => {
		setVenues( ( prev ) => [ ...prev, venue ] );
		setVenueId( String( venue.id ) );
		setIsCreatingVenue( false );
	};

	return (
		<Modal
			title={ __( 'Quick Add Event', 'fair-events' ) }
			onRequestClose={ onClose }
			style={ { maxWidth: '600px', width: '100%' } }
		>
			<form onSubmit={ handleSubmit }>
				<VStack spacing={ 4 }>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }

					<ToggleGroupControl
						label={ __( 'Add event', 'fair-events' ) }
						hideLabelFromVision
						value={ activeTab }
						onChange={ setActiveTab }
						isBlock
					>
						<ToggleGroupControlOption
							value="manual"
							label={ __( 'Manual', 'fair-events' ) }
						/>
						<ToggleGroupControlOption
							value="url"
							label={ __( 'From URL', 'fair-events' ) }
						/>
					</ToggleGroupControl>

					{ 'url' === activeTab && (
						<VStack spacing={ 4 }>
							{ lookupError && (
								<Notice status="error" isDismissible={ false }>
									{ lookupError }
								</Notice>
							) }

							<TextControl
								label={ __( 'Event page URL', 'fair-events' ) }
								type="url"
								value={ lookupUrl }
								onChange={ setLookupUrl }
								placeholder="https://"
								autoFocus
							/>

							<HStack justify="flex-start">
								<Button
									variant="secondary"
									isBusy={ isLookingUp }
									disabled={
										isLookingUp || ! lookupUrl.trim()
									}
									onClick={ handleLookup }
								>
									{ __( 'Look up', 'fair-events' ) }
								</Button>
							</HStack>
						</VStack>
					) }

					{ 'manual' === activeTab && timingAmbiguous && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'This page lists several sessions. Enter the date and times of the one you are adding.',
								'fair-events'
							) }
						</Notice>
					) }

					{ 'manual' === activeTab && missingFields.length > 0 && (
						<Notice status="info" isDismissible={ false }>
							{ sprintf(
								/* translators: %s: comma-separated list of missing field names */
								__(
									"This page didn't specify: %s. Fill these in manually.",
									'fair-events'
								),
								missingFields
									.map( ( field ) => {
										if ( 'start' === field ) {
											return __(
												'start date',
												'fair-events'
											);
										}
										if ( 'end' === field ) {
											return __(
												'end date',
												'fair-events'
											);
										}
										return __( 'location', 'fair-events' );
									} )
									.join( ', ' )
							) }
						</Notice>
					) }

					{ 'manual' === activeTab && (
						<>
							<TextControl
								label={ __( 'Title', 'fair-events' ) }
								value={ title }
								onChange={ setTitle }
								required
								autoFocus
							/>

							{ extensionFields.map( ( field ) => (
								<Fragment key={ field.name }>
									{ field.render( {
										value: extensionValues[ field.name ],
										onChange: ( value ) =>
											setExtensionValue(
												field.name,
												value
											),
										disabled: isSaving,
									} ) }
								</Fragment>
							) ) }

							<CategoryInput
								value={ categories }
								categories={ availableCategories }
								onChange={ setCategories }
							/>

							<EventTimingFields
								value={ {
									allDay,
									startDate,
									startTime,
									endDate,
									endTime,
								} }
								onChange={ handleTimingChange }
								error={ timingError }
								datesRequired
							/>

							<SelectControl
								label={ __( 'Venue', 'fair-events' ) }
								value={ venueId }
								options={ venueOptions }
								onChange={ handleVenueChange }
								help={
									fetchedLocation
										? sprintf(
												/* translators: %s: location name found on the source page */
												__(
													'From the page: %s',
													'fair-events'
												),
												fetchedLocation
											)
										: undefined
								}
							/>

							{ isCreatingVenue && (
								<InlineVenueCreator
									onCreate={ handleVenueCreated }
									onCancel={ () =>
										setIsCreatingVenue( false )
									}
								/>
							) }

							<PanelBody
								title={ __( 'More options', 'fair-events' ) }
								initialOpen={ false }
							>
								<VStack spacing={ 4 }>
									<RadioControl
										label={ __( 'Link to', 'fair-events' ) }
										selected={ linkType }
										options={ [
											{
												label: __(
													'Nowhere — show details only',
													'fair-events'
												),
												value: 'none',
											},
											{
												label: __(
													'An external website',
													'fair-events'
												),
												value: 'external',
											},
											{
												label: __(
													'A page on this site',
													'fair-events'
												),
												value: 'post',
											},
										] }
										onChange={ setLinkType }
									/>

									{ linkType === 'external' && (
										<TextControl
											label={ __(
												'External URL',
												'fair-events'
											) }
											type="url"
											value={ externalUrl }
											onChange={ setExternalUrl }
											placeholder="https://"
										/>
									) }

									{ linkType === 'post' && (
										<VStack spacing={ 2 }>
											<TextControl
												label={ __(
													'Search posts by title',
													'fair-events'
												) }
												onChange={ handleSearchPosts }
												placeholder={ __(
													'Start typing to search...',
													'fair-events'
												) }
											/>
											{ searchResults.length > 0 && (
												<SelectControl
													label={ __(
														'Select a post',
														'fair-events'
													) }
													value={ linkPostId }
													options={ [
														{
															label: __(
																'Select...',
																'fair-events'
															),
															value: '',
														},
														...searchResults.map(
															( r ) => ( {
																label: decodeEntityText(
																	r.title
																),
																value: String(
																	r.id
																),
															} )
														),
													] }
													onChange={ setLinkPostId }
												/>
											) }
										</VStack>
									) }

									<RecurrenceControl
										value={ recurrence }
										onChange={ setRecurrence }
									/>
								</VStack>
							</PanelBody>
						</>
					) }

					<HStack justify="flex-end" spacing={ 2 }>
						<Button
							variant="tertiary"
							onClick={ onClose }
							disabled={ isSaving }
						>
							{ __( 'Cancel', 'fair-events' ) }
						</Button>
						{ 'manual' === activeTab && (
							<Button
								variant="primary"
								type="submit"
								isBusy={ isSaving }
								disabled={
									isSaving || ! title.trim() || !! timingError
								}
							>
								{ __( 'Create Event', 'fair-events' ) }
							</Button>
						) }
					</HStack>
				</VStack>
			</form>
		</Modal>
	);
}
