/**
 * WordPress dependencies
 */
import {
	createContext,
	useContext,
	useEffect,
	useMemo,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { Button, __experimentalHStack as HStack } from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';
import { budgetLabel } from './budgetLabel.js';

const STATUS_LABELS = {
	connected: {
		text: __( 'Connected', 'fair-payments-connector-experimental' ),
		color: '#007017',
	},
	error: {
		text: __( 'Error', 'fair-payments-connector-experimental' ),
		color: '#d63638',
	},
	unverified: {
		text: __( 'Unverified', 'fair-payments-connector-experimental' ),
		color: '#946800',
	},
};

const statusMeta = ( status ) =>
	STATUS_LABELS[ status ] || STATUS_LABELS.unverified;

// Availability (enabled/disabled) is distinct from connection status
// (connected/unverified/error) — a disabled site can be in any connection
// state, so it has its own column.
const enabledText = ( enabled ) =>
	enabled
		? __( 'Enabled', 'fair-payments-connector-experimental' )
		: __( 'Disabled', 'fair-payments-connector-experimental' );

// DataViews mounts each field's `render` as a component, so a new function
// would remount the buttons and drop focus. The fields stay constant, and
// what changes reaches the cells through this context.
const ListContext = createContext( null );

/**
 * Budget linked to a site.
 *
 * A budget_id that doesn't resolve to a known budget (deleted, or budgets
 * failed to load) reads as unlinked rather than showing a raw id.
 *
 * @param {Object} props
 * @param {Object} props.item Connected site.
 * @return {JSX.Element|string} Budget name or fallback.
 */
function SiteBudget( { item } ) {
	const { budgets } = useContext( ListContext );

	if ( ! item.budget_id ) {
		return (
			<em>
				{ __( 'No budget', 'fair-payments-connector-experimental' ) }
			</em>
		);
	}
	const budget = budgets.find( ( { id } ) => id === item.budget_id );
	return budget ? (
		budgetLabel( budget )
	) : (
		<em>{ __( 'Unlinked', 'fair-payments-connector-experimental' ) }</em>
	);
}

/**
 * The four actions of one site. The data attributes let the page find a
 * button again to give it focus back.
 *
 * @param {Object} props
 * @param {Object} props.item Connected site.
 * @return {JSX.Element} Buttons.
 */
function SiteActions( { item } ) {
	const { testingId, togglingId, onTest, onEdit, onToggleEnabled, onRemove } =
		useContext( ListContext );

	return (
		<HStack
			spacing={ 1 }
			justify="flex-start"
			wrap
			className="fair-payments-connector-connected-sites-actions"
			data-site-id={ item.id }
		>
			<Button
				variant="secondary"
				size="small"
				data-site-action="test"
				isBusy={ testingId === item.id }
				disabled={ testingId !== null }
				onClick={ () => onTest( item ) }
			>
				{ __( 'Test', 'fair-payments-connector-experimental' ) }
			</Button>
			<Button
				variant="tertiary"
				size="small"
				data-site-action="edit"
				onClick={ () => onEdit( item ) }
			>
				{ __( 'Edit', 'fair-payments-connector-experimental' ) }
			</Button>
			<Button
				variant="tertiary"
				size="small"
				data-site-action="toggle"
				isBusy={ togglingId === item.id }
				disabled={ togglingId !== null }
				onClick={ () => onToggleEnabled( item ) }
			>
				{ item.enabled
					? __( 'Disable', 'fair-payments-connector-experimental' )
					: __( 'Enable', 'fair-payments-connector-experimental' ) }
			</Button>
			<Button
				variant="tertiary"
				size="small"
				isDestructive
				data-site-action="remove"
				onClick={ () => onRemove( item ) }
			>
				{ __( 'Remove', 'fair-payments-connector-experimental' ) }
			</Button>
		</HStack>
	);
}

// What the list never offered stays off.
const FIXED = {
	enableSorting: false,
	enableHiding: false,
	filterBy: false,
};

const FIELDS = [
	{
		...FIXED,
		id: 'label',
		label: __( 'Label', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => item.label,
	},
	{
		...FIXED,
		id: 'base_url',
		label: __( 'Base URL', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => item.base_url,
		render: ( { item } ) => (
			<span className="fair-payments-connector-connected-sites-url">
				{ item.base_url }
			</span>
		),
	},
	{
		...FIXED,
		id: 'scopes',
		label: __( 'Scopes', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => item.scopes.join( ', ' ),
		render: ( { item } ) => item.scopes.join( ', ' ) || <em>—</em>,
	},
	{
		...FIXED,
		id: 'budget',
		label: __( 'Budget', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => item.budget_id,
		render: SiteBudget,
	},
	{
		...FIXED,
		id: 'status',
		label: __( 'Status', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => statusMeta( item.status ).text,
		render: ( { item } ) => (
			<strong style={ { color: statusMeta( item.status ).color } }>
				{ statusMeta( item.status ).text }
			</strong>
		),
	},
	{
		...FIXED,
		id: 'enabled',
		label: __( 'Enabled', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => enabledText( item.enabled ),
		render: ( { item } ) => (
			<strong style={ { color: item.enabled ? '#007017' : '#646970' } }>
				{ enabledText( item.enabled ) }
			</strong>
		),
	},
	{
		...FIXED,
		id: 'last_sync',
		label: __( 'Last sync', 'fair-payments-connector-experimental' ),
		getValue: ( { item } ) => item.last_sync_at || '',
		render: ( { item } ) =>
			item.last_sync_at || (
				<em>
					{ __( 'Never', 'fair-payments-connector-experimental' ) }
				</em>
			),
	},
	{
		...FIXED,
		id: 'site_actions',
		label: __( 'Actions', 'fair-payments-connector-experimental' ),
		getValue: () => '',
		render: SiteActions,
	},
];

const DEFAULT_LAYOUTS = {
	table: {},
};

// No `sort`, `page` or `perPage`: all sites are on one page in the order the
// server returns them.
const DEFAULT_VIEW = {
	type: 'table',
	filters: [],
	titleField: 'label',
	fields: [
		'base_url',
		'scopes',
		'budget',
		'status',
		'enabled',
		'last_sync',
		'site_actions',
	],
	layout: {
		enableMoving: false,
		styles: {
			base_url: { minWidth: '150px' },
			last_sync: { minWidth: '96px' },
		},
	},
};

// Where the columns don't fit side by side, the rest of the table scrolls
// sideways. The actions then go under the label, so they stay in view.
const NARROW_SCREEN = '(max-width: 1279px)';

const withActionsUnderLabel = ( view ) => ( {
	...view,
	descriptionField: 'site_actions',
	fields: view.fields.filter( ( id ) => id !== 'site_actions' ),
} );

/**
 * Whether the screen is too narrow for all columns.
 *
 * @return {boolean} True on narrow screens.
 */
function useIsNarrowScreen() {
	const [ isNarrow, setIsNarrow ] = useState(
		() => window.matchMedia( NARROW_SCREEN ).matches
	);

	useEffect( () => {
		const query = window.matchMedia( NARROW_SCREEN );
		const update = () => setIsNarrow( query.matches );
		query.addEventListener( 'change', update );
		return () => query.removeEventListener( 'change', update );
	}, [] );

	return isNarrow;
}

// DataViews identifies rows by string.
const getSiteId = ( site ) => String( site.id );

/**
 * All connected sites with their actions.
 *
 * @param {Object}      props
 * @param {Object[]}    props.sites           Connected sites, in display order.
 * @param {Object[]}    props.budgets         Known Fair Finance budgets.
 * @param {boolean}     props.isLoading       Whether the sites are being reloaded.
 * @param {number|null} props.testingId       Site whose connection is being tested.
 * @param {number|null} props.togglingId      Site being enabled or disabled.
 * @param {Function}    props.onTest          Called with the site to test.
 * @param {Function}    props.onEdit          Called with the site to edit.
 * @param {Function}    props.onToggleEnabled Called with the site to enable or disable.
 * @param {Function}    props.onRemove        Called with the site to remove.
 * @return {JSX.Element} List.
 */
export default function ConnectedSitesList( {
	sites,
	isLoading,
	...rowContext
} ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const isNarrow = useIsNarrowScreen();
	const shownView = useMemo(
		() => ( isNarrow ? withActionsUnderLabel( view ) : view ),
		[ isNarrow, view ]
	);
	const paginationInfo = useMemo(
		() => ( { totalItems: sites.length, totalPages: 1 } ),
		[ sites.length ]
	);

	return (
		<ListContext.Provider value={ rowContext }>
			<DataViews
				data={ sites }
				fields={ FIELDS }
				view={ shownView }
				onChangeView={ setView }
				paginationInfo={ paginationInfo }
				defaultLayouts={ DEFAULT_LAYOUTS }
				getItemId={ getSiteId }
				isLoading={ isLoading }
			>
				<DataViews.Layout />
			</DataViews>
		</ListContext.Provider>
	);
}
