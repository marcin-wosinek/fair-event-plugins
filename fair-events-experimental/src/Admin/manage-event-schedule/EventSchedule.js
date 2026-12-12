/**
 * Event Schedule - Manage Event tab
 *
 * Lets an organizer define the event program: a title and start and end
 * for each item, whether or not it is also a workshop from Prices. All edits stay in this
 * component's state until "Save schedule" sends the whole schedule; a
 * rejected save changes nothing, here or on the server.
 *
 * While the `event-images` bundle is on, each saved item also shows its
 * own photos (#2736), supplied through SCHEDULE_PHOTOS_FILTER and saved
 * per item; without the bundle the tab works the same, without photos.
 *
 * @package FairEventsExperimental
 */

import { useState, useEffect, useMemo, useCallback } from '@wordpress/element';
import {
	Card,
	CardBody,
	Button,
	Spinner,
	Notice,
	TextControl,
	SelectControl,
	ToggleControl,
	DropdownMenu,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { applyFilters } from '@wordpress/hooks';
import { SCHEDULE_PHOTOS_FILTER } from '../components/schedulePhotosFilter.js';
import {
	endForLength,
	entryFromItem,
	entryName,
	errorsByEntry,
	eventWindow,
	inputLimits,
	lengthControl,
	newEntry,
	overlapsByEntry,
	serialize,
	toPayload,
	validateEntries,
	windowProblems,
} from './scheduleModel.js';

const TAB_NAME = 'schedule';

export default function EventSchedule( {
	eventDateId,
	eventDate,
	setTabDirty,
	getTabDraft,
	setTabDraft,
	onEnabledChange,
} ) {
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ entries, setEntries ] = useState( [] );
	// Serialized entries as last loaded or saved; null until loaded.
	const [ savedState, setSavedState ] = useState( null );
	const [ options, setOptions ] = useState( [] );
	const [ readOnly, setReadOnly ] = useState( false );
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ fieldErrors, setFieldErrors ] = useState( {} );
	// Server warnings by saved item ID (e.g. outside the event's dates).
	const [ warnings, setWarnings ] = useState( {} );
	const [ removeTarget, setRemoveTarget ] = useState( null );
	// Whether the schedule is on, and the value as last loaded or saved.
	const [ enabled, setEnabled ] = useState( false );
	const [ savedEnabled, setSavedEnabled ] = useState( false );
	// The per-item photo extension, resolved once: present only while the
	// `event-images` bundle is loaded.
	const [ photosExtension ] = useState( () =>
		applyFilters( SCHEDULE_PHOTOS_FILTER, null )
	);
	const [ photosDirty, setPhotosDirty ] = useState( false );
	// Bumped after each schedule save so the photos see new and removed items.
	const [ photosReload, setPhotosReload ] = useState( 0 );

	const applyResponse = useCallback( ( data ) => {
		const loaded = ( data.items || [] ).map( entryFromItem );
		setEntries( loaded );
		setSavedState( serialize( loaded ) );
		setOptions( data.options || [] );
		setEnabled( !! data.schedule_enabled );
		setSavedEnabled( !! data.schedule_enabled );
		setReadOnly( !! data.read_only );
		setWarnings(
			Object.fromEntries(
				( data.warnings || [] ).map( ( warning ) => [
					warning.id,
					warning.message,
				] )
			)
		);
	}, [] );

	useEffect( () => {
		let cancelled = false;

		apiFetch( {
			path: `/fair-events/v1/event-dates/${ eventDateId }/schedule`,
		} )
			.then( ( data ) => {
				if ( cancelled ) {
					return;
				}
				applyResponse( data );

				// Unsaved edits parked when the organizer switched tabs win
				// over what was just loaded; the option list still comes
				// from the server.
				const draft = getTabDraft?.( TAB_NAME );
				if ( draft ) {
					setEntries( draft.entries );
					setEnabled( draft.enabled );
					setSavedState( draft.savedState );
					setSavedEnabled( draft.savedEnabled );
					setFieldErrors( draft.fieldErrors || {} );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setLoadError(
						err.message ||
							__(
								'Failed to load the schedule.',
								'fair-events-experimental'
							)
					);
				}
			} )
			.finally( () => {
				if ( ! cancelled ) {
					setLoading( false );
				}
			} );

		return () => {
			cancelled = true;
		};
	}, [ eventDateId, applyResponse, getTabDraft ] );

	const dirty =
		savedState !== null &&
		( enabled !== savedEnabled ||
			( enabled && serialize( entries ) !== savedState ) );

	// Report only once loaded: a tab that remounts with a parked draft is
	// still dirty while it loads, and reporting false meanwhile would drop
	// the host's leave-page warning until the draft is restored (#2749).
	// The tab's marker covers unsaved photo edits too.
	useEffect( () => {
		if ( savedState === null ) {
			return;
		}
		setTabDirty?.( TAB_NAME, dirty || photosDirty );
	}, [ dirty, photosDirty, savedState, setTabDirty ] );

	// Park unsaved edits with the host page, which outlives this tab.
	useEffect( () => {
		if ( savedState === null ) {
			return;
		}
		setTabDraft?.(
			TAB_NAME,
			dirty
				? { entries, enabled, savedState, savedEnabled, fieldErrors }
				: undefined
		);
	}, [
		dirty,
		entries,
		enabled,
		savedState,
		savedEnabled,
		fieldErrors,
		setTabDraft,
	] );

	const overlaps = useMemo( () => overlapsByEntry( entries ), [ entries ] );
	const win = useMemo( () => eventWindow( eventDate ), [ eventDate ] );

	const addableOptions = options.filter(
		( option ) =>
			! entries.some( ( entry ) => entry.ticket_option_id === option.id )
	);

	const updateEntry = ( key, changes ) => {
		// A retyped time drops the seconds it was stored with.
		const next = { ...changes };
		if ( 'startTime' in changes ) {
			next.startSeconds = '00';
		}
		if ( 'endTime' in changes ) {
			next.endSeconds = '00';
		}
		setEntries( ( prev ) =>
			prev.map( ( entry ) =>
				entry.key === key ? { ...entry, ...next } : entry
			)
		);
		// A changed field no longer shows the message about its old value.
		setFieldErrors( ( prev ) => {
			if ( ! prev[ key ] ) {
				return prev;
			}
			const remaining = { ...prev[ key ] };
			if ( 'title' in changes ) {
				delete remaining.title;
			}
			if ( 'startDate' in changes || 'startTime' in changes ) {
				delete remaining.start_datetime;
				delete remaining.end_datetime;
			}
			if ( 'endDate' in changes || 'endTime' in changes ) {
				delete remaining.end_datetime;
			}
			return { ...prev, [ key ]: remaining };
		} );
	};

	const addEntry = ( option = null ) => {
		setEntries( ( prev ) => [ ...prev, newEntry( eventDate, option ) ] );
		setSuccess( null );
	};

	const confirmRemove = () => {
		const key = removeTarget.key;
		setEntries( ( prev ) => prev.filter( ( entry ) => entry.key !== key ) );
		setFieldErrors( ( prev ) => {
			const { [ key ]: removed, ...rest } = prev; // eslint-disable-line no-unused-vars
			return rest;
		} );
		setRemoveTarget( null );
		setSuccess( null );
	};

	const handleSave = async () => {
		setSuccess( null );

		const clientErrors = enabled
			? validateEntries( entries, eventDate )
			: {};
		if ( Object.keys( clientErrors ).length ) {
			setFieldErrors( clientErrors );
			setError(
				__(
					'The schedule was not saved. Check the marked fields and save again.',
					'fair-events-experimental'
				)
			);
			return;
		}

		setSaving( true );
		setError( null );
		setFieldErrors( {} );

		try {
			const data = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/schedule`,
				method: 'PUT',
				data: enabled
					? {
							schedule_enabled: true,
							items: toPayload( entries ),
						}
					: { schedule_enabled: false },
			} );
			applyResponse( data );
			setPhotosReload( ( token ) => token + 1 );
			onEnabledChange?.( !! data.schedule_enabled );
			setSuccess( __( 'Schedule saved.', 'fair-events-experimental' ) );
		} catch ( err ) {
			// The entries stay exactly as typed: nothing was saved.
			setFieldErrors( errorsByEntry( err.data?.errors ) );
			setError(
				err.message ||
					__(
						'Failed to save the schedule. Your changes are still here — try again.',
						'fair-events-experimental'
					)
			);
		} finally {
			setSaving( false );
		}
	};

	if ( loading ) {
		return (
			<Card style={ { marginTop: '16px' } }>
				<CardBody>
					<Spinner />
				</CardBody>
			</Card>
		);
	}

	if ( loadError ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	}

	let addWorkshopReason = '';
	if ( ! options.length ) {
		addWorkshopReason = __(
			'Workshops come from the add-ons in Prices. Add one there first.',
			'fair-events-experimental'
		);
	} else if ( ! addableOptions.length ) {
		addWorkshopReason = __(
			'Every add-on from Prices is on the schedule already.',
			'fair-events-experimental'
		);
	}

	const removeMessage = () => {
		if ( ! removeTarget ) {
			return '';
		}
		const name = entryName( removeTarget );
		if ( removeTarget.ticket_option_id && ! removeTarget.bookable ) {
			return sprintf(
				/* translators: %s: workshop name */
				__(
					'Remove %s from the schedule? Once you save, its add-on in Prices can be booked again: this schedule entry was keeping new bookings closed.',
					'fair-events-experimental'
				),
				name
			);
		}
		if ( removeTarget.ticket_option_id ) {
			return sprintf(
				/* translators: %s: workshop name */
				__(
					'Remove %s from the schedule? Its add-on in Prices and its bookings stay as they are.',
					'fair-events-experimental'
				),
				name
			);
		}
		return sprintf(
			/* translators: %s: schedule item title */
			__( 'Remove %s from the schedule?', 'fair-events-experimental' ),
			name
		);
	};

	const dateField = ( entry, errors, config ) => (
		<TextControl
			min={ inputLimits( entry, win )[ config.field ]?.min }
			max={ inputLimits( entry, win )[ config.field ]?.max }
			className={
				errors[ config.errorKey ]
					? 'fair-events-schedule-field has-error'
					: 'fair-events-schedule-field'
			}
			label={ config.label }
			type={ config.type }
			value={ entry[ config.field ] }
			onChange={ ( value ) =>
				updateEntry( entry.key, { [ config.field ]: value } )
			}
			help={ config.showHelp ? errors[ config.errorKey ] : undefined }
			disabled={ readOnly }
			__next40pxDefaultSize
			__nextHasNoMarginBottom
		/>
	);

	const toggle = (
		<ToggleControl
			label={ __( 'Schedule', 'fair-events-experimental' ) }
			help={
				enabled
					? __(
							'The schedule is on. Turning it off hides it from the event and keeps what you entered.',
							'fair-events-experimental'
						)
					: __(
							'Turn on to define the event program: a title and start and end for each item.',
							'fair-events-experimental'
						)
			}
			checked={ enabled }
			onChange={ ( value ) => {
				setEnabled( value );
				setSuccess( null );
			} }
			disabled={ readOnly || saving }
			__nextHasNoMarginBottom
		/>
	);

	let statusText = '';
	if ( ! dirty && photosDirty ) {
		statusText = __(
			'The schedule has no unsaved changes. Some photos do: save them with Save photos on their item.',
			'fair-events-experimental'
		);
	} else if ( ! dirty ) {
		statusText = __( 'No unsaved changes.', 'fair-events-experimental' );
	}

	const renderBody = ( photos ) => (
		<VStack
			spacing={ 4 }
			className="fair-events-schedule"
			style={ { marginTop: '16px' } }
		>
			{ photos?.status }

			{ readOnly && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'The schedule is managed on the series. Its dates are shown shifted to this date.',
						'fair-events-experimental'
					) }
				</Notice>
			) }

			{ error && (
				<Notice
					status="error"
					isDismissible
					onRemove={ () => setError( null ) }
				>
					{ error }
				</Notice>
			) }

			{ success && (
				<Notice
					status="success"
					isDismissible
					onRemove={ () => setSuccess( null ) }
				>
					{ success }
				</Notice>
			) }

			<Card>
				<CardBody>{ toggle }</CardBody>
			</Card>

			{ ! readOnly && (
				<div className="fair-events-schedule-toolbar">
					<Button
						variant="primary"
						onClick={ handleSave }
						isBusy={ saving }
						disabled={ saving || ! dirty }
					>
						{ __( 'Save schedule', 'fair-events-experimental' ) }
					</Button>
					{ enabled && (
						<Button
							variant="secondary"
							onClick={ () => addEntry() }
						>
							{ __(
								'Add schedule item',
								'fair-events-experimental'
							) }
						</Button>
					) }
					{ enabled && addableOptions.length > 0 && (
						<DropdownMenu
							icon={ null }
							text={ __(
								'Add workshop',
								'fair-events-experimental'
							) }
							label={ __(
								'Add a workshop from Prices',
								'fair-events-experimental'
							) }
							toggleProps={ { variant: 'secondary' } }
							controls={ addableOptions.map( ( option ) => ( {
								title: option.name,
								onClick: () => addEntry( option ),
							} ) ) }
						/>
					) }
					{ enabled && addableOptions.length === 0 && (
						<Button
							variant="secondary"
							disabled
							accessibleWhenDisabled
							aria-describedby="fair-events-schedule-add-workshop-reason"
						>
							{ __( 'Add workshop', 'fair-events-experimental' ) }
						</Button>
					) }
					{ statusText && (
						<span className="fair-events-schedule-status">
							{ statusText }
						</span>
					) }
				</div>
			) }

			{ enabled && ! readOnly && addWorkshopReason && (
				<p
					id="fair-events-schedule-add-workshop-reason"
					className="fair-events-schedule-hint"
				>
					{ addWorkshopReason }
				</p>
			) }

			{ enabled && entries.length === 0 && (
				<Card>
					<CardBody>
						<p className="fair-events-schedule-empty">
							{ __(
								'Nothing is scheduled yet. Add a schedule item with a title and a start and end time. Workshops from Prices can be added too.',
								'fair-events-experimental'
							) }
						</p>
					</CardBody>
				</Card>
			) }

			{ enabled &&
				entries.map( ( entry ) => {
					// What the window says about the values as they are now,
					// then what the server last said about the saved ones.
					const errors = {
						...windowProblems( entry, win ),
						...( fieldErrors[ entry.key ] || {} ),
					};
					const length = lengthControl( entry, win );
					const isWorkshop = !! entry.ticket_option_id;
					const parallel = overlaps[ entry.key ] || [];

					return (
						<Card
							key={ entry.key }
							className="fair-events-schedule-entry"
						>
							<CardBody>
								<HStack
									alignment="top"
									justify="space-between"
									wrap
								>
									<div className="fair-events-schedule-entry-heading">
										<h3>{ entryName( entry ) }</h3>
										<span className="fair-events-schedule-badge">
											{ isWorkshop
												? __(
														'Workshop from Prices',
														'fair-events-experimental'
													)
												: __(
														'Schedule item',
														'fair-events-experimental'
													) }
										</span>
									</div>
									{ ! readOnly && (
										<Button
											variant="tertiary"
											isDestructive
											size="small"
											onClick={ () =>
												setRemoveTarget( entry )
											}
											aria-label={ sprintf(
												/* translators: %s: schedule entry name */
												__(
													'Remove %s',
													'fair-events-experimental'
												),
												entryName( entry )
											) }
										>
											{ __(
												'Remove',
												'fair-events-experimental'
											) }
										</Button>
									) }
								</HStack>

								{ entry.id && warnings[ entry.id ] && (
									<Notice
										status="warning"
										isDismissible={ false }
									>
										{ warnings[ entry.id ] }
									</Notice>
								) }

								{ parallel.length > 0 && (
									<p className="fair-events-schedule-hint">
										{ sprintf(
											/* translators: %s: comma-separated names of other schedule entries */
											_n(
												'Runs at the same time as %s.',
												'Runs at the same time as: %s.',
												parallel.length,
												'fair-events-experimental'
											),
											parallel
												.map( entryName )
												.join( ', ' )
										) }
									</p>
								) }

								<div className="fair-events-schedule-fields">
									<TextControl
										className={
											errors.title
												? 'fair-events-schedule-field is-full has-error'
												: 'fair-events-schedule-field is-full'
										}
										label={ __(
											'Title',
											'fair-events-experimental'
										) }
										value={ entry.title }
										onChange={ ( value ) =>
											updateEntry( entry.key, {
												title: value,
											} )
										}
										help={ errors.title }
										disabled={ readOnly }
										__next40pxDefaultSize
										__nextHasNoMarginBottom
									/>

									{ dateField( entry, errors, {
										label: __(
											'Start date',
											'fair-events-experimental'
										),
										type: 'date',
										field: 'startDate',
										errorKey: 'start_datetime',
										showHelp: true,
									} ) }
									{ dateField( entry, errors, {
										label: __(
											'Start time',
											'fair-events-experimental'
										),
										type: 'time',
										field: 'startTime',
										errorKey: 'start_datetime',
									} ) }
									{ dateField( entry, errors, {
										label: __(
											'End date',
											'fair-events-experimental'
										),
										type: 'date',
										field: 'endDate',
										errorKey: 'end_datetime',
										showHelp: true,
									} ) }
									{ dateField( entry, errors, {
										label: __(
											'End time',
											'fair-events-experimental'
										),
										type: 'time',
										field: 'endTime',
										errorKey: 'end_datetime',
									} ) }
									<SelectControl
										className="fair-events-schedule-field"
										label={ __(
											'Length',
											'fair-events-experimental'
										) }
										value={ length.value }
										options={ length.options }
										onChange={ ( value ) => {
											const minutes = Number( value );
											if ( minutes > 0 ) {
												updateEntry(
													entry.key,
													endForLength(
														entry,
														minutes
													)
												);
											}
										} }
										help={ length.help }
										disabled={ readOnly || length.disabled }
										__next40pxDefaultSize
										__nextHasNoMarginBottom
									/>
								</div>

								{ photos?.renderEntry(
									entry,
									entryName( entry )
								) }
							</CardBody>
						</Card>
					);
				} ) }

			<ConfirmDialog
				isOpen={ removeTarget !== null }
				onConfirm={ confirmRemove }
				onCancel={ () => setRemoveTarget( null ) }
				confirmButtonText={ __(
					'Remove from schedule',
					'fair-events-experimental'
				) }
				cancelButtonText={ __( 'Cancel', 'fair-events-experimental' ) }
			>
				<p>{ removeMessage() }</p>
				{ removeTarget && photos?.describeRemoval( removeTarget ) && (
					<p>{ photos.describeRemoval( removeTarget ) }</p>
				) }
			</ConfirmDialog>
		</VStack>
	);

	if ( ! photosExtension ) {
		return renderBody( null );
	}

	const { Controller } = photosExtension;
	return (
		<Controller
			eventDateId={ eventDateId }
			getTabDraft={ getTabDraft }
			setTabDraft={ setTabDraft }
			onDirtyChange={ setPhotosDirty }
			reloadToken={ photosReload }
		>
			{ renderBody }
		</Controller>
	);
}
