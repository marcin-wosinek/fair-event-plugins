/**
 * WordPress dependencies
 */
import { useState, useEffect, useMemo, useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews';
import {
	Card,
	CardHeader,
	CardBody,
	Button,
	Spinner,
	Notice,
	Modal,
	TextControl,
	TextareaControl,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import ConfirmActionModal from '../components/ConfirmActionModal.js';

const VENUE_FIELDS = [
	'name',
	'address',
	'latitude',
	'longitude',
	'facebook_page_link',
	'instagram_handle',
	'website_url',
];

const DEFAULT_LAYOUTS = {
	table: {},
};

// No `sort`, `page` or `perPage`: the server returns venues alphabetically,
// and every match stays on one page so "Select all" covers all of them.
const DEFAULT_VIEW = {
	type: 'table',
	search: '',
	filters: [],
	titleField: 'name',
	fields: [ 'address' ],
	layout: {
		enableMoving: false,
		styles: { address: { width: '45%' } },
	},
};

const FIELDS = [
	{
		id: 'name',
		label: __( 'Name', 'fair-events' ),
		enableSorting: false,
		enableHiding: false,
		filterBy: false,
		getValue: ( { item } ) => item.name,
		render: ( { item } ) => (
			<span data-venue-id={ item.id }>
				{ item.maps_url ? (
					<a
						href={ item.maps_url }
						target="_blank"
						rel="noopener noreferrer"
						aria-label={ sprintf(
							/* translators: %s is the venue name. */
							__(
								'%s — open in Google Maps (opens in a new tab)',
								'fair-events'
							),
							item.name
						) }
					>
						{ item.name }
					</a>
				) : (
					item.name
				) }
			</span>
		),
	},
	{
		id: 'address',
		label: __( 'Address', 'fair-events' ),
		enableSorting: false,
		enableHiding: false,
		filterBy: false,
		getValue: ( { item } ) => item.address || '',
		render: ( { item } ) =>
			item.address || <em>{ __( 'No address', 'fair-events' ) }</em>,
	},
];

// DataViews compares selected IDs as strings.
const getVenueId = ( venue ) => String( venue.id );

/**
 * Replace a decimal-comma separator with a dot, unless the value already
 * contains a dot (e.g. a pasted pair already split into its own field).
 *
 * @param {string} value Raw coordinate value.
 * @return {string} Normalized value.
 */
export function normalizeDecimalSeparator( value ) {
	if ( ! value || value.includes( '.' ) || ! value.includes( ',' ) ) {
		return value;
	}
	return value.replace( ',', '.' );
}

/**
 * Split a pasted "lat, lng" pair into its two parts. Only matches when the
 * comma is followed by whitespace (the shape mapping tools paste, e.g.
 * "39.4878023, -0.3613204") so a plain decimal-comma value like "39,48"
 * isn't misread as a pair.
 *
 * @param {string} value Raw latitude field value.
 * @return {{latitude: string, longitude: string}|null} The split pair, or null.
 */
export function splitCoordinatePair( value ) {
	const match = value.match( /^(-?\d+(?:\.\d+)?)\s*,\s+(-?\d+(?:\.\d+)?)$/ );
	if ( ! match ) {
		return null;
	}
	return { latitude: match[ 1 ], longitude: match[ 2 ] };
}

/**
 * Derive a coordinate validation error message from the current latitude/
 * longitude form values, or null when they're valid (including both blank).
 *
 * @param {string} latitude  Raw latitude field value.
 * @param {string} longitude Raw longitude field value.
 * @return {string|null} Translated error message, or null when valid.
 */
export function getCoordinateError( latitude, longitude ) {
	const lat = normalizeDecimalSeparator( ( latitude || '' ).trim() );
	const lng = normalizeDecimalSeparator( ( longitude || '' ).trim() );

	if ( ! lat && ! lng ) {
		return null;
	}

	if ( ! lat || ! lng ) {
		return __(
			'Enter both latitude and longitude, or leave both blank.',
			'fair-events'
		);
	}

	if ( Number.isNaN( Number( lat ) ) || Number.isNaN( Number( lng ) ) ) {
		return __(
			'Latitude and longitude must be numbers, e.g. 39.4878023, -0.3613204.',
			'fair-events'
		);
	}

	if ( Number( lat ) < -90 || Number( lat ) > 90 ) {
		return __( 'Latitude must be between -90 and 90.', 'fair-events' );
	}

	if ( Number( lng ) < -180 || Number( lng ) > 180 ) {
		return __( 'Longitude must be between -180 and 180.', 'fair-events' );
	}

	if ( lat.length > 20 || lng.length > 20 ) {
		return __(
			'Latitude and longitude must be 20 characters or fewer.',
			'fair-events'
		);
	}

	return null;
}

/**
 * Normalize text for search: lowercase and strip accents, so "arboles"
 * matches "Árboles".
 *
 * @param {string} value Raw text.
 * @return {string} Normalized text.
 */
export function normalizeSearchText( value ) {
	return ( value || '' )
		.normalize( 'NFD' )
		.replace( /[\u0300-\u036f]/g, '' )
		.toLowerCase();
}

/**
 * Filter venues whose name or address contains the query as a partial,
 * case- and accent-insensitive match. A blank query returns all venues.
 * The original ordering is preserved.
 *
 * @param {Array}  venues Venues to filter.
 * @param {string} query  Raw search query.
 * @return {Array} Matching venues.
 */
export function filterVenues( venues, query ) {
	const needle = normalizeSearchText( ( query || '' ).trim() );
	if ( ! needle ) {
		return venues;
	}
	return venues.filter(
		( venue ) =>
			normalizeSearchText( venue.name ).includes( needle ) ||
			normalizeSearchText( venue.address ).includes( needle )
	);
}

/**
 * @param {Object}  props                   Component props.
 * @param {boolean} [props.canDeleteVenues] Whether the current user may delete
 *                                           venues. Defaults to false so the
 *                                           control stays hidden unless the
 *                                           server explicitly grants it.
 */
const VenuesApp = ( { canDeleteVenues = false } ) => {
	const [ venues, setVenues ] = useState( [] );
	const [ loading, setLoading ] = useState( true );
	const [ hasLoaded, setHasLoaded ] = useState( false );
	const [ loadError, setLoadError ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ isFormOpen, setIsFormOpen ] = useState( false );
	const [ editingVenue, setEditingVenue ] = useState( null );
	const [ formData, setFormData ] = useState( {
		name: '',
		address: '',
		latitude: '',
		longitude: '',
		facebook_page_link: '',
		instagram_handle: '',
		website_url: '',
	} );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ deleteTarget, setDeleteTarget ] = useState( null );
	const [ isDeleting, setIsDeleting ] = useState( false );
	const [ deleteError, setDeleteError ] = useState( null );
	const [ deleteOutcomeUnknown, setDeleteOutcomeUnknown ] = useState( false );
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const [ selection, setSelection ] = useState( [] );
	const [ isImporting, setIsImporting ] = useState( false );
	const [ mapsPreviewUrl, setMapsPreviewUrl ] = useState( null );
	const [ isMapsPreviewLoading, setIsMapsPreviewLoading ] = useState( false );
	const [ mapsPreviewError, setMapsPreviewError ] = useState( null );
	const mapsPreviewRequest = useRef( 0 );

	const listRef = useRef( null );
	const addButtonRef = useRef( null );
	// The venue whose row gets keyboard focus once its dialog is gone.
	const focusVenueIdRef = useRef( null );

	const matchingVenues = useMemo(
		() => filterVenues( venues, view.search ),
		[ venues, view.search ]
	);
	const paginationInfo = useMemo(
		() => ( { totalItems: matchingVenues.length, totalPages: 1 } ),
		[ matchingVenues ]
	);

	const coordinateError = getCoordinateError(
		formData.latitude,
		formData.longitude
	);

	useEffect( () => {
		loadVenues();
	}, [] );

	useEffect( () => {
		if ( ! isFormOpen ) {
			return undefined;
		}

		const address = formData.address.trim();
		const latitude = formData.latitude.trim();
		const longitude = formData.longitude.trim();
		const hasLocation = !! ( address || latitude || longitude );
		const requestId = ++mapsPreviewRequest.current;

		setMapsPreviewUrl( null );
		setMapsPreviewError( null );

		if ( ! hasLocation || coordinateError ) {
			setIsMapsPreviewLoading( false );
			return undefined;
		}

		setIsMapsPreviewLoading( true );
		const timeout = setTimeout( async () => {
			try {
				const response = await apiFetch( {
					path: '/fair-events/v1/venues/maps-url',
					method: 'POST',
					data: { address, latitude, longitude },
				} );
				if ( requestId === mapsPreviewRequest.current ) {
					setMapsPreviewUrl( response.maps_url );
				}
			} catch ( err ) {
				if ( requestId === mapsPreviewRequest.current ) {
					setMapsPreviewError(
						err.message ||
							__(
								'The Google Maps link could not be generated.',
								'fair-events'
							)
					);
				}
			} finally {
				if ( requestId === mapsPreviewRequest.current ) {
					setIsMapsPreviewLoading( false );
				}
			}
		}, 350 );

		return () => clearTimeout( timeout );
	}, [
		isFormOpen,
		formData.address,
		formData.latitude,
		formData.longitude,
		coordinateError,
	] );

	// Venues that are gone also leave the selection.
	const applyVenues = ( data ) => {
		const ids = new Set( data.map( getVenueId ) );
		setVenues( data );
		setSelection( ( prev ) => prev.filter( ( id ) => ids.has( id ) ) );
		setHasLoaded( true );
	};

	const loadVenues = async () => {
		setLoading( true );
		setLoadError( null );

		try {
			const data = await apiFetch( {
				path: '/fair-events/v1/venues',
			} );
			applyVenues( data );
		} catch ( err ) {
			setLoadError(
				err.message || __( 'Failed to load venues.', 'fair-events' )
			);
		} finally {
			setLoading( false );
		}
	};

	// A menu item that opened a dialog is gone by the time the dialog closes,
	// and DataViews makes the table inert while it reloads. Hand focus back
	// once both are over, unless the user has moved on by then.
	const isDialogOpen = isFormOpen || !! deleteTarget;
	useEffect( () => {
		if ( isDialogOpen || loading || focusVenueIdRef.current === null ) {
			return;
		}
		const { activeElement, body } = document;
		if ( ! activeElement || activeElement === body ) {
			const row = listRef.current
				?.querySelector(
					`[data-venue-id="${ focusVenueIdRef.current }"]`
				)
				?.closest( 'tr' );
			(
				row?.querySelector( 'button[aria-haspopup]' ) ||
				listRef.current?.querySelector( 'input[type="search"]' ) ||
				addButtonRef.current
			)?.focus();
		}
		focusVenueIdRef.current = null;
	}, [ isDialogOpen, loading ] );

	const handleCreate = () => {
		setEditingVenue( null );
		setFormData( {
			name: '',
			address: '',
			latitude: '',
			longitude: '',
			facebook_page_link: '',
			instagram_handle: '',
			website_url: '',
		} );
		setIsFormOpen( true );
	};

	const handleEdit = ( venue ) => {
		focusVenueIdRef.current = venue.id;
		setEditingVenue( venue );
		setFormData( {
			name: venue.name,
			address: venue.address || '',
			latitude: venue.latitude || '',
			longitude: venue.longitude || '',
			facebook_page_link: venue.facebook_page_link || '',
			instagram_handle: venue.instagram_handle || '',
			website_url: venue.website_url || '',
		} );
		setIsFormOpen( true );
	};

	const handleDelete = ( venue ) => {
		focusVenueIdRef.current = venue.id;
		setDeleteError( null );
		setDeleteOutcomeUnknown( false );
		setDeleteTarget( venue );
	};

	const closeDeleteDialog = () => {
		setDeleteTarget( null );
		setDeleteError( null );
		setDeleteOutcomeUnknown( false );
	};

	const confirmDelete = async () => {
		if ( isDeleting || ! deleteTarget ) {
			return;
		}

		const venue = deleteTarget;
		const deletedMessage = sprintf(
			/* translators: %s: venue name */
			__( 'Venue %s deleted.', 'fair-events' ),
			venue.name
		);

		setIsDeleting( true );
		setDeleteError( null );
		setError( null );
		setSuccess( null );

		try {
			await apiFetch( {
				path: `/fair-events/v1/venues/${ venue.id }`,
				method: 'DELETE',
			} );
			closeDeleteDialog();
			setSuccess( deletedMessage );
			// Drop the row at once, also when the refresh fails.
			applyVenues( venues.filter( ( v ) => v.id !== venue.id ) );
			loadVenues();
		} catch ( err ) {
			// A failed request says nothing certain about what was saved, so
			// read the list back before offering another attempt.
			try {
				const data = await apiFetch( {
					path: '/fair-events/v1/venues',
				} );
				applyVenues( data );
				setLoadError( null );
				if ( data.some( ( v ) => v.id === venue.id ) ) {
					setDeleteError(
						sprintf(
							/* translators: 1: venue name, 2: error message */
							__(
								'%1$s was not deleted: %2$s It is still in the list, but event dates may already have lost it as their venue — check them before trying again.',
								'fair-events'
							),
							venue.name,
							err.message ||
								__( 'Failed to delete venue.', 'fair-events' )
						)
					);
				} else {
					closeDeleteDialog();
					setSuccess( deletedMessage );
				}
			} catch ( reloadErr ) {
				setDeleteOutcomeUnknown( true );
				setDeleteError(
					sprintf(
						/* translators: %s: venue name */
						__(
							'Could not confirm whether %s was deleted. Reload the page to see the current venues before trying again.',
							'fair-events'
						),
						venue.name
					)
				);
			}
		} finally {
			setIsDeleting( false );
		}
	};

	const handleFormSubmit = async ( e ) => {
		e.preventDefault();
		setIsSaving( true );
		setError( null );

		try {
			if ( editingVenue ) {
				await apiFetch( {
					path: `/fair-events/v1/venues/${ editingVenue.id }`,
					method: 'PUT',
					data: formData,
				} );
				setSuccess(
					__( 'Venue updated successfully.', 'fair-events' )
				);
			} else {
				await apiFetch( {
					path: '/fair-events/v1/venues',
					method: 'POST',
					data: formData,
				} );
				setSuccess(
					__( 'Venue created successfully.', 'fair-events' )
				);
			}
			setIsFormOpen( false );
			setEditingVenue( null );
			loadVenues();
		} catch ( err ) {
			setError(
				err.message ||
					( editingVenue
						? __( 'Failed to update venue.', 'fair-events' )
						: __( 'Failed to create venue.', 'fair-events' ) )
			);
		} finally {
			setIsSaving( false );
		}
	};

	const handleLatitudeChange = ( value ) => {
		const pair = splitCoordinatePair( value.trim() );
		if ( pair ) {
			setMapsPreviewUrl( null );
			setMapsPreviewError( null );
			setFormData( {
				...formData,
				latitude: pair.latitude,
				longitude: pair.longitude,
			} );
			return;
		}
		setFormData( { ...formData, latitude: value } );
	};

	const handleFormCancel = () => {
		setIsFormOpen( false );
		setEditingVenue( null );
	};

	const handleChangeView = ( nextView ) => {
		if ( nextView.search !== view.search ) {
			setSelection( [] );
		}
		setView( nextView );
	};

	const handleExport = ( items ) => {
		const venuesToExport = items.map( ( v ) => {
			const exported = {};
			VENUE_FIELDS.forEach( ( field ) => {
				if ( v[ field ] ) {
					exported[ field ] = v[ field ];
				}
			} );
			return exported;
		} );

		const blob = new Blob( [ JSON.stringify( venuesToExport, null, 2 ) ], {
			type: 'application/json',
		} );
		const url = URL.createObjectURL( blob );
		const a = document.createElement( 'a' );
		a.href = url;
		a.download = 'venues.json';
		a.click();
		URL.revokeObjectURL( url );
		setSuccess(
			// translators: %d is the number of exported venues
			__( '%d venue(s) exported.', 'fair-events' ).replace(
				'%d',
				venuesToExport.length
			)
		);
	};

	const handleImport = async ( e ) => {
		const file = e.target.files[ 0 ];
		if ( ! file ) {
			return;
		}

		// Reset the input so the same file can be re-selected
		e.target.value = '';

		setIsImporting( true );
		setError( null );
		setSuccess( null );

		try {
			const text = await file.text();
			const importedVenues = JSON.parse( text );

			if ( ! Array.isArray( importedVenues ) ) {
				throw new Error(
					__(
						'Invalid file format. Expected a JSON array.',
						'fair-events'
					)
				);
			}

			let created = 0;
			const skippedCoordinates = [];
			for ( const venue of importedVenues ) {
				if ( ! venue.name ) {
					continue;
				}
				const data = {};
				VENUE_FIELDS.forEach( ( field ) => {
					if ( venue[ field ] ) {
						data[ field ] = venue[ field ];
					}
				} );

				if ( getCoordinateError( data.latitude, data.longitude ) ) {
					delete data.latitude;
					delete data.longitude;
					skippedCoordinates.push( venue.name );
				}

				await apiFetch( {
					path: '/fair-events/v1/venues',
					method: 'POST',
					data,
				} );
				created++;
			}

			let message = sprintf(
				/* translators: %d is the number of imported venues */
				_n(
					'%d venue imported.',
					'%d venues imported.',
					created,
					'fair-events'
				),
				created
			);
			if ( skippedCoordinates.length > 0 ) {
				message += ` ${ sprintf(
					/* translators: %s is a comma-separated list of venue names */
					__(
						'Imported without coordinates (invalid): %s',
						'fair-events'
					),
					skippedCoordinates.join( ', ' )
				) }`;
			}
			setSuccess( message );
			loadVenues();
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to import venues.', 'fair-events' )
			);
		} finally {
			setIsImporting( false );
		}
	};

	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit', 'fair-events' ),
				isPrimary: true,
				callback: ( [ venue ] ) => handleEdit( venue ),
			},
			{
				id: 'export',
				label: __( 'Export', 'fair-events' ),
				supportsBulk: true,
				callback: handleExport,
			},
			...( canDeleteVenues
				? [
						{
							id: 'delete',
							label: __( 'Delete', 'fair-events' ),
							callback: ( [ venue ] ) => handleDelete( venue ),
						},
					]
				: [] ),
		],
		// The handlers only call state setters and write refs.
		[ canDeleteVenues ]
	);

	return (
		<div className="wrap fair-events-venues">
			<h1>{ __( 'Venues', 'fair-events' ) }</h1>

			{ error && (
				<Notice
					status="error"
					isDismissible
					onRemove={ () => setError( null ) }
				>
					{ error }
				</Notice>
			) }

			{ loadError && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={ [
						{
							label: __( 'Refresh the list', 'fair-events' ),
							onClick: loadVenues,
						},
					] }
				>
					{ loadError }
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

			<Card style={ { marginTop: '16px' } }>
				<CardHeader>
					<h2>{ __( 'All Venues', 'fair-events' ) }</h2>
					<HStack spacing={ 2 } expanded={ false }>
						<Button
							variant="secondary"
							onClick={ () =>
								document
									.getElementById(
										'fair-events-venue-import'
									)
									.click()
							}
							isBusy={ isImporting }
							disabled={ isImporting }
						>
							{ __( 'Import', 'fair-events' ) }
						</Button>
						<input
							id="fair-events-venue-import"
							type="file"
							accept=".json"
							style={ { display: 'none' } }
							onChange={ handleImport }
						/>
						<Button
							ref={ addButtonRef }
							variant="primary"
							onClick={ handleCreate }
						>
							{ __( 'Add New Venue', 'fair-events' ) }
						</Button>
					</HStack>
				</CardHeader>
				{ ! hasLoaded && loading && (
					<CardBody>
						<div className="venues-loading" role="status">
							<Spinner />
							<p>{ __( 'Loading venues...', 'fair-events' ) }</p>
						</div>
					</CardBody>
				) }
				{ hasLoaded && venues.length === 0 && (
					<CardBody>
						<p className="venues-empty">
							{ __(
								'No venues found. Create your first venue to get started.',
								'fair-events'
							) }
						</p>
					</CardBody>
				) }
				{ venues.length > 0 && (
					<CardBody ref={ listRef }>
						<DataViews
							data={ matchingVenues }
							fields={ FIELDS }
							view={ view }
							onChangeView={ handleChangeView }
							paginationInfo={ paginationInfo }
							defaultLayouts={ DEFAULT_LAYOUTS }
							actions={ actions }
							getItemId={ getVenueId }
							isLoading={ loading }
							selection={ selection }
							onChangeSelection={ setSelection }
							empty={
								<p>
									{ __(
										'No matching venues.',
										'fair-events'
									) }
								</p>
							}
						>
							<div className="fair-events-venues__toolbar">
								<DataViews.Search
									label={ __(
										'Search venues',
										'fair-events'
									) }
								/>
								<p className="description">
									{ __(
										'Search by name or address',
										'fair-events'
									) }
								</p>
							</div>
							<DataViews.Layout />
							<DataViews.Footer />
						</DataViews>
					</CardBody>
				) }
			</Card>

			{ deleteTarget && (
				<ConfirmActionModal
					title={ __( 'Delete venue?', 'fair-events' ) }
					confirmLabel={ __( 'Delete venue', 'fair-events' ) }
					busyLabel={ __( 'Deleting…', 'fair-events' ) }
					isDestructive
					isBusy={ isDeleting }
					confirmDisabled={ deleteOutcomeUnknown }
					error={ deleteError }
					onConfirm={ confirmDelete }
					onCancel={ closeDeleteDialog }
				>
					<p style={ { margin: 0 } }>
						{ deleteTarget.address
							? sprintf(
									/* translators: 1: venue name, 2: venue address */
									__(
										'Delete the venue %1$s (%2$s)?',
										'fair-events'
									),
									deleteTarget.name,
									deleteTarget.address
								)
							: sprintf(
									/* translators: %s: venue name */
									__(
										'Delete the venue %s? It has no address.',
										'fair-events'
									),
									deleteTarget.name
								) }
					</p>
					<p style={ { margin: 0 } }>
						{ __(
							'Event dates that use this venue will be left without a venue. The events themselves and all their other details are kept.',
							'fair-events'
						) }
					</p>
					<p style={ { margin: 0 } }>
						{ __( 'This cannot be undone.', 'fair-events' ) }
					</p>
				</ConfirmActionModal>
			) }

			{ isFormOpen && (
				<Modal
					title={
						editingVenue
							? __( 'Edit Venue', 'fair-events' )
							: __( 'Add New Venue', 'fair-events' )
					}
					onRequestClose={ handleFormCancel }
					style={ { maxWidth: '500px', width: '100%' } }
				>
					<form onSubmit={ handleFormSubmit }>
						<VStack spacing={ 4 }>
							<TextControl
								label={ __( 'Name', 'fair-events' ) }
								value={ formData.name }
								onChange={ ( value ) =>
									setFormData( { ...formData, name: value } )
								}
								required
							/>
							<TextareaControl
								label={ __( 'Address', 'fair-events' ) }
								value={ formData.address }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										address: value,
									} )
								}
								help={ __(
									'Full address of the venue',
									'fair-events'
								) }
							/>
							{ formData.address &&
								! formData.latitude &&
								! formData.longitude && (
									<Notice
										status="info"
										isDismissible={ false }
									>
										{ __(
											'A map link will be generated from the address, but it may not point to an exact location. Add latitude and longitude coordinates for a precise pin.',
											'fair-events'
										) }
									</Notice>
								) }
							<TextControl
								label={ __( 'Latitude', 'fair-events' ) }
								value={ formData.latitude }
								onChange={ handleLatitudeChange }
								help={
									coordinateError ||
									__(
										'Latitude coordinate (e.g., 39.4878023). You can also paste a latitude, longitude pair.',
										'fair-events'
									)
								}
								className={
									coordinateError ? 'has-error' : undefined
								}
							/>
							<TextControl
								label={ __( 'Longitude', 'fair-events' ) }
								value={ formData.longitude }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										longitude: value,
									} )
								}
								help={
									coordinateError ||
									__(
										'Longitude coordinate (e.g., -0.3613204)',
										'fair-events'
									)
								}
								className={
									coordinateError ? 'has-error' : undefined
								}
							/>
							<div>
								<Button
									variant="secondary"
									href={ mapsPreviewUrl || undefined }
									target={
										mapsPreviewUrl ? '_blank' : undefined
									}
									rel={
										mapsPreviewUrl
											? 'noopener noreferrer'
											: undefined
									}
									disabled={
										! mapsPreviewUrl || isMapsPreviewLoading
									}
									isBusy={ isMapsPreviewLoading }
								>
									{ __(
										'Test Google Maps link',
										'fair-events'
									) }
								</Button>
								<p className="description" aria-live="polite">
									{ isMapsPreviewLoading
										? __(
												'Generating the Google Maps link…',
												'fair-events'
											)
										: coordinateError ||
											mapsPreviewError ||
											( ! formData.address.trim() &&
											! formData.latitude.trim() &&
											! formData.longitude.trim()
												? __(
														'Enter an address or coordinates to test the Google Maps link.',
														'fair-events'
													)
												: mapsPreviewUrl
													? __(
															'The link uses the current unsaved location values.',
															'fair-events'
														)
													: __(
															'A Google Maps link is not available for these values.',
															'fair-events'
														) ) }
								</p>
							</div>
							<TextControl
								label={ __(
									'Facebook Page Link',
									'fair-events'
								) }
								value={ formData.facebook_page_link }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										facebook_page_link: value,
									} )
								}
								type="url"
								help={ __(
									'URL to Facebook page',
									'fair-events'
								) }
							/>
							<TextControl
								label={ __(
									'Instagram Handle',
									'fair-events'
								) }
								value={ formData.instagram_handle }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										instagram_handle: value,
									} )
								}
								help={ __(
									'Instagram username without @ (e.g., venue_name)',
									'fair-events'
								) }
							/>
							<TextControl
								label={ __( 'Website URL', 'fair-events' ) }
								value={ formData.website_url }
								onChange={ ( value ) =>
									setFormData( {
										...formData,
										website_url: value,
									} )
								}
								type="url"
								help={ __(
									'Website URL of the venue',
									'fair-events'
								) }
							/>
							<HStack justify="flex-end" spacing={ 2 }>
								<Button
									variant="tertiary"
									onClick={ handleFormCancel }
									disabled={ isSaving }
								>
									{ __( 'Cancel', 'fair-events' ) }
								</Button>
								<Button
									variant="primary"
									type="submit"
									isBusy={ isSaving }
									disabled={
										isSaving ||
										! formData.name ||
										!! coordinateError
									}
								>
									{ editingVenue
										? __( 'Update Venue', 'fair-events' )
										: __( 'Create Venue', 'fair-events' ) }
								</Button>
							</HStack>
						</VStack>
					</form>
				</Modal>
			) }
		</div>
	);
};

export default VenuesApp;
