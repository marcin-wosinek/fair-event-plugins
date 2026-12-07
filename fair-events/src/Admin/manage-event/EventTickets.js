/**
 * Event Tickets Component
 *
 * Manages ticket types, sale periods, and pricing in a 2D grid.
 *
 * @package FairEvents
 */

import { useState, useEffect, useCallback, useRef } from '@wordpress/element';
import {
	Card,
	CardHeader,
	CardBody,
	Button,
	CheckboxControl,
	DropdownMenu,
	FormTokenField,
	MenuGroup,
	MenuItem,
	Modal,
	Panel,
	PanelBody,
	RadioControl,
	SelectControl,
	Spinner,
	Notice,
	TextControl,
	ToggleControl,
	VisuallyHidden,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { moreVertical } from '@wordpress/icons';
import apiFetch from '@wordpress/api-fetch';
import {
	KIND_A_LA_CARTA,
	activityPriceKey,
	isALaCarta,
	offeredCount,
	periodKey,
	serializeALaCarta,
	withALaCartaDraft,
	withoutALaCartaDraft,
} from './a-la-carta.js';
import SalePeriodsCalendar, { salePeriodColor } from './SalePeriodsCalendar.js';
import ReorderAddonsModal, { moveItem } from './ReorderAddonsModal.js';
import ConfirmActionModal from '../components/ConfirmActionModal.js';
import {
	resolveEffectiveSalePeriods,
	hasUsableSalePeriodRange,
} from './salePeriodBoundaries.js';
import { findUnavailableSaleDates } from './salePeriodAvailability.js';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import './event-tickets.css';

const shiftCalendarDate = ( dateStr, days ) => {
	if ( ! dateStr ) return '';
	const [ year, month, day ] = dateStr
		.split( ' ' )[ 0 ]
		.split( 'T' )[ 0 ]
		.split( '-' )
		.map( Number );
	const date = new Date( year, month - 1, day );
	date.setDate( date.getDate() + days );
	return [ date.getFullYear(), date.getMonth() + 1, date.getDate() ]
		.map( ( part, index ) =>
			index === 0 ? String( part ) : String( part ).padStart( 2, '0' )
		)
		.join( '-' );
};

export const exclusiveEndToInclusiveDate = ( dateStr ) =>
	shiftCalendarDate( dateStr, -1 );

export const inclusiveEndToExclusiveDate = ( dateStr ) =>
	shiftCalendarDate( dateStr, 1 );

// Site-local calendar day at local midnight, so no timezone conversion
// shifts the day (see UI_GUIDELINES.md "Dates and times").
const toCalendarDay = ( dateStr ) => {
	const [ year, month, day ] = dateStr
		.split( /[ T]/ )[ 0 ]
		.split( '-' )
		.map( Number );
	return new Date( year, month - 1, day );
};

/**
 * Format a sale period's days on sale as a compact localized range, e.g.
 * "Mar 3 – 15, 2027" or "Dec 20, 2027 – Jan 10, 2028" in English (US).
 * An unresolved boundary shows as an em dash; the known date still shows.
 *
 * @param {string|null} start        First day on sale (Y-m-d[ H:i:s]), or empty.
 * @param {string|null} inclusiveEnd Last day on sale (Y-m-d[ H:i:s]), or empty.
 * @param {string}      [locale]     Intl locale; the browser locale by default.
 * @return {string} The formatted range.
 */
export const formatSalePeriodRange = ( start, inclusiveEnd, locale ) => {
	const formatter = new Intl.DateTimeFormat( locale, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
	} );
	if ( start && inclusiveEnd && formatter.formatRange ) {
		return formatter.formatRange(
			toCalendarDay( start ),
			toCalendarDay( inclusiveEnd )
		);
	}
	const unknown = __( '—', 'fair-events' );
	return sprintf(
		/* translators: 1: first day of a ticket sale period, 2: last day of the sale period. Either may be "—" when not set. */
		__( '%1$s – %2$s', 'fair-events' ),
		start ? formatter.format( toCalendarDay( start ) ) : unknown,
		inclusiveEnd
			? formatter.format( toCalendarDay( inclusiveEnd ) )
			: unknown
	);
};

/**
 * Whether resolved sale periods need the organizer's attention: a boundary
 * that is missing and cannot be resolved automatically, or a period whose
 * days are out of order. Automatic boundaries count as set when they
 * resolve. No periods at all is nothing to fix yet: adding the first
 * ticket type creates an automatic period.
 *
 * @param {Object[]} resolvedPeriods Output of resolveEffectiveSalePeriods().
 * @return {boolean} True when the sale periods should be shown expanded.
 */
export const salePeriodsNeedAttention = ( resolvedPeriods ) =>
	resolvedPeriods.length > 0 &&
	( ! hasUsableSalePeriodRange( resolvedPeriods ) ||
		resolvedPeriods.some(
			( period ) => period.effectiveStart >= period.effectiveEnd
		) );

/**
 * The collapsed "Sale Periods" header: the period count and the days on
 * sale, from the first effective start through the last inclusive day.
 *
 * @param {Object[]} resolvedPeriods Output of resolveEffectiveSalePeriods().
 * @param {string}   [locale]        Intl locale; the browser locale by default.
 * @return {string} The summary, or '' without any period.
 */
export const summarizeSalePeriods = ( resolvedPeriods, locale ) => {
	if ( resolvedPeriods.length === 0 ) {
		return '';
	}
	const lastEnd = resolvedPeriods.at( -1 ).effectiveEnd;
	return sprintf(
		/* translators: 1: number of ticket sale periods, 2: date range of the whole sale, e.g. "Jan 1 – May 5, 2039" */
		_n(
			'%1$d period · %2$s',
			'%1$d periods · %2$s',
			resolvedPeriods.length,
			'fair-events'
		),
		resolvedPeriods.length,
		formatSalePeriodRange(
			resolvedPeriods[ 0 ].effectiveStart,
			lastEnd ? exclusiveEndToInclusiveDate( lastEnd ) : '',
			locale
		)
	);
};

// Client-only React key for activity rows, so inputs stay attached to the
// right activity when rows are reordered. Unsaved rows have no ID yet, so the
// index can't serve as a stable key. Stripped before saving.
let nextOptionClientKey = 0;
const newOptionClientKey = () => `option-${ ++nextOptionClientKey }`;

// Client-only identity for ticket types that have no ID yet. It keys the
// unsaved row and its price cells, so both follow the type when rows are
// reordered. Stripped before saving.
let nextTicketTypeClientKey = 0;
const newTicketTypeClientKey = () => `new-type-${ ++nextTicketTypeClientKey }`;

const ticketTypeKey = ( type ) =>
	type.id ? String( type.id ) : type.client_key;

// DOM id of a control inside a ticket's settings panel, so "Review settings"
// can focus the field an error refers to.
const ticketSettingsFieldId = ( type, field ) =>
	`fair-events-ticket-${ ticketTypeKey( type ) }-${ field }`;

export const moveToTop = ( items, index ) => moveItem( items, index, 0 );

// Insert an editable copy of the add-on at `index` right after it. The copy
// is built from the configuration fields only, so it carries no ID (the save
// creates a new add-on and bookings stay with the source) and no server
// metadata. A blank name stays blank, so the copy of an empty row is still
// skipped on save.
export const duplicateOption = ( items, index ) => {
	const source = items[ index ];
	if ( ! source ) {
		return items;
	}
	const copy = {
		name: source.name
			? sprintf(
					/* translators: %s: name of the add-on being duplicated */
					__( '%s Copy', 'fair-events' ),
					source.name
				)
			: '',
		short_name: source.short_name ?? '',
		price: source.price ?? 0,
		capacity: source.capacity ?? null,
		derive_price_from_sale_period: !! source.derive_price_from_sale_period,
		period_prices_map: { ...( source.period_prices_map || {} ) },
		client_key: newOptionClientKey(),
	};
	return [
		...items.slice( 0, index + 1 ),
		copy,
		...items.slice( index + 1 ),
	];
};

export default function EventTickets( {
	eventDateId,
	onSaveRef,
	startDate,
	endDate,
	lastOccurrenceDate,
	isSeries,
	eventTitle,
	eventDateLabel,
	onDirtyChange,
	onSavedSettingsChange,
} ) {
	// The editable title is stored with entities; decode it once for the
	// dialogs below (#2300).
	const eventName = decodeEntityText( eventTitle ).trim();
	const [ capacity, setCapacity ] = useState( '' );
	const [ eventEndDate, setEventEndDate ] = useState( endDate || '' );
	const [ ticketTypes, setTicketTypes ] = useState( [] );
	const [ salePeriods, setSalePeriods ] = useState( [] );
	const [ createdDate, setCreatedDate ] = useState( null );
	const [ prices, setPrices ] = useState( {} );
	const [ settings, setSettings ] = useState( {
		show_ticket_type_capacity: false,
		multiple_pricing_periods: false,
		minimum_activities: 0,
		show_ticket_type_minimum_activities: false,
		activity_period_pricing: false,
		show_ticket_type_end_date: false,
		schedule_enabled: false,
	} );
	const [ options, setOptions ] = useState( [] );
	const [ loading, setLoading ] = useState( true );
	const [ saving, setSaving ] = useState( false );
	const [ importing, setImporting ] = useState( false );
	// The file awaiting confirmation. Kept until the dialog closes so a failed
	// import can be retried without choosing the file again.
	const [ importFile, setImportFile ] = useState( null );
	const [ importError, setImportError ] = useState( null );
	const [ importOutcomeUnknown, setImportOutcomeUnknown ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ groups, setGroups ] = useState( [] );
	const [ showScopeModal, setShowScopeModal ] = useState( false );
	const [ showReorderModal, setShowReorderModal ] = useState( false );
	const [ pendingScope, setPendingScope ] = useState( 'single_instance' );
	const [ mergePeriodsDialogOpen, setMergePeriodsDialogOpen ] =
		useState( false );
	// Expanded "Ticket settings" panels, keyed by ticketTypeKey() so the
	// expansion follows its ticket when rows are reordered. Collapsed panels
	// only hide controls; their values stay in ticketTypes.
	const [ openTicketSettings, setOpenTicketSettings ] = useState( {} );
	// Settings field to focus once its panel has rendered open.
	const [ settingsFocusTarget, setSettingsFocusTarget ] = useState( null );
	// "Sale Periods" disclosure: null until the first load decides it from
	// the loaded configuration, then whatever the organizer toggles.
	const [ salePeriodsOpen, setSalePeriodsOpen ] = useState( null );
	const fileInputRef = useRef( null );
	// Blocks a second save before the first one's re-render disables the
	// button (UI_GUIDELINES.md "Pending and error behaviour").
	const savingRef = useRef( false );

	// Dirty-state tracking (#987): snapshot the save payload right after it's
	// loaded/saved so we can detect unsaved edits by re-serializing and
	// comparing.
	const [ snapshot, setSnapshot ] = useState( null );
	const [ loadGen, setLoadGen ] = useState( 0 );

	// An event loaded with more than one stored sale period always renders in
	// multiple-periods mode, regardless of the stored toggle, so no configured
	// period is ever hidden.
	const effectiveMultiple =
		salePeriods.length > 1 || settings.multiple_pricing_periods;
	// Payments are unavailable when the connector plugin is missing
	// (connectorActive !== true) or installed but not yet configured
	// (paymentConfigured === false). The two cases show different warnings.
	// wp_localize_script casts booleans to strings ("1"/""), so read the
	// connector flags tolerantly rather than comparing against real booleans.
	const asBool = ( v ) => v === true || v === '1' || v === 1;
	const connectorActive = asBool(
		window.fairPaymentsConnector?.connectorActive
	);
	const paymentConfigured = asBool(
		window.fairPaymentsConnector?.paymentConfigured
	);
	const paymentsUnavailable = ! connectorActive || ! paymentConfigured;
	// Any price > 0 across every source makes at least one ticket purchasable,
	// so the "payments not set up" warning is relevant. Free ticketing (all
	// prices 0) works without payments, so it must not trigger the warning.
	const hasPurchasablePrice =
		Object.values( prices ).some(
			( cell ) =>
				cell &&
				cell.enabled !== false &&
				Number.parseFloat( cell.price ) > 0
		) ||
		options.some( ( o ) => {
			if ( Number.parseFloat( o.price ) > 0 ) return true;
			return Object.values( o.period_prices_map || {} ).some(
				( v ) => Number.parseFloat( v ) > 0
			);
		} );
	const showPaymentsWarning = paymentsUnavailable && hasPurchasablePrice;
	const hasGroups = groups.length > 0;
	const groupNameById = Object.fromEntries(
		groups.map( ( g ) => [ g.id, g.name ] )
	);
	const groupIdByName = Object.fromEntries(
		groups.map( ( g ) => [ g.name, g.id ] )
	);
	const groupSuggestions = groups.map( ( g ) => g.name );

	const populateFromData = useCallback( ( data ) => {
		setLoadGen( ( g ) => g + 1 );
		setCapacity(
			data.capacity !== null && data.capacity !== undefined
				? String( data.capacity )
				: ''
		);
		if ( data.end_date ) {
			setEventEndDate( data.end_date );
		}
		// Display-only anchor of an empty first sale start; never saved.
		setCreatedDate( data.created_date || null );
		const loadedOptions = ( data.options || [] ).map( normalizeOption );
		const optionKeyById = Object.fromEntries(
			loadedOptions.map( ( o ) => [ o.id, o.client_key ] )
		);
		setTicketTypes(
			withALaCartaDraft(
				( data.ticket_types || [] ).map( ( type ) => ( {
					...type,
					...( type.id
						? {}
						: { client_key: newTicketTypeClientKey() } ),
					activities_enabled:
						type.recurrence_scope === 'multiple_instances'
							? false
							: type.activities_enabled !== false,
					maximum_activities: type.maximum_activities ?? null,
				} ) ),
				data,
				optionKeyById
			)
		);
		setSalePeriods(
			( data.sale_periods || [] ).map( ( p ) => ( {
				...p,
				sale_start: p.sale_start
					? p.sale_start.split( ' ' )[ 0 ].split( 'T' )[ 0 ]
					: '',
				sale_end: p.sale_end
					? p.sale_end.split( ' ' )[ 0 ].split( 'T' )[ 0 ]
					: '',
			} ) )
		);

		const priceMap = {};
		( data.ticket_types || [] ).forEach( ( type ) => {
			( data.sale_periods || [] ).forEach( ( period ) => {
				priceMap[ `${ type.id }-${ period.id }` ] = {
					price: '',
					capacity: '',
					enabled: false,
				};
			} );
		} );
		( data.prices || [] ).forEach( ( p ) => {
			const key = `${ p.ticket_type_id }-${ p.sale_period_id }`;
			priceMap[ key ] = {
				price: String( p.price ),
				capacity:
					p.capacity !== null && p.capacity !== undefined
						? String( p.capacity )
						: '',
				enabled: true,
			};
		} );
		setPrices( priceMap );

		if ( data.settings ) {
			setSettings( ( prev ) => ( { ...prev, ...data.settings } ) );
		}
		setOptions( loadedOptions );
	}, [] );

	const loadTickets = useCallback( async () => {
		setLoading( true );
		try {
			const data = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			} );
			populateFromData( data );
			onSavedSettingsChange?.( data.settings || {} );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to load tickets.', 'fair-events' )
			);
		} finally {
			setLoading( false );
		}
	}, [ eventDateId, populateFromData, onSavedSettingsChange ] );

	useEffect( () => {
		loadTickets();
	}, [ loadTickets ] );

	useEffect( () => {
		apiFetch( { path: '/fair-audience/v1/groups' } )
			.then( ( data ) => setGroups( data || [] ) )
			.catch( () => setGroups( [] ) );
	}, [] );

	useEffect( () => {
		if ( onSaveRef ) {
			onSaveRef.current = handleSave;
		}
	} );

	const buildExportPayload = () => {
		const exportPrices = [];
		ticketTypes.forEach( ( type, tIndex ) => {
			salePeriods.forEach( ( period, pIndex ) => {
				const cell = getPrice( type, period );
				if (
					isALaCarta( type ) &&
					effectiveMultiple &&
					! cell.enabled
				) {
					return;
				}
				if (
					cell.price === '' &&
					cell.capacity === '' &&
					! isALaCarta( type )
				) {
					return;
				}
				exportPrices.push( {
					ticket_type_index: tIndex,
					sale_period_index: pIndex,
					price: Number.parseFloat( cell.price ) || 0,
					capacity:
						cell.capacity !== ''
							? Number.parseInt( cell.capacity, 10 )
							: null,
				} );
			} );
		} );

		return {
			version: 1,
			type: 'fair-events-tickets',
			exported_at: new Date().toISOString(),
			capacity: capacity !== '' ? Number.parseInt( capacity, 10 ) : null,
			settings,
			ticket_types: ticketTypes.map( ( t ) => ( {
				name: t.name || '',
				capacity:
					t.capacity !== null && t.capacity !== undefined
						? t.capacity
						: null,
				minimum_activities: t.minimum_activities || 0,
				activities_enabled: t.activities_enabled !== false,
				maximum_activities: t.maximum_activities ?? null,
				disable_at: t.disable_at || null,
				recurrence_scope: t.recurrence_scope || 'single_instance',
				minimum_instances: t.minimum_instances || 0,
				group_ids: t.group_ids || [],
				kind: t.kind || 'standard',
			} ) ),
			...serializeALaCarta( ticketTypes, options, salePeriods ),
			sale_periods: getEffectiveSalePeriods().map( ( p ) => ( {
				name: p.name || '',
				sale_start: p.sale_start || '',
				sale_end: p.sale_end || '',
			} ) ),
			prices: exportPrices,
			options: options.map( ( o ) => ( {
				name: o.name || '',
				short_name: o.short_name || '',
				price: o.price !== undefined ? o.price : 0,
				capacity:
					o.capacity !== undefined &&
					o.capacity !== null &&
					o.capacity !== ''
						? o.capacity
						: null,
				derive_price_from_sale_period:
					!! settings.activity_period_pricing,
				period_prices: serializeOptionPeriodPrices( o ).map(
					( pp ) => ( {
						sale_period_index: pp.sale_period_index,
						price: pp.price,
					} )
				),
			} ) ),
		};
	};

	const handleExport = () => {
		try {
			const payload = buildExportPayload();
			const json = JSON.stringify( payload, null, 2 );
			const blob = new Blob( [ json ], { type: 'application/json' } );
			const url = URL.createObjectURL( blob );
			const a = document.createElement( 'a' );
			a.href = url;
			a.download = `tickets-event-${ eventDateId }-${ new Date()
				.toISOString()
				.slice( 0, 10 ) }.json`;
			document.body.appendChild( a );
			a.click();
			a.remove();
			URL.revokeObjectURL( url );
		} catch ( err ) {
			setError(
				err.message ||
					__(
						'Failed to export ticket configuration.',
						'fair-events'
					)
			);
		}
	};

	const handleImportFile = ( event ) => {
		const file = event.target.files && event.target.files[ 0 ];
		if ( file ) {
			setImportError( null );
			setImportOutcomeUnknown( false );
			setImportFile( file );
		}
	};

	// Clearing the input lets the same file be chosen again afterwards.
	const closeImportDialog = () => {
		setImportFile( null );
		setImportError( null );
		setImportOutcomeUnknown( false );
		if ( fileInputRef.current ) {
			fileInputRef.current.value = '';
		}
	};

	const confirmImport = async () => {
		if ( importing || ! importFile ) {
			return;
		}

		setImporting( true );
		setImportError( null );
		setError( null );
		setSuccess( null );

		let parsed;
		try {
			parsed = JSON.parse( await importFile.text() );
			if (
				! parsed ||
				typeof parsed !== 'object' ||
				parsed.type !== 'fair-events-tickets'
			) {
				throw new Error();
			}
		} catch ( err ) {
			setImportError(
				sprintf(
					/* translators: %s: name of the selected file */
					__(
						'Nothing was imported: %s is not a ticket settings export. Cancel and choose a file exported from an event.',
						'fair-events'
					),
					importFile.name
				)
			);
			setImporting( false );
			return;
		}

		try {
			const data = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/tickets/import`,
				method: 'POST',
				data: parsed,
			} );

			populateFromData( data );
			closeImportDialog();
			setSuccess(
				sprintf(
					/* translators: %s: name of the imported file */
					__( 'Ticket settings imported from %s.', 'fair-events' ),
					importFile.name
				)
			);
		} catch ( err ) {
			const status = err?.data?.status;
			if ( status >= 400 && status < 500 ) {
				// The server rejects an import before it changes anything.
				setImportError(
					sprintf(
						/* translators: %s: error message */
						__(
							'Nothing was imported: %s The saved ticket settings are unchanged.',
							'fair-events'
						),
						err.message ||
							__(
								'Failed to import ticket configuration.',
								'fair-events'
							)
					)
				);
			} else {
				// An import replaces data in several steps, so a request
				// that broke off may have replaced part of it.
				setImportOutcomeUnknown( true );
				setImportError(
					__(
						'The import did not finish, and the saved ticket settings may be partly replaced. Reload the page to see what is saved before importing again.',
						'fair-events'
					)
				);
			}
		} finally {
			setImporting( false );
		}
	};

	const addTicketType = ( scope = 'single_instance', kind = 'standard' ) => {
		if ( salePeriods.length === 0 ) {
			seedDefaultSalePeriods();
		}
		setTicketTypes( [
			...ticketTypes,
			{
				name: '',
				capacity: null,
				activities_enabled: scope !== 'multiple_instances',
				minimum_activities: settings.minimum_activities || 0,
				maximum_activities: null,
				disable_at: null,
				recurrence_scope: scope,
				minimum_instances: 0,
				group_ids: [],
				sort_order: ticketTypes.length,
				client_key: newTicketTypeClientKey(),
				kind,
				...( kind === KIND_A_LA_CARTA
					? {
							activities_enabled: true,
							offered_keys: [],
							activity_prices_map: {},
						}
					: {} ),
			},
		] );
	};

	const addALaCartaTicketType = () =>
		addTicketType( 'single_instance', KIND_A_LA_CARTA );

	// Offer or withdraw one activity for an A la carta ticket.
	const setActivityOffered = ( tIndex, optionKey, offered ) => {
		const type = ticketTypes[ tIndex ];
		const keys = ( type.offered_keys || [] ).filter(
			( k ) => k !== optionKey
		);
		updateTicketType(
			tIndex,
			'offered_keys',
			offered ? [ ...keys, optionKey ] : keys
		);
	};

	const setActivityPrice = ( tIndex, optionKey, periodKeyValue, value ) => {
		const type = ticketTypes[ tIndex ];
		updateTicketType( tIndex, 'activity_prices_map', {
			...( type.activity_prices_map || {} ),
			[ activityPriceKey( optionKey, periodKeyValue ) ]: value,
		} );
	};

	const openAddTicketModal = () => {
		if ( isSeries ) {
			setPendingScope( 'single_instance' );
			setShowScopeModal( true );
		} else {
			addTicketType();
		}
	};

	const removeTicketType = ( index ) => {
		const type = ticketTypes[ index ];
		setTicketTypes( ticketTypes.filter( ( _, i ) => i !== index ) );

		if ( type.id ) {
			const newPrices = { ...prices };
			salePeriods.forEach( ( p ) => {
				delete newPrices[ `${ type.id }-${ p.id }` ];
			} );
			setPrices( newPrices );
		}
	};

	const updateTicketType = ( index, field, value ) => {
		const updated = [ ...ticketTypes ];
		updated[ index ] = { ...updated[ index ], [ field ]: value };
		setTicketTypes( updated );
	};

	const getSiteToday = () =>
		window.fairEventsManageEventData?.siteToday || '';

	const dayAfterDate = ( dateStr ) => {
		return shiftCalendarDate( dateStr, 1 );
	};

	// The day after the event/series' last occurrence — the lazily-resolved
	// default sale end when the window is left unset. Falls back to the
	// single event's own end when there's no series data (e.g. still loading).
	const defaultSaleEnd = () => {
		const anchor = lastOccurrenceDate || eventEndDate;
		return anchor ? dayAfterDate( anchor ) : '';
	};

	const formatSaleDateLabel = ( dateStr ) => {
		if ( ! dateStr ) return __( '—', 'fair-events' );
		const dateOnly = dateStr.split( ' ' )[ 0 ].split( 'T' )[ 0 ];
		const d = new Date( dateOnly + 'T00:00:00' );
		return new Intl.DateTimeFormat( undefined, {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
		} ).format( d );
	};

	const daysBeforeEvent = ( dateStr ) => {
		const eventStart = startDate || null;
		if ( ! eventStart || ! dateStr ) return null;
		const eventDay = new Date( eventStart + 'T00:00:00' );
		const saleDay = new Date( dateStr + 'T00:00:00' );
		const diff = Math.round(
			( eventDay - saleDay ) / ( 1000 * 60 * 60 * 24 )
		);
		return diff > 0 ? diff : null;
	};

	const eventDay = startDate || '';

	// Seeds a single default sale period row so prices have somewhere to
	// attach, but leaves sale_start/sale_end unset: the effective window is
	// resolved lazily (open start, day-after-last-occurrence end) rather than
	// frozen into storage at creation time. See getEffectiveSalePeriods().
	const seedDefaultSalePeriods = () => {
		setSalePeriods( [
			{
				name: '',
				sale_start: '',
				sale_end: '',
				sort_order: 0,
			},
		] );
	};

	const periodPriceKey = ( period, pIndex ) =>
		period && period.id ? String( period.id ) : `new-${ pIndex }`;

	const normalizeOption = ( o ) => {
		const map = {};
		( o.period_prices || [] ).forEach( ( pp ) => {
			if (
				pp &&
				pp.sale_period_id !== undefined &&
				pp.sale_period_id !== null
			) {
				map[ String( pp.sale_period_id ) ] = String( pp.price );
			}
		} );
		// Add-on collaborator assignments were removed (#1793); drop the field
		// a legacy response or import may still carry.
		const { collaborator_ids: _legacyCollaborators, ...rest } = o;
		return {
			...rest,
			derive_price_from_sale_period: !! o.derive_price_from_sale_period,
			period_prices_map: map,
			client_key: newOptionClientKey(),
		};
	};

	const serializeOptionPeriodPrices = ( option ) => {
		if ( ! settings.activity_period_pricing ) {
			return [];
		}
		const out = [];
		salePeriods.forEach( ( p, pIdx ) => {
			const key = periodPriceKey( p, pIdx );
			const raw = option.period_prices_map?.[ key ];
			if ( raw === undefined || raw === '' ) return;
			const entry = {
				sale_period_index: pIdx,
				price: Number.parseFloat( raw ) || 0,
			};
			if ( p.id ) entry.sale_period_id = p.id;
			out.push( entry );
		} );
		return out;
	};

	const serializeOptionForSave = ( option, index ) => {
		const {
			period_prices_map: _unused,
			client_key: _unusedKey,
			collaborator_ids: _legacyCollaborators,
			...rest
		} = option;
		return {
			...rest,
			sort_order: index,
			derive_price_from_sale_period: !! settings.activity_period_pricing,
			period_prices: serializeOptionPeriodPrices( option ),
		};
	};

	// Per-period price inputs for an activity option. Shown in the Pricing
	// column for every option when the `activity_period_pricing` setting is
	// on (replacing the single flat-price input).
	const renderOptionPeriodPrices = ( option, index ) => {
		if ( salePeriods.length === 0 ) {
			return <em>{ __( 'Add sale periods first.', 'fair-events' ) }</em>;
		}
		return (
			<VStack spacing={ 2 }>
				{ salePeriods.map( ( period, pIdx ) => {
					const key = periodPriceKey( period, pIdx );
					const val = option.period_prices_map?.[ key ] ?? '';
					return (
						<TextControl
							key={ key }
							type="number"
							step="0.01"
							min="0"
							label={
								period.name ||
								sprintf(
									/* translators: %d: sale period number */
									__( 'Period %d', 'fair-events' ),
									pIdx + 1
								)
							}
							value={ val }
							onChange={ ( v ) => {
								const updated = [ ...options ];
								const prev =
									updated[ index ].period_prices_map || {};
								updated[ index ] = {
									...updated[ index ],
									period_prices_map: {
										...prev,
										[ key ]: v,
									},
								};
								setOptions( updated );
							} }
							__nextHasNoMarginBottom
						/>
					);
				} ) }
			</VStack>
		);
	};

	const addSalePeriod = () => {
		const lastPeriod = salePeriods[ salePeriods.length - 1 ];
		const isFirst = salePeriods.length === 0;
		const defaultStart = isFirst
			? getSiteToday()
			: lastPeriod?.sale_end || '';
		setSalePeriods( [
			...salePeriods,
			{
				name: '',
				sale_start: defaultStart,
				sale_end: '',
				sort_order: salePeriods.length,
			},
		] );
	};

	const removeSalePeriod = ( index ) => {
		const period = salePeriods[ index ];
		setSalePeriods( salePeriods.filter( ( _, i ) => i !== index ) );

		if ( period.id ) {
			const newPrices = { ...prices };
			ticketTypes.forEach( ( t ) => {
				delete newPrices[ `${ t.id }-${ period.id }` ];
			} );
			setPrices( newPrices );
		}
	};

	const updateSalePeriod = ( index, field, value ) => {
		const updated = [ ...salePeriods ];
		updated[ index ] = { ...updated[ index ], [ field ]: value };

		// Sale periods always chain: each period's start is implied by the
		// previous period's end, so gaps/overlaps are impossible by construction.
		if ( field === 'sale_end' ) {
			const next = index + 1;
			if ( next < updated.length ) {
				updated[ next ] = { ...updated[ next ], sale_start: value };
			}
		} else if ( field === 'sale_start' ) {
			const prev = index - 1;
			if ( prev >= 0 ) {
				updated[ prev ] = { ...updated[ prev ], sale_end: value };
			}
		}

		setSalePeriods( updated );
	};

	// "Multiple pricing periods" toggled on: split the single sale window at
	// the event's first day into two named, prefilled, editable periods,
	// migrating the existing single-period prices to the first one.
	// Toggled off with several periods defined: ask for confirmation before
	// merging back into one window (mergeToSinglePeriod does the merge).
	const handleToggleMultiplePeriods = ( value ) => {
		if ( value ) {
			if ( salePeriods.length <= 1 ) {
				const base = salePeriods[ 0 ];
				const eventFirstDay = startDate || getSiteToday();
				// Only the split boundary (eventFirstDay) needs a stored date.
				// The outer start/end stay unset unless the organiser already
				// typed one — an unset value must not be frozen here, or the
				// derived default gets snapshotted as if it were explicit.
				const windowStart = base?.sale_start || '';
				const windowEnd = base?.sale_end || '';
				if ( base ) {
					const newPrices = { ...prices };
					ticketTypes.forEach( ( type ) => {
						const oldKey = getPriceKey( type, base );
						if ( prices[ oldKey ] !== undefined ) {
							newPrices[ `${ ticketTypeKey( type ) }-new-0` ] =
								prices[ oldKey ];
						}
					} );
					setPrices( newPrices );
				}
				setSalePeriods( [
					{
						name: __( 'Advance ticket', 'fair-events' ),
						sale_start: windowStart,
						sale_end: eventFirstDay,
						sort_order: 0,
					},
					{
						name: __( 'Day of event', 'fair-events' ),
						sale_start: eventFirstDay,
						sale_end: windowEnd,
						sort_order: 1,
					},
				] );
			}
			setSettings( ( prev ) => ( {
				...prev,
				multiple_pricing_periods: true,
			} ) );
		} else if ( salePeriods.length > 1 ) {
			setMergePeriodsDialogOpen( true );
		} else {
			setSettings( ( prev ) => ( {
				...prev,
				multiple_pricing_periods: false,
			} ) );
		}
	};

	const mergeToSinglePeriod = () => {
		const first = salePeriods[ 0 ];
		const last = salePeriods[ salePeriods.length - 1 ];
		if ( first ) {
			const newPrices = {};
			ticketTypes.forEach( ( type ) => {
				const oldKey = getPriceKey( type, first );
				if ( prices[ oldKey ] !== undefined ) {
					newPrices[ `${ ticketTypeKey( type ) }-new-0` ] =
						prices[ oldKey ];
				}
			} );
			setPrices( newPrices );
			setSalePeriods( [
				{
					name: '',
					sale_start: first.sale_start,
					// Restores unset (automatic) rather than snapshotting
					// whatever the default currently resolves to.
					sale_end: last.sale_end || '',
					sort_order: 0,
				},
			] );
		}
		setSettings( ( prev ) => ( {
			...prev,
			multiple_pricing_periods: false,
		} ) );
		setMergePeriodsDialogOpen( false );
	};

	const getPriceKey = ( type, period ) => {
		const periodKey = period.id || `new-${ salePeriods.indexOf( period ) }`;
		return `${ ticketTypeKey( type ) }-${ periodKey }`;
	};

	const updatePrice = ( type, period, field, value ) => {
		const key = getPriceKey( type, period );
		setPrices( ( prev ) => ( {
			...prev,
			[ key ]: {
				...( prev[ key ] || {
					price: '',
					capacity: '',
					enabled: true,
				} ),
				[ field ]: value,
			},
		} ) );
	};

	const appendTime = ( dateStr ) =>
		dateStr && ! dateStr.includes( ' ' ) && ! dateStr.includes( 'T' )
			? dateStr + ' 00:00:00'
			: dateStr;

	// An unset sale_start/sale_end is sent through as empty so the backend
	// stores NULL — the effective window is then resolved lazily server-side
	// (open start, day-after-last-occurrence end) rather than frozen here.
	const getEffectiveSalePeriods = () => {
		const periods = salePeriods.map( ( p, i ) => {
			const updated = { ...p };
			if ( i > 0 ) {
				updated.sale_start = salePeriods[ i - 1 ].sale_end || '';
			}
			updated.sale_start = appendTime( updated.sale_start );
			updated.sale_end = appendTime( updated.sale_end );
			return updated;
		} );
		return periods;
	};

	const getPrice = ( type, period ) => {
		const key = getPriceKey( type, period );
		return prices[ key ] || { price: '', capacity: '', enabled: true };
	};

	// Full save payload — shared by handleSave and
	// the dirty-state snapshot comparison.
	const buildSavePayload = () => {
		const pricesArray = [];
		ticketTypes.forEach( ( type, tIndex ) => {
			salePeriods.forEach( ( period, pIndex ) => {
				const val = getPrice( type, period );
				// The `enabled` flag is only user-controllable via the
				// "Available" checkbox, which renders only in multiple-periods
				// mode. In single-period mode there is no way to flip it, so a
				// typed price/capacity must always save — otherwise price-less
				// cells (seeded enabled: false) silently drop their input.
				if ( effectiveMultiple && ! val.enabled ) return;
				// An available A la carta period with a blank base is free.
				if (
					val.price === '' &&
					val.capacity === '' &&
					! isALaCarta( type )
				) {
					return;
				}
				pricesArray.push( {
					ticket_type_index: tIndex,
					sale_period_index: pIndex,
					price: Number.parseFloat( val.price ) || 0,
					capacity:
						val.capacity !== ''
							? Number.parseInt( val.capacity, 10 )
							: null,
				} );
			} );
		} );

		return {
			capacity: capacity !== '' ? Number.parseInt( capacity, 10 ) : null,
			ticket_types: ticketTypes.map(
				( { client_key: _unusedKey, ...t }, i ) => ( {
					...withoutALaCartaDraft( t ),
					sort_order: i,
				} )
			),
			...serializeALaCarta( ticketTypes, options, salePeriods ),
			sale_periods: getEffectiveSalePeriods().map( ( p, i ) => ( {
				...p,
				sort_order: i,
			} ) ),
			prices: pricesArray,
			settings,
			options: options.map( ( o, i ) => serializeOptionForSave( o, i ) ),
		};
	};

	// Re-baseline the snapshot whenever populateFromData() runs (initial load
	// or a fresh save). Gated on loadGen — a state value set in the same
	// batch as the loaded ticketTypes/salePeriods/etc. — rather than a ref,
	// so this effect's closure only reads those fields once React has
	// actually committed the loaded values (a ref flip is visible to effects
	// in the same commit, before the batched setState calls have flushed).
	useEffect( () => {
		setSnapshot( JSON.stringify( buildSavePayload() ) );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ loadGen ] );

	const dirty =
		snapshot !== null && snapshot !== JSON.stringify( buildSavePayload() );

	// One { message, field } per ticket type (null when valid). `field` names
	// the settings control to focus from "Review settings".
	const activityRuleErrors = ticketTypes.map( ( type ) => {
		if (
			! type.activities_enabled ||
			type.recurrence_scope === 'multiple_instances'
		) {
			return null;
		}
		const minimum = Number( type.minimum_activities ?? 0 );
		const hasMaximum =
			type.maximum_activities !== null &&
			type.maximum_activities !== undefined &&
			type.maximum_activities !== '';
		const maximum = hasMaximum ? Number( type.maximum_activities ) : null;
		const minimumValid = Number.isInteger( minimum ) && minimum >= 0;
		if (
			! minimumValid ||
			( hasMaximum && ( ! Number.isInteger( maximum ) || maximum < 0 ) )
		) {
			return {
				message: __(
					'Minimum and maximum selections must be whole numbers of zero or more.',
					'fair-events'
				),
				field: minimumValid
					? 'maximum_activities'
					: 'minimum_activities',
			};
		}
		if ( hasMaximum && maximum < minimum ) {
			return {
				message: __(
					'Maximum selections cannot be lower than minimum selections.',
					'fair-events'
				),
				field: 'maximum_activities',
			};
		}
		const available = isALaCarta( type )
			? offeredCount( type, options )
			: options.length;
		if ( minimum > available ) {
			return {
				message: isALaCarta( type )
					? __(
							'Minimum selections cannot exceed the number of activities this ticket offers.',
							'fair-events'
						)
					: __(
							'Minimum selections cannot exceed the number of configured extensions.',
							'fair-events'
						),
				field: 'minimum_activities',
			};
		}
		return null;
	} );
	const hasActivityRuleErrors = activityRuleErrors.some( Boolean );

	const setTicketSettingsOpen = ( type, isOpen ) =>
		setOpenTicketSettings( ( current ) => ( {
			...current,
			[ ticketTypeKey( type ) ]: isOpen,
		} ) );

	const reviewTicketSettings = ( type, field ) => {
		setTicketSettingsOpen( type, true );
		setSettingsFocusTarget( ticketSettingsFieldId( type, field ) );
	};

	// Runs after the panel committed open, so the target input exists.
	useEffect( () => {
		if ( ! settingsFocusTarget ) {
			return;
		}
		document.getElementById( settingsFocusTarget )?.focus();
		setSettingsFocusTarget( null );
	}, [ settingsFocusTarget ] );

	useEffect( () => {
		if ( onDirtyChange ) {
			onDirtyChange( dirty );
		}
	}, [ dirty, onDirtyChange ] );

	const handleSave = async () => {
		if ( savingRef.current ) {
			return;
		}
		if ( hasActivityRuleErrors ) {
			setError(
				__(
					'Fix the extension selection rules before saving.',
					'fair-events'
				)
			);
			return;
		}
		// The editor is read-only while saving (see the fieldset below), so
		// the response always matches the draft it replaces.
		savingRef.current = true;
		setSaving( true );
		setError( null );
		setSuccess( null );

		try {
			const data = await apiFetch( {
				path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
				method: 'PUT',
				data: buildSavePayload(),
			} );

			populateFromData( data );
			onSavedSettingsChange?.( data.settings || {} );
			setSuccess( __( 'Tickets saved successfully.', 'fair-events' ) );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to save tickets.', 'fair-events' )
			);
		} finally {
			savingRef.current = false;
			setSaving( false );
		}
	};

	const siteCurrency = window.fairPaymentsConnector?.currency || 'EUR';

	// The Schedule tab is provided by a companion plugin; without it there
	// is nothing for this setting to show.
	const scheduleAvailable =
		!! window.fairEventsManageEventData?.enabledFeatures?.schedule;

	// Display-only effective boundaries: an unset first start resolves to
	// the earlier of the event's creation day and site-local today (while
	// still before its end) and an unset last end resolves to the day after
	// the event/series' final active occurrence —
	// mirroring TicketAvailability::resolve_periods() on the backend so the
	// editor never shows a different "automatic" window than what's actually
	// on sale. Recomputed on every render rather than memoized — the period
	// list is small and several of its own inputs (siteToday, the resolved
	// default end) already change on most renders anyway.
	const resolvedSalePeriods = resolveEffectiveSalePeriods(
		salePeriods,
		getSiteToday(),
		defaultSaleEnd() || null,
		createdDate
	);
	const firstResolvedPeriod = resolvedSalePeriods[ 0 ];
	const lastResolvedPeriod =
		resolvedSalePeriods[ resolvedSalePeriods.length - 1 ];
	// The last period's end can only stay unresolved when the event/series
	// itself has no usable schedule to anchor a default — surface that as an
	// actionable warning rather than a silent "—".
	const missingScheduleWarning =
		!! lastResolvedPeriod &&
		! lastResolvedPeriod.sale_end &&
		! lastResolvedPeriod.effectiveEnd;

	// The calendar only renders in multiple-periods mode with every boundary
	// resolved; the advisory "no tickets on sale" warning follows it. Derived
	// from the same draft state the save serializes, so it tracks unsaved
	// edits to tickets, prices, and periods.
	const showSalePeriodsCalendar =
		effectiveMultiple && hasUsableSalePeriodRange( resolvedSalePeriods );
	const unavailableSaleDates = showSalePeriodsCalendar
		? findUnavailableSaleDates( {
				ticketTypes,
				periods: resolvedSalePeriods,
				getPriceCell: ( type, periodIndex ) =>
					getPrice( type, salePeriods[ periodIndex ] ),
				respectAvailableFlag: effectiveMultiple,
			} )
		: [];

	// Name, optional capacity/scope, one per sale period, and actions. The
	// settings row and footer span all of them.
	const priceTableColumnCount =
		1 +
		( settings.show_ticket_type_capacity ? 1 : 0 ) +
		( isSeries ? 1 : 0 ) +
		salePeriods.length +
		1;

	const salePeriodsSummary = summarizeSalePeriods( resolvedSalePeriods );

	// A saved group the group list does not include (Fair Audience inactive,
	// or the group was deleted) keeps its ID under a fallback name.
	const groupLabel = ( id ) =>
		groupNameById[ id ] ||
		sprintf(
			/* translators: %d: ID of a participant group */
			__( 'Group #%d', 'fair-events' ),
			id
		);

	// Collapsed settings name the groups a ticket is limited to beneath its
	// name; a ticket for everyone needs no line.
	const renderGroupSummary = ( type ) => {
		const ids = type.group_ids || [];
		if ( ids.length === 0 ) {
			return null;
		}
		return (
			<span className="fair-events-tickets__group-summary">
				{ sprintf(
					/* translators: %s: list of participant group names */
					_n( 'Group: %s', 'Groups: %s', ids.length, 'fair-events' ),
					new Intl.ListFormat( undefined, {
						style: 'short',
						type: 'unit',
					} ).format( ids.map( groupLabel ) )
				) }
			</span>
		);
	};

	// Without the group list there is nothing to pick from; the saved
	// group_ids stay in the draft and the save untouched.
	const renderGroupPicker = ( type, tIndex ) => {
		if ( ! hasGroups ) {
			return null;
		}
		const ids = type.group_ids || [];
		// Map tokens back to IDs, including saved groups shown under their
		// fallback name, so editing never drops them.
		const idByLabel = {
			...Object.fromEntries(
				ids.map( ( id ) => [ groupLabel( id ), id ] )
			),
			...groupIdByName,
		};
		return (
			<div className="fair-events-tickets__settings-groups">
				<FormTokenField
					label={ __( 'Limit to groups', 'fair-events' ) }
					value={ ids.map( groupLabel ) }
					suggestions={ groupSuggestions }
					onChange={ ( tokens ) =>
						updateTicketType(
							tIndex,
							'group_ids',
							tokens
								.map(
									( token ) =>
										idByLabel[
											typeof token === 'string'
												? token
												: token.value
										]
								)
								.filter( Boolean )
						)
					}
					__experimentalExpandOnFocus
					__experimentalAutoSelectFirstMatch
					placeholder={ __( 'All participants', 'fair-events' ) }
					__nextHasNoMarginBottom
				/>
				<p className="fair-events-tickets__help">
					{ __(
						'Only members of these groups can buy this ticket. Leave empty to offer it to all participants.',
						'fair-events'
					) }
				</p>
			</div>
		);
	};

	// One sale period's price for one ticket: the availability checkbox and
	// the amount stay together, and both name the ticket and period.
	// The activities an A la carta ticket offers, with one price per sale
	// period. Blank means unavailable in that period; zero means free.
	const renderALaCartaActivities = ( type, tIndex ) => {
		const typeKey = ticketTypeKey( type );
		if ( options.length === 0 ) {
			return (
				<p className="fair-events-tickets__alacarta-empty">
					{ __(
						'Add activities in the Add-ons section below, then choose the ones this ticket offers.',
						'fair-events'
					) }
				</p>
			);
		}
		return (
			<fieldset className="fair-events-tickets__alacarta">
				<legend>{ __( 'Activities offered', 'fair-events' ) }</legend>
				<p className="description">
					{ __(
						'Leave an activity price blank to make it unavailable in that period. Enter 0 to make it free.',
						'fair-events'
					) }
				</p>
				<div className="fair-events-tickets__alacarta-list">
					{ options.map( ( option ) => {
						const offered = ( type.offered_keys || [] ).includes(
							option.client_key
						);
						const optionName =
							option.name || __( '(unnamed)', 'fair-events' );
						return (
							<div
								key={ option.client_key }
								className="fair-events-tickets__alacarta-row"
							>
								<CheckboxControl
									label={ optionName }
									checked={ offered }
									onChange={ ( v ) =>
										setActivityOffered(
											tIndex,
											option.client_key,
											v
										)
									}
									__nextHasNoMarginBottom
								/>
								{ offered && (
									<div className="fair-events-tickets__alacarta-prices">
										{ salePeriods.map( ( period, pIdx ) => {
											const pKey = periodKey(
												period,
												pIdx
											);
											const periodName =
												period.name ||
												sprintf(
													/* translators: %d: sale period number */
													__(
														'Period %d',
														'fair-events'
													),
													pIdx + 1
												);
											return (
												<TextControl
													key={ `${ typeKey }-${ pKey }` }
													label={ sprintf(
														/* translators: 1: activity name, 2: sale period name */
														__(
															'Price of %1$s in %2$s',
															'fair-events'
														),
														optionName,
														periodName
													) }
													placeholder={ __(
														'Unavailable',
														'fair-events'
													) }
													type="number"
													step="0.01"
													min="0"
													value={
														type
															.activity_prices_map?.[
															activityPriceKey(
																option.client_key,
																pKey
															)
														] ?? ''
													}
													onChange={ ( v ) =>
														setActivityPrice(
															tIndex,
															option.client_key,
															pKey,
															v
														)
													}
													__nextHasNoMarginBottom
												/>
											);
										} ) }
									</div>
								) }
							</div>
						);
					} ) }
				</div>
			</fieldset>
		);
	};

	const renderPriceCell = ( type, period, pIndex ) => {
		const cell = getPrice( type, period );
		const available = ! effectiveMultiple || cell.enabled !== false;
		const ticketName = type.name || __( '(unnamed)', 'fair-events' );
		const periodName =
			period.name ||
			sprintf(
				/* translators: %d: sale period number */
				__( 'Period %d', 'fair-events' ),
				pIndex + 1
			);
		return (
			<td
				key={ period.id || `new-${ pIndex }` }
				className="fair-events-tickets__price-cell"
				// Core list-table CSS labels stacked cells with this on
				// narrow screens.
				data-colname={ periodName }
			>
				<div className="fair-events-tickets__price-control">
					{ effectiveMultiple && (
						<CheckboxControl
							__nextHasNoMarginBottom
							aria-label={ sprintf(
								/* translators: 1: ticket type name, 2: sale period name */
								__( '%1$s available in %2$s', 'fair-events' ),
								ticketName,
								periodName
							) }
							checked={ available }
							onChange={ ( v ) =>
								updatePrice( type, period, 'enabled', v )
							}
						/>
					) }
					{ available ? (
						<TextControl
							className="fair-events-tickets__price-input"
							label={
								effectiveMultiple
									? sprintf(
											/* translators: 1: ticket type name, 2: sale period name */
											__(
												'Price of %1$s in %2$s',
												'fair-events'
											),
											ticketName,
											periodName
										)
									: sprintf(
											/* translators: %s: ticket type name */
											__( 'Price of %s', 'fair-events' ),
											ticketName
										)
							}
							hideLabelFromVision
							type="number"
							step="0.01"
							min="0"
							value={ cell.price }
							onChange={ ( v ) =>
								updatePrice( type, period, 'price', v )
							}
							__nextHasNoMarginBottom
						/>
					) : (
						<span className="fair-events-tickets__unavailable">
							{ __( 'Unavailable', 'fair-events' ) }
						</span>
					) }
				</div>
			</td>
		);
	};

	// Decide the disclosure once the first load has committed (loadGen
	// becomes 1 in the same batch as the loaded periods): collapsed for a
	// valid configuration, open when it needs the organizer's attention.
	// Later loads (save, import) keep the organizer's choice.
	useEffect( () => {
		if ( loadGen === 0 || salePeriodsOpen !== null ) {
			return;
		}
		setSalePeriodsOpen( salePeriodsNeedAttention( resolvedSalePeriods ) );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ loadGen ] );

	if ( loading ) {
		return (
			<Card style={ { marginTop: '16px' } }>
				<CardBody>
					<Spinner />
				</CardBody>
			</Card>
		);
	}

	return (
		<VStack
			spacing={ 4 }
			className="fair-events-tickets"
			style={ { marginTop: '16px' } }
		>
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
			{ showPaymentsWarning &&
				( connectorActive ? (
					<Notice
						status="warning"
						isDismissible={ false }
						actions={ [
							{
								label: __( 'Set up Mollie', 'fair-events' ),
								url: window.fairPaymentsConnector.settingsUrl,
							},
						] }
					>
						{ __(
							"Paid tickets won't be sold until Mollie payments are configured.",
							'fair-events'
						) }
					</Notice>
				) : (
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'Paid tickets need the Fair Payments Connector plugin. Install and activate it to sell tickets.',
							'fair-events'
						) }
					</Notice>
				) ) }
			<input
				ref={ fileInputRef }
				type="file"
				accept="application/json,.json"
				style={ { display: 'none' } }
				onChange={ handleImportFile }
			/>
			{ /* Read-only while saving, so the response cannot replace edits
			     made after the save started. */ }
			<VStack
				as="fieldset"
				spacing={ 4 }
				className="fair-events-tickets__form"
				disabled={ saving }
			>
				<Card>
					<Panel>
						<PanelBody
							title={
								<span className="fair-events-tickets__periods-title">
									<span>
										{ __( 'Sale Periods', 'fair-events' ) }
									</span>
									{ salePeriodsSummary && (
										<span className="fair-events-tickets__periods-summary">
											{ salePeriodsSummary }
										</span>
									) }
								</span>
							}
							opened={ !! salePeriodsOpen }
							onToggle={ () =>
								setSalePeriodsOpen( ( isOpen ) => ! isOpen )
							}
						>
							<VStack spacing={ 4 }>
								{ salePeriods.length > 0 && (
									<HStack spacing={ 4 } justify="flex-start">
										<div>
											<strong>
												{ __(
													'Sale start at:',
													'fair-events'
												) }
											</strong>{ ' ' }
											{ ( () => {
												const start =
													firstResolvedPeriod.effectiveStart;
												if ( ! start ) {
													return __(
														'—',
														'fair-events'
													);
												}
												const days =
													daysBeforeEvent( start );
												const label =
													formatSaleDateLabel(
														start
													);
												if (
													firstResolvedPeriod.isAutomaticStart
												) {
													return days !== null
														? sprintf(
																/* translators: 1: formatted date, 2: number of days */
																_n(
																	'From %1$s (%2$d day before event, default)',
																	'From %1$s (%2$d days before event, default)',
																	days,
																	'fair-events'
																),
																label,
																days
															)
														: sprintf(
																/* translators: %s: formatted date */
																__(
																	'From %s (default)',
																	'fair-events'
																),
																label
															);
												}
												return days !== null
													? sprintf(
															/* translators: 1: formatted date, 2: number of days */
															_n(
																'From %1$s (%2$d day before event)',
																'From %1$s (%2$d days before event)',
																days,
																'fair-events'
															),
															label,
															days
														)
													: sprintf(
															/* translators: %s: formatted date */
															__(
																'From %s',
																'fair-events'
															),
															label
														);
											} )() }
										</div>
										<div>
											<strong>
												{ __(
													'Sale end at:',
													'fair-events'
												) }
											</strong>{ ' ' }
											{ ( () => {
												const end =
													lastResolvedPeriod.effectiveEnd;
												if ( ! end )
													return __(
														'—',
														'fair-events'
													);
												const label =
													formatSaleDateLabel(
														exclusiveEndToInclusiveDate(
															end
														)
													);
												return lastResolvedPeriod.isAutomaticEnd
													? sprintf(
															/* translators: %s: formatted date */
															__(
																'until %s (default)',
																'fair-events'
															),
															label
														)
													: sprintf(
															/* translators: %s: formatted date */
															__(
																'until %s',
																'fair-events'
															),
															label
														);
											} )() }
										</div>
									</HStack>
								) }
								{ missingScheduleWarning && (
									<Notice
										status="warning"
										isDismissible={ false }
									>
										{ __(
											'This event has no usable schedule to automatically end ticket sales — set an explicit sale end date.',
											'fair-events'
										) }
									</Notice>
								) }
								{ showSalePeriodsCalendar && (
									<SalePeriodsCalendar
										salePeriods={ resolvedSalePeriods.map(
											( period ) => ( {
												...period,
												sale_start:
													period.effectiveStart,
												sale_end: period.effectiveEnd,
											} )
										) }
										eventDay={ eventDay }
										unavailableDates={
											unavailableSaleDates
										}
										embedded
									/>
								) }
								{ effectiveMultiple ? (
									<VStack spacing={ 3 }>
										<div style={ { overflowX: 'auto' } }>
											<table className="wp-list-table widefat striped">
												<thead>
													<tr>
														<th />
														<th>
															{ __(
																'Name',
																'fair-events'
															) }
														</th>
														<th>
															{ __(
																'From',
																'fair-events'
															) }
														</th>
														<th>
															{ __(
																'Until',
																'fair-events'
															) }
														</th>
														<th />
													</tr>
												</thead>
												<tbody>
													{ salePeriods.map(
														( period, pIndex ) => {
															const isFirst =
																pIndex === 0;
															const isLast =
																pIndex ===
																salePeriods.length -
																	1;
															const fromValue =
																! isFirst
																	? salePeriods[
																			pIndex -
																				1
																		]
																			?.sale_end ||
																		''
																	: period.sale_start ||
																		'';
															const untilValue =
																exclusiveEndToInclusiveDate(
																	period.sale_end
																);
															const untilPlaceholder =
																isLast &&
																! period.sale_end
																	? exclusiveEndToInclusiveDate(
																			defaultSaleEnd()
																		)
																	: undefined;
															const fromPlaceholder =
																isFirst &&
																! period.sale_start
																	? resolvedSalePeriods[ 0 ]
																			.effectiveStart ||
																		undefined
																	: undefined;

															return (
																<tr
																	key={
																		period.id ||
																		`new-${ pIndex }`
																	}
																>
																	<td>
																		<span
																			style={ {
																				display:
																					'inline-block',
																				width: '12px',
																				height: '12px',
																				background:
																					salePeriodColor(
																						pIndex
																					),
																				borderRadius:
																					'2px',
																			} }
																		/>
																	</td>
																	<td>
																		<TextControl
																			placeholder={ __(
																				'Period name',
																				'fair-events'
																			) }
																			value={
																				period.name ||
																				''
																			}
																			onChange={ (
																				v
																			) =>
																				updateSalePeriod(
																					pIndex,
																					'name',
																					v
																				)
																			}
																			__nextHasNoMarginBottom
																		/>
																	</td>
																	<td>
																		<TextControl
																			type="date"
																			value={
																				fromValue ||
																				''
																			}
																			placeholder={
																				fromPlaceholder
																			}
																			onChange={ (
																				v
																			) =>
																				updateSalePeriod(
																					pIndex,
																					'sale_start',
																					v
																				)
																			}
																			__nextHasNoMarginBottom
																		/>
																	</td>
																	<td>
																		<TextControl
																			type="date"
																			value={
																				untilValue
																			}
																			placeholder={
																				untilPlaceholder
																			}
																			onChange={ (
																				v
																			) =>
																				updateSalePeriod(
																					pIndex,
																					'sale_end',
																					inclusiveEndToExclusiveDate(
																						v
																					)
																				)
																			}
																			__nextHasNoMarginBottom
																		/>
																		{ isLast &&
																			period.sale_end && (
																				<Button
																					variant="link"
																					size="small"
																					onClick={ () =>
																						updateSalePeriod(
																							pIndex,
																							'sale_end',
																							''
																						)
																					}
																				>
																					{ __(
																						'Reset to automatic',
																						'fair-events'
																					) }
																				</Button>
																			) }
																	</td>
																	<td>
																		<Button
																			variant="tertiary"
																			isDestructive
																			size="small"
																			onClick={ () =>
																				removeSalePeriod(
																					pIndex
																				)
																			}
																		>
																			{ __(
																				'Remove',
																				'fair-events'
																			) }
																		</Button>
																	</td>
																</tr>
															);
														}
													) }
												</tbody>
											</table>
										</div>
										<HStack justify="flex-start">
											<Button
												variant="secondary"
												size="small"
												onClick={ addSalePeriod }
											>
												{ __(
													'+ Add Period',
													'fair-events'
												) }
											</Button>
										</HStack>
									</VStack>
								) : (
									salePeriods.length > 0 && (
										<HStack
											alignment="flex-end"
											spacing={ 3 }
											justify="flex-start"
										>
											<TextControl
												label={ __(
													'From',
													'fair-events'
												) }
												type="date"
												value={
													salePeriods[ 0 ]
														.sale_start || ''
												}
												placeholder={
													salePeriods[ 0 ].sale_start
														? undefined
														: firstResolvedPeriod.effectiveStart ||
															undefined
												}
												help={
													! salePeriods[ 0 ]
														.sale_start &&
													firstResolvedPeriod.effectiveStart
														? __(
																'Starts automatically on the day this event was created.',
																'fair-events'
															)
														: undefined
												}
												onChange={ ( v ) =>
													updateSalePeriod(
														0,
														'sale_start',
														v
													)
												}
												__nextHasNoMarginBottom
											/>
											<TextControl
												label={ __(
													'Until',
													'fair-events'
												) }
												type="date"
												value={ exclusiveEndToInclusiveDate(
													salePeriods[ 0 ].sale_end
												) }
												placeholder={
													salePeriods[ 0 ].sale_end
														? undefined
														: exclusiveEndToInclusiveDate(
																defaultSaleEnd()
															)
												}
												help={
													! salePeriods[ 0 ]
														.sale_end &&
													defaultSaleEnd()
														? __(
																'Includes the complete day of the last occurrence.',
																'fair-events'
															)
														: undefined
												}
												onChange={ ( v ) =>
													updateSalePeriod(
														0,
														'sale_end',
														inclusiveEndToExclusiveDate(
															v
														)
													)
												}
												__nextHasNoMarginBottom
											/>
											{ salePeriods[ 0 ].sale_end && (
												<Button
													variant="link"
													size="small"
													onClick={ () =>
														updateSalePeriod(
															0,
															'sale_end',
															''
														)
													}
												>
													{ __(
														'Reset to automatic',
														'fair-events'
													) }
												</Button>
											) }
										</HStack>
									)
								) }
							</VStack>
						</PanelBody>
					</Panel>
				</Card>

				<Card>
					<CardHeader className="fair-events-tickets__prices-header">
						<strong>{ __( 'Prices', 'fair-events' ) }</strong>
						<div className="fair-events-tickets__prices-actions">
							<span
								role="status"
								className="fair-events-tickets__unsaved"
							>
								{ dirty &&
									__( 'Unsaved changes', 'fair-events' ) }
							</span>
							<Button
								variant="primary"
								onClick={ handleSave }
								isBusy={ saving }
								disabled={ saving || hasActivityRuleErrors }
								aria-describedby={
									hasActivityRuleErrors
										? 'fair-events-tickets-save-blocked'
										: undefined
								}
							>
								{ __( 'Save changes', 'fair-events' ) }
							</Button>
							<DropdownMenu
								icon={ moreVertical }
								label={ __( 'More actions', 'fair-events' ) }
							>
								{ ( { onClose } ) => (
									<MenuGroup>
										<MenuItem
											onClick={ () => {
												handleExport();
												onClose();
											} }
											disabled={ importing || saving }
										>
											{ __(
												'Export ticket settings',
												'fair-events'
											) }
										</MenuItem>
										<MenuItem
											onClick={ () => {
												fileInputRef.current?.click();
												onClose();
											} }
											disabled={ importing || saving }
										>
											{ __(
												'Import ticket settings',
												'fair-events'
											) }
										</MenuItem>
									</MenuGroup>
								) }
							</DropdownMenu>
						</div>
					</CardHeader>
					<CardBody>
						<VStack spacing={ 4 }>
							{ hasActivityRuleErrors && (
								<p
									id="fair-events-tickets-save-blocked"
									className="fair-events-tickets__error"
								>
									{ __(
										'Fix the extension selection rules before saving.',
										'fair-events'
									) }
								</p>
							) }
							<TextControl
								label={ __( 'Total capacity', 'fair-events' ) }
								type="number"
								min="0"
								value={ capacity }
								onChange={ setCapacity }
								help={ __(
									'Leave empty for unlimited capacity.',
									'fair-events'
								) }
							/>
							<VStack spacing={ 4 }>
								<div className="fair-events-tickets__prices-scroll">
									<table className="wp-list-table widefat fair-events-tickets__prices-table">
										<thead>
											<tr>
												<th>
													{ __(
														'Ticket Type',
														'fair-events'
													) }
												</th>
												{ settings.show_ticket_type_capacity && (
													<th>
														{ __(
															'Capacity',
															'fair-events'
														) }
													</th>
												) }
												{ isSeries && (
													<th>
														{ __(
															'Scope',
															'fair-events'
														) }
													</th>
												) }
												{ salePeriods.map(
													( period, pIndex ) => {
														const key =
															period.id ||
															`new-${ pIndex }`;
														if (
															! effectiveMultiple
														) {
															return (
																<th key={ key }>
																	{ __(
																		'Price',
																		'fair-events'
																	) }
																</th>
															);
														}
														// Later periods start where the
														// preceding one ends, so editing a
														// shared boundary updates both.
														const firstDay =
															pIndex === 0
																? resolvedSalePeriods[
																		pIndex
																	]
																		.effectiveStart
																: resolvedSalePeriods[
																		pIndex -
																			1
																	]
																		.effectiveEnd;
														const lastDay =
															exclusiveEndToInclusiveDate(
																resolvedSalePeriods[
																	pIndex
																].effectiveEnd
															);

														return (
															<th key={ key }>
																<span className="fair-events-tickets__period-name">
																	{ period.name ||
																		__(
																			'(unnamed)',
																			'fair-events'
																		) }
																</span>
																<span className="fair-events-tickets__period-dates">
																	{ formatSalePeriodRange(
																		firstDay,
																		lastDay
																	) }
																</span>
																<span className="fair-events-tickets__period-price-label">
																	{ __(
																		'Price',
																		'fair-events'
																	) }
																</span>
															</th>
														);
													}
												) }
												<th />
											</tr>
										</thead>
										{ ticketTypes.map( ( type, tIndex ) => {
											const typeKey =
												ticketTypeKey( type );
											const ruleError =
												activityRuleErrors[ tIndex ];
											const settingsOpen =
												!! openTicketSettings[
													typeKey
												];
											const extensionsLocked =
												type.recurrence_scope ===
												'multiple_instances';
											// Limits show only while extensions are
											// on; switching off keeps their values
											// in the draft and the save.
											const extensionsOn =
												type.activities_enabled !==
													false && ! extensionsLocked;
											const ruleErrorId = `fair-events-ticket-${ typeKey }-rule-error`;
											// One tbody per ticket keeps its main and
											// settings rows together when reordered.
											return (
												<tbody
													key={ typeKey }
													className="fair-events-tickets__ticket-group"
												>
													<tr>
														<td className="fair-events-tickets__name-cell">
															<TextControl
																placeholder={ __(
																	'Type name',
																	'fair-events'
																) }
																value={
																	type.name ||
																	''
																}
																onChange={ (
																	v
																) =>
																	updateTicketType(
																		tIndex,
																		'name',
																		v
																	)
																}
															/>
															{ type.disabled && (
																<span
																	style={ {
																		color: '#757575',
																		fontSize:
																			'0.85em',
																	} }
																>
																	{ __(
																		'Disabled — no longer on sale',
																		'fair-events'
																	) }
																</span>
															) }
															{ isALaCarta(
																type
															) && (
																<span className="fair-events-tickets__kind-badge">
																	{ __(
																		'A la carta',
																		'fair-events'
																	) }
																</span>
															) }
															{ ! settingsOpen &&
																renderGroupSummary(
																	type
																) }
														</td>
														{ settings.show_ticket_type_capacity && (
															<td>
																<TextControl
																	type="number"
																	min="0"
																	placeholder={ __(
																		'Unlimited',
																		'fair-events'
																	) }
																	value={
																		type.capacity !==
																			null &&
																		type.capacity !==
																			undefined
																			? String(
																					type.capacity
																				)
																			: ''
																	}
																	onChange={ (
																		v
																	) =>
																		updateTicketType(
																			tIndex,
																			'capacity',
																			v !==
																				''
																				? Number.parseInt(
																						v,
																						10
																					)
																				: null
																		)
																	}
																/>
															</td>
														) }
														{ isSeries && (
															<td>
																{ isALaCarta(
																	type
																) ? (
																	<span>
																		{ __(
																			'This instance',
																			'fair-events'
																		) }
																	</span>
																) : type.has_sales ? (
																	<span>
																		{ type.recurrence_scope ===
																		'whole_series'
																			? __(
																					'Whole series',
																					'fair-events'
																				)
																			: type.recurrence_scope ===
																				  'multiple_instances'
																				? __(
																						'Multiple instances',
																						'fair-events'
																					)
																				: __(
																						'This instance',
																						'fair-events'
																					) }
																	</span>
																) : (
																	<>
																		<SelectControl
																			value={
																				type.recurrence_scope ||
																				'single_instance'
																			}
																			options={ [
																				{
																					value: 'single_instance',
																					label: __(
																						'This instance',
																						'fair-events'
																					),
																				},
																				{
																					value: 'whole_series',
																					label: __(
																						'Whole series',
																						'fair-events'
																					),
																				},
																				{
																					value: 'multiple_instances',
																					label: __(
																						'Multiple instances',
																						'fair-events'
																					),
																				},
																			] }
																			onChange={ (
																				v
																			) =>
																				updateTicketType(
																					tIndex,
																					'recurrence_scope',
																					v
																				)
																			}
																			__nextHasNoMarginBottom
																		/>
																		{ type.recurrence_scope ===
																			'multiple_instances' && (
																			<TextControl
																				type="number"
																				min="0"
																				placeholder="0"
																				label={ __(
																					'Minimum instances',
																					'fair-events'
																				) }
																				value={ String(
																					type.minimum_instances ||
																						0
																				) }
																				onChange={ (
																					v
																				) =>
																					updateTicketType(
																						tIndex,
																						'minimum_instances',
																						v !==
																							''
																							? Math.max(
																									0,
																									Number.parseInt(
																										v,
																										10
																									) ||
																										0
																								)
																							: 0
																					)
																				}
																				__next40pxDefaultSize
																				__nextHasNoMarginBottom
																			/>
																		) }
																	</>
																) }
															</td>
														) }
														{ salePeriods.map(
															(
																period,
																pIndex
															) =>
																renderPriceCell(
																	type,
																	period,
																	pIndex
																)
														) }
														<td>
															<HStack
																justify="flex-end"
																wrap
															>
																{ tIndex >
																	0 && (
																	<Button
																		variant="tertiary"
																		size="small"
																		onClick={ () =>
																			setTicketTypes(
																				moveToTop(
																					ticketTypes,
																					tIndex
																				)
																			)
																		}
																	>
																		{ __(
																			'Move to top',
																			'fair-events'
																		) }
																	</Button>
																) }
																{ type.has_sales ? (
																	<ToggleControl
																		label={
																			type.disabled
																				? __(
																						'Disabled',
																						'fair-events'
																					)
																				: __(
																						'Enabled',
																						'fair-events'
																					)
																		}
																		checked={
																			! type.disabled
																		}
																		onChange={ (
																			v
																		) =>
																			updateTicketType(
																				tIndex,
																				'disabled',
																				! v
																			)
																		}
																	/>
																) : (
																	<Button
																		variant="tertiary"
																		isDestructive
																		size="small"
																		onClick={ () =>
																			removeTicketType(
																				tIndex
																			)
																		}
																	>
																		{ __(
																			'Remove',
																			'fair-events'
																		) }
																	</Button>
																) }
															</HStack>
														</td>
													</tr>
													<tr className="fair-events-tickets__settings-row">
														<td
															colSpan={
																priceTableColumnCount
															}
														>
															<PanelBody
																title={
																	// Every row's toggle reads the same; the
																	// hidden label names the ticket for
																	// screen-reader button lists.
																	<>
																		<span aria-hidden="true">
																			{ __(
																				'Ticket settings',
																				'fair-events'
																			) }
																		</span>
																		<VisuallyHidden>
																			{ sprintf(
																				/* translators: %s: ticket type name */
																				__(
																					'Ticket settings: %s',
																					'fair-events'
																				),
																				type.name ||
																					__(
																						'(unnamed)',
																						'fair-events'
																					)
																			) }
																		</VisuallyHidden>
																	</>
																}
																opened={
																	settingsOpen
																}
																onToggle={ () =>
																	setTicketSettingsOpen(
																		type,
																		! settingsOpen
																	)
																}
															>
																<div className="fair-events-tickets__settings">
																	<VStack
																		spacing={
																			2
																		}
																		className="fair-events-tickets__settings-extensions"
																	>
																		{ isALaCarta(
																			type
																		) &&
																			renderALaCartaActivities(
																				type,
																				tIndex
																			) }
																		{ ! isALaCarta(
																			type
																		) && (
																			<CheckboxControl
																				label={ __(
																					'Enable extensions',
																					'fair-events'
																				) }
																				checked={
																					type.activities_enabled !==
																						false &&
																					! extensionsLocked
																				}
																				disabled={
																					extensionsLocked
																				}
																				onChange={ (
																					value
																				) =>
																					updateTicketType(
																						tIndex,
																						'activities_enabled',
																						value
																					)
																				}
																				__nextHasNoMarginBottom
																			/>
																		) }
																		{ extensionsOn && (
																			<HStack
																				alignment="top"
																				spacing={
																					2
																				}
																				wrap
																			>
																				<TextControl
																					id={ ticketSettingsFieldId(
																						type,
																						'minimum_activities'
																					) }
																					label={ __(
																						'Minimum selections',
																						'fair-events'
																					) }
																					type="number"
																					min="0"
																					step="1"
																					value={ String(
																						type.minimum_activities ??
																							0
																					) }
																					onChange={ (
																						value
																					) =>
																						updateTicketType(
																							tIndex,
																							'minimum_activities',
																							value
																						)
																					}
																				/>
																				<TextControl
																					id={ ticketSettingsFieldId(
																						type,
																						'maximum_activities'
																					) }
																					label={ __(
																						'Maximum selections',
																						'fair-events'
																					) }
																					type="number"
																					min="0"
																					step="1"
																					placeholder={ __(
																						'Unlimited',
																						'fair-events'
																					) }
																					value={
																						type.maximum_activities ??
																						''
																					}
																					onChange={ (
																						value
																					) =>
																						updateTicketType(
																							tIndex,
																							'maximum_activities',
																							value ===
																								''
																								? null
																								: value
																						)
																					}
																				/>
																			</HStack>
																		) }
																		{ ruleError && (
																			<p className="fair-events-tickets__error">
																				{
																					ruleError.message
																				}
																			</p>
																		) }
																	</VStack>
																	{ settings.show_ticket_type_end_date && (
																		<TextControl
																			className="fair-events-tickets__settings-deadline"
																			label={ __(
																				'Stop selling on',
																				'fair-events'
																			) }
																			help={ __(
																				'Leave empty to sell this ticket until its sale periods end.',
																				'fair-events'
																			) }
																			type="datetime-local"
																			value={
																				type.disable_at
																					? type.disable_at.replace(
																							' ',
																							'T'
																						)
																					: ''
																			}
																			onChange={ (
																				v
																			) =>
																				updateTicketType(
																					tIndex,
																					'disable_at',
																					v
																						? v.replace(
																								'T',
																								' '
																							)
																						: null
																				)
																			}
																		/>
																	) }
																	{ renderGroupPicker(
																		type,
																		tIndex
																	) }
																</div>
															</PanelBody>
															{ ruleError &&
																! settingsOpen && (
																	<div className="fair-events-tickets__settings-alert">
																		<p
																			id={
																				ruleErrorId
																			}
																			className="fair-events-tickets__error"
																		>
																			{
																				ruleError.message
																			}
																		</p>
																		<Button
																			variant="link"
																			aria-describedby={
																				ruleErrorId
																			}
																			onClick={ () =>
																				reviewTicketSettings(
																					type,
																					ruleError.field
																				)
																			}
																		>
																			{ __(
																				'Review settings',
																				'fair-events'
																			) }
																		</Button>
																	</div>
																) }
														</td>
													</tr>
												</tbody>
											);
										} ) }
										<tfoot>
											<tr>
												<td
													colSpan={
														priceTableColumnCount
													}
												>
													<VStack
														spacing={ 2 }
														alignment="flex-start"
													>
														{ ticketTypes.length ===
															0 && (
															<p
																style={ {
																	margin: 0,
																} }
															>
																{ __(
																	'No ticket types yet. Add one to start selling tickets for this event.',
																	'fair-events'
																) }
															</p>
														) }
														<Button
															variant="secondary"
															size="small"
															onClick={
																openAddTicketModal
															}
														>
															{ __(
																'+ Add Ticket Type',
																'fair-events'
															) }
														</Button>
														<Button
															variant="secondary"
															size="small"
															onClick={
																addALaCartaTicketType
															}
														>
															{ __(
																'+ Add A la carta ticket',
																'fair-events'
															) }
														</Button>
														<p
															className="description"
															style={ {
																margin: 0,
															} }
														>
															{ __(
																'An A la carta ticket has a base price, and the buyer chooses activities that each have their own price. On a series it is sold for one date.',
																'fair-events'
															) }
														</p>
													</VStack>
												</td>
											</tr>
										</tfoot>
									</table>
								</div>
							</VStack>
						</VStack>
					</CardBody>
				</Card>
				<Card>
					<Panel>
						<PanelBody
							title={ __( 'Add-ons', 'fair-events' ) }
							initialOpen={ false }
						>
							<VStack spacing={ 3 }>
								<TextControl
									label={ __(
										'Minimum number of add-ons',
										'fair-events'
									) }
									help={ __(
										'Participants must select at least this many add-ons to sign up. Set to 0 to disable.',
										'fair-events'
									) }
									type="number"
									min="0"
									value={ String(
										settings.minimum_activities ?? 0
									) }
									onChange={ ( value ) =>
										setSettings( ( prev ) => ( {
											...prev,
											minimum_activities:
												value === ''
													? 0
													: Math.max(
															0,
															Number.parseInt(
																value,
																10
															) || 0
														),
										} ) )
									}
									__nextHasNoMarginBottom
								/>
								<p>
									{ __(
										'Add selectable add-ons (checkboxes) shown to participants at signup. Each add-on has its own price added on top of the base price.',
										'fair-events'
									) }
								</p>
								{ options.length > 0 && (
									<div style={ { overflowX: 'auto' } }>
										<table className="wp-list-table widefat striped">
											<thead>
												<tr>
													<th>
														{ __(
															'Name',
															'fair-events'
														) }
													</th>
													<th>
														{ sprintf(
															/* translators: %s: currency code */
															__(
																'Price (%s)',
																'fair-events'
															),
															siteCurrency
														) }
													</th>
													<th>
														{ __(
															'Capacity',
															'fair-events'
														) }
													</th>
													<th />
												</tr>
											</thead>
											<tbody>
												{ options.map(
													( option, index ) => {
														return (
															<tr
																key={
																	option.client_key
																}
															>
																<td>
																	<VStack
																		spacing={
																			2
																		}
																	>
																		<TextControl
																			label={ __(
																				'Name',
																				'fair-events'
																			) }
																			hideLabelFromVision
																			placeholder={ __(
																				'Add-on name',
																				'fair-events'
																			) }
																			value={
																				option.name ||
																				''
																			}
																			onChange={ (
																				v
																			) => {
																				const updated =
																					[
																						...options,
																					];
																				updated[
																					index
																				] =
																					{
																						...updated[
																							index
																						],
																						name: v,
																					};
																				setOptions(
																					updated
																				);
																			} }
																			__nextHasNoMarginBottom
																		/>
																		<TextControl
																			label={ __(
																				'Short name',
																				'fair-events'
																			) }
																			hideLabelFromVision
																			placeholder={ __(
																				'Short name',
																				'fair-events'
																			) }
																			value={
																				option.short_name ||
																				''
																			}
																			onChange={ (
																				v
																			) => {
																				const updated =
																					[
																						...options,
																					];
																				updated[
																					index
																				] =
																					{
																						...updated[
																							index
																						],
																						short_name:
																							v,
																					};
																				setOptions(
																					updated
																				);
																			} }
																			__nextHasNoMarginBottom
																		/>
																	</VStack>
																</td>
																<td>
																	{ settings.activity_period_pricing ? (
																		renderOptionPeriodPrices(
																			option,
																			index
																		)
																	) : (
																		<TextControl
																			type="number"
																			step="0.01"
																			min="0"
																			value={
																				option.price !==
																				undefined
																					? String(
																							option.price
																						)
																					: '0'
																			}
																			onChange={ (
																				v
																			) => {
																				const updated =
																					[
																						...options,
																					];
																				updated[
																					index
																				] =
																					{
																						...updated[
																							index
																						],
																						price:
																							v !==
																							''
																								? Number.parseFloat(
																										v
																									)
																								: 0,
																					};
																				setOptions(
																					updated
																				);
																			} }
																			__nextHasNoMarginBottom
																		/>
																	) }
																</td>
																<td>
																	<TextControl
																		type="number"
																		min="0"
																		placeholder={ __(
																			'Unlimited',
																			'fair-events'
																		) }
																		value={
																			option.capacity !==
																				null &&
																			option.capacity !==
																				undefined &&
																			option.capacity !==
																				''
																				? String(
																						option.capacity
																					)
																				: ''
																		}
																		onChange={ (
																			v
																		) => {
																			const updated =
																				[
																					...options,
																				];
																			updated[
																				index
																			] =
																				{
																					...updated[
																						index
																					],
																					capacity:
																						v ===
																						''
																							? null
																							: Number.parseInt(
																									v,
																									10
																								),
																				};
																			setOptions(
																				updated
																			);
																		} }
																		__nextHasNoMarginBottom
																	/>
																</td>
																<td>
																	<HStack
																		justify="flex-end"
																		wrap
																	>
																		{ index >
																			0 && (
																			<Button
																				variant="tertiary"
																				size="small"
																				onClick={ () =>
																					setOptions(
																						moveToTop(
																							options,
																							index
																						)
																					)
																				}
																			>
																				{ __(
																					'Move to top',
																					'fair-events'
																				) }
																			</Button>
																		) }
																		<Button
																			variant="tertiary"
																			size="small"
																			onClick={ () =>
																				setOptions(
																					duplicateOption(
																						options,
																						index
																					)
																				)
																			}
																		>
																			{ __(
																				'Duplicate',
																				'fair-events'
																			) }
																		</Button>
																		<Button
																			variant="tertiary"
																			isDestructive
																			size="small"
																			onClick={ () => {
																				setOptions(
																					options.filter(
																						(
																							_,
																							i
																						) =>
																							i !==
																							index
																					)
																				);
																			} }
																		>
																			{ __(
																				'Remove',
																				'fair-events'
																			) }
																		</Button>
																	</HStack>
																</td>
															</tr>
														);
													}
												) }
											</tbody>
										</table>
									</div>
								) }
								<HStack justify="flex-start" wrap>
									<Button
										variant="secondary"
										size="small"
										onClick={ () => {
											setOptions( [
												...options,
												{
													name: '',
													short_name: '',
													price: 0,
													capacity: null,
													derive_price_from_sale_period: false,
													period_prices_map: {},
													sort_order: options.length,
													client_key:
														newOptionClientKey(),
												},
											] );
										} }
									>
										{ __( '+ Add Option', 'fair-events' ) }
									</Button>
									{ options.length > 1 && (
										<Button
											variant="tertiary"
											size="small"
											onClick={ () =>
												setShowReorderModal( true )
											}
										>
											{ __(
												'Reorder add-ons',
												'fair-events'
											) }
										</Button>
									) }
								</HStack>
							</VStack>
						</PanelBody>
					</Panel>
				</Card>
				<Card>
					<Panel>
						<PanelBody
							title={ __( 'More options', 'fair-events' ) }
							initialOpen={ false }
						>
							<VStack spacing={ 4 }>
								<CheckboxControl
									label={ __(
										'Per-ticket-type capacity',
										'fair-events'
									) }
									help={ __(
										'Show a Capacity input on each ticket type to cap how many can be sold of that type.',
										'fair-events'
									) }
									checked={
										settings.show_ticket_type_capacity
									}
									onChange={ ( value ) =>
										setSettings( ( prev ) => ( {
											...prev,
											show_ticket_type_capacity: value,
										} ) )
									}
								/>
								<CheckboxControl
									label={ __(
										'Multiple pricing periods',
										'fair-events'
									) }
									help={ __(
										'Enable time-based pricing with multiple sale periods (e.g. early bird, regular, late). When off, a single flat price applies for the whole sale window.',
										'fair-events'
									) }
									checked={ effectiveMultiple }
									onChange={ handleToggleMultiplePeriods }
								/>
								<CheckboxControl
									label={ __(
										'Per-ticket-type end date',
										'fair-events'
									) }
									help={ __(
										'Show a date/time input on each ticket type to stop selling it after a fixed date, regardless of remaining capacity.',
										'fair-events'
									) }
									checked={
										settings.show_ticket_type_end_date
									}
									onChange={ ( value ) =>
										setSettings( ( prev ) => ( {
											...prev,
											show_ticket_type_end_date: value,
										} ) )
									}
								/>
								<CheckboxControl
									label={ __(
										'Price add-ons per sale period',
										'fair-events'
									) }
									help={ __(
										'Price every add-on per sale period instead of a single flat price. The Pricing column in the add-ons table becomes one input per sale period. Requires sale periods to be defined.',
										'fair-events'
									) }
									checked={ settings.activity_period_pricing }
									onChange={ ( value ) =>
										setSettings( ( prev ) => ( {
											...prev,
											activity_period_pricing: value,
										} ) )
									}
								/>
								{ scheduleAvailable && (
									<CheckboxControl
										label={ __(
											'Workshop schedule',
											'fair-events'
										) }
										help={ __(
											'Add a Schedule tab to plan when and where each add-on takes place, next to breaks and other program items. Turning it off hides the tab and keeps what you entered.',
											'fair-events'
										) }
										checked={ !! settings.schedule_enabled }
										onChange={ ( value ) =>
											setSettings( ( prev ) => ( {
												...prev,
												schedule_enabled: value,
											} ) )
										}
									/>
								) }
							</VStack>
						</PanelBody>
					</Panel>
				</Card>
			</VStack>
			{ importFile && (
				<ConfirmActionModal
					title={ __( 'Import ticket settings?', 'fair-events' ) }
					confirmLabel={ __( 'Import and replace', 'fair-events' ) }
					busyLabel={ __( 'Importing…', 'fair-events' ) }
					isDestructive
					isBusy={ importing }
					confirmDisabled={ importOutcomeUnknown }
					error={ importError }
					onConfirm={ confirmImport }
					onCancel={ closeImportDialog }
				>
					<p style={ { margin: 0 } }>
						{ eventName && eventDateLabel
							? sprintf(
									/* translators: 1: file name, 2: event title, 3: event date */
									__(
										'Import %1$s into %2$s on %3$s?',
										'fair-events'
									),
									importFile.name,
									eventName,
									eventDateLabel
								)
							: sprintf(
									/* translators: %s: file name */
									__(
										'Import %s into this event?',
										'fair-events'
									),
									importFile.name
								) }
					</p>
					<p style={ { margin: 0 } }>
						{ __(
							"The import is saved immediately. It replaces all of this event's ticket types, sale periods, prices, and add-ons, and applies the total capacity and ticket options set in the file.",
							'fair-events'
						) }
					</p>
					{ dirty && (
						<p style={ { margin: 0 } }>
							{ __(
								'Your unsaved ticket changes on this screen are replaced too.',
								'fair-events'
							) }
						</p>
					) }
					<p style={ { margin: 0 } }>
						{ __(
							'This cannot be undone. Export the current ticket settings first if you may need them again.',
							'fair-events'
						) }
					</p>
				</ConfirmActionModal>
			) }
			{ mergePeriodsDialogOpen && (
				<ConfirmActionModal
					title={ __( 'Merge sale periods?', 'fair-events' ) }
					confirmLabel={ __( 'Merge periods', 'fair-events' ) }
					isDestructive
					onConfirm={ mergeToSinglePeriod }
					onCancel={ () => setMergePeriodsDialogOpen( false ) }
				>
					<p style={ { margin: 0 } }>
						{ eventName
							? sprintf(
									/* translators: 1: number of sale periods, 2: event title */
									_n(
										'Merge the %1$d sale period of %2$s into one sale window?',
										'Merge the %1$d sale periods of %2$s into one sale window?',
										salePeriods.length,
										'fair-events'
									),
									salePeriods.length,
									eventName
								)
							: sprintf(
									/* translators: %d: number of sale periods */
									_n(
										'Merge the %d sale period of this event into one sale window?',
										'Merge the %d sale periods of this event into one sale window?',
										salePeriods.length,
										'fair-events'
									),
									salePeriods.length
								) }
					</p>
					<p style={ { margin: 0 } }>
						{ sprintf(
							/* translators: 1: name of the first sale period, 2: number of other sale periods */
							_n(
								'Ticket prices from the first period, %1$s, are kept. Ticket prices from the %2$d other period are discarded.',
								'Ticket prices from the first period, %1$s, are kept. Ticket prices from the %2$d other periods are discarded.',
								Math.max( salePeriods.length - 1, 0 ),
								'fair-events'
							),
							salePeriods[ 0 ]?.name ||
								sprintf(
									/* translators: %d: sale period number */
									__( 'Period %d', 'fair-events' ),
									1
								),
							Math.max( salePeriods.length - 1, 0 )
						) }
					</p>
					<p style={ { margin: 0 } }>
						{ __(
							'The merged window starts when the first period starts and ends when the last period ends.',
							'fair-events'
						) }
					</p>
					{ settings.activity_period_pricing &&
						options.length > 0 && (
							<p style={ { margin: 0 } }>
								{ __(
									'Add-on prices set per sale period are not merged. Check the price of each add-on before saving.',
									'fair-events'
								) }
							</p>
						) }
					<p style={ { margin: 0 } }>
						{ __(
							'Nothing is saved until you select Save changes.',
							'fair-events'
						) }
					</p>
				</ConfirmActionModal>
			) }
			{ showReorderModal && (
				<ReorderAddonsModal
					options={ options }
					onReorder={ setOptions }
					onClose={ () => setShowReorderModal( false ) }
				/>
			) }
			{ showScopeModal && (
				<Modal
					title={ __( 'Choose ticket scope', 'fair-events' ) }
					onRequestClose={ () => setShowScopeModal( false ) }
				>
					<RadioControl
						selected={ pendingScope }
						options={ [
							{
								value: 'single_instance',
								label: __(
									'This instance — a separate ticket is needed for each date',
									'fair-events'
								),
							},
							{
								value: 'whole_series',
								label: __(
									'Whole series — one purchase covers every occurrence',
									'fair-events'
								),
							},
							{
								value: 'multiple_instances',
								label: __(
									'Multiple instances — buyer picks several occurrences',
									'fair-events'
								),
							},
						] }
						onChange={ ( v ) => setPendingScope( v ) }
					/>
					<Button
						variant="primary"
						onClick={ () => {
							addTicketType( pendingScope );
							setShowScopeModal( false );
						} }
					>
						{ __( 'Add ticket type', 'fair-events' ) }
					</Button>
				</Modal>
			) }
		</VStack>
	);
}
