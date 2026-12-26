/**
 * WordPress dependencies
 */
import { createContext, useContext } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Button } from '@wordpress/components';

/**
 * Shared dependencies
 */
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import {
	ItemIdentity,
	StatusLabel,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import {
	entryLabel,
	formatAmount,
	archiveTransferNote,
	getBudgetName,
	getEventUrlLabel,
} from './entryDisplay.js';

/**
 * What the cells need besides their entry. The fields stay at module level,
 * because DataViews mounts a cell again whenever its `render` changes, which
 * would lose focus; the changing values reach them through this context.
 */
export const EntriesListContext = createContext( {
	budgets: [],
	expandedEntries: {},
	toggleExpanded: () => {},
} );

const NO_VALUE = '—';

const isTransfer = ( entry ) => entry.entry_type === 'transfer';

const isSplit = ( entry ) =>
	! isTransfer( entry ) && entry.children?.length > 0;

/**
 * Whether an allocation row is one leg of a recorded transfer, judged by the
 * parent the REST response carries.
 *
 * @param {Object} entry Financial entry.
 * @return {boolean} True for a transfer leg.
 */
const isTransferLeg = ( entry ) =>
	!! entry.parent_entry_id && entry.parent?.entry_type === 'transfer';

/**
 * The note naming the entry an allocation belongs to.
 *
 * @param {Object|undefined} parent Split or transfer entry, when known.
 * @return {string} Parent note.
 */
const parentNote = ( parent ) => {
	if ( ! parent ) {
		return __( 'Part of a split entry', 'fair-finance' );
	}
	return isTransfer( parent )
		? sprintf(
				/* translators: %s: transfer description */
				__( 'Part of transfer “%s”', 'fair-finance' ),
				entryLabel( parent )
			)
		: sprintf(
				/* translators: %s: split entry description */
				__( 'Part of split entry “%s”', 'fair-finance' ),
				entryLabel( parent )
			);
};

/**
 * Source line under a classified entry's description: how it was paid and,
 * for a personal expense, by whom. Personally paid amounts are a record of
 * who paid, not a balance owed.
 *
 * @param {Object} props
 * @param {Object} props.entry Financial entry with a payment source.
 */
const PaymentSourceNote = ( { entry } ) => (
	<span className="fair-admin-table__identity-meta">
		{ 'personal_funds' === entry.payment_source
			? sprintf(
					/* translators: %s: name of the person who paid */
					__( 'Personal funds, paid by %s', 'fair-finance' ),
					entry.payer_name || __( '(unnamed)', 'fair-finance' )
				)
			: __( 'Event cash', 'fair-finance' ) }
	</span>
);

const typeLabel = ( type ) => {
	if ( 'transfer' === type ) {
		return __( 'Transfer', 'fair-finance' );
	}
	return 'cost' === type
		? __( 'Cost', 'fair-finance' )
		: __( 'Income', 'fair-finance' );
};

const EntryType = ( { type } ) => (
	<span
		className={ `fair-finance-entries__type fair-finance-entries__type--${ type }` }
	>
		{ typeLabel( type ) }
	</span>
);

const EventLink = ( { url } ) => (
	<a href={ url } target="_blank" rel="noopener noreferrer" title={ url }>
		{ getEventUrlLabel( url ) }
	</a>
);

/**
 * The allocations of an expanded split or transfer, inside its entry's cell.
 *
 * @param {Object} props
 * @param {Object} props.entry Split or transfer entry.
 */
const Allocations = ( { entry } ) => {
	const { budgets } = useContext( EntriesListContext );
	return (
		<ul
			className="fair-finance-entries__allocations"
			aria-label={ parentNote( entry ) }
		>
			{ entry.children.map( ( child ) => (
				<li key={ child.id }>
					<span className="fair-finance-entries__allocation-name">
						{ decodeEntityText( child.description ) ||
							__( '(no description)', 'fair-finance' ) }
					</span>
					<span className="fair-finance-entries__allocation-details">
						{ isTransfer( entry ) && (
							<EntryType type={ child.entry_type } />
						) }
						<span className="fair-finance-entries__allocation-amount">
							{ formatAmount( child.amount ) }
						</span>
						<span>
							{ getBudgetName( budgets, child.budget_id ) }
						</span>
						{ child.event_url && (
							<EventLink url={ child.event_url } />
						) }
					</span>
				</li>
			) ) }
		</ul>
	);
};

const EntryIdentity = ( { entry } ) => {
	const { budgets, expandedEntries, toggleExpanded } =
		useContext( EntriesListContext );
	// A budget's own list shows the transfer's legs; its markers are on the parent.
	const transfer = entry.parent_entry_id ? entry.parent : entry;
	const allocationCount = entry.children?.length || 0;
	const isExpanded = !! expandedEntries[ entry.id ];

	return (
		<div
			className="fair-finance-entries__identity"
			data-entry-id={ entry.id }
		>
			<ItemIdentity
				title={ decodeEntityText( entry.description ) }
				fallback={ __( '(no description)', 'fair-finance' ) }
				meta={
					entry.tag
						? sprintf(
								/* translators: %s: tag label */
								__( 'Tag: %s', 'fair-finance' ),
								entry.tag
							)
						: undefined
				}
			>
				{ !! entry.parent_entry_id && (
					<span className="fair-admin-table__identity-meta">
						{ parentNote( entry.parent ) }
					</span>
				) }
				{ !! transfer?.archive_budget_id && (
					<span className="fair-admin-table__identity-meta">
						{ archiveTransferNote( transfer, budgets ) }
					</span>
				) }
				{ !! transfer?.settled_sale && (
					<span className="fair-admin-table__identity-meta">
						{ __(
							'Settles a cash sale of an event',
							'fair-finance'
						) }
					</span>
				) }
				{ !! entry.payment_source && (
					<PaymentSourceNote entry={ entry } />
				) }
				{ entry.participant && (
					<span className="fair-admin-table__identity-meta">
						{ entry.participant.admin_url ? (
							<a href={ entry.participant.admin_url }>
								{ entry.participant.name }
							</a>
						) : (
							entry.participant.name
						) }
					</span>
				) }
				{ allocationCount > 0 && (
					<Button
						variant="link"
						className="fair-finance-entries__toggle"
						aria-expanded={ isExpanded }
						onClick={ () => toggleExpanded( entry.id ) }
					>
						{ isExpanded
							? sprintf(
									/* translators: %d: number of allocations */
									_n(
										'Hide %d allocation',
										'Hide %d allocations',
										allocationCount,
										'fair-finance'
									),
									allocationCount
								)
							: sprintf(
									/* translators: %d: number of allocations */
									_n(
										'Show %d allocation',
										'Show %d allocations',
										allocationCount,
										'fair-finance'
									),
									allocationCount
								) }
					</Button>
				) }
			</ItemIdentity>
			{ allocationCount > 0 && isExpanded && (
				<Allocations entry={ entry } />
			) }
		</div>
	);
};

const EntryBudget = ( { entry } ) => {
	const { budgets } = useContext( EntriesListContext );
	if ( isTransfer( entry ) ) {
		const leg = ( type ) =>
			entry.children?.find( ( child ) => child.entry_type === type );
		return sprintf(
			/* translators: 1: source budget name, 2: target budget name */
			__( '%1$s → %2$s', 'fair-finance' ),
			getBudgetName( budgets, leg( 'cost' )?.budget_id ),
			getBudgetName( budgets, leg( 'income' )?.budget_id )
		);
	}
	if ( isSplit( entry ) ) {
		return sprintf(
			/* translators: %d: number of split allocations */
			_n(
				'Split into %d allocation',
				'Split into %d allocations',
				entry.children.length,
				'fair-finance'
			),
			entry.children.length
		);
	}
	return getBudgetName( budgets, entry.budget_id );
};

const MatchedStatus = ( { entry } ) => {
	const count = entry.transaction_ids?.length || 0;
	if ( count === 0 ) {
		return (
			<StatusLabel tone="warning">
				{ __( 'No', 'fair-finance' ) }
			</StatusLabel>
		);
	}
	return (
		<StatusLabel tone="success">
			{ count > 1
				? sprintf(
						/* translators: %d: number of matched transactions */
						__( 'Yes (%d)', 'fair-finance' ),
						count
					)
				: __( 'Yes', 'fair-finance' ) }
		</StatusLabel>
	);
};

/**
 * A field whose value carries its label, which narrow screens show beside
 * the value instead of a header row (see style.scss).
 *
 * @param {Object}   field        DataViews field.
 * @param {Function} field.render Cell content, given `{ item }`.
 * @return {Object} The field.
 */
const labelledField = ( { render, ...field } ) => ( {
	enableHiding: false,
	filterBy: false,
	...field,
	render: ( { item } ) => (
		<div className="fair-finance-entries__value" data-label={ field.label }>
			<span>{ render( { item } ) }</span>
		</div>
	),
} );

/**
 * Columns of the entries list. The ID of a sortable field is the server's
 * `orderby` value; sorting is off for what the server cannot sort by.
 */
export const FIELDS = [
	{
		id: 'description',
		label: __( 'Description', 'fair-finance' ),
		enableSorting: false,
		enableHiding: false,
		filterBy: false,
		getValue: ( { item } ) => entryLabel( item ),
		render: ( { item } ) => <EntryIdentity entry={ item } />,
	},
	labelledField( {
		id: 'entry_date',
		label: __( 'Date', 'fair-finance' ),
		getValue: ( { item } ) => item.entry_date,
		render: ( { item } ) => (
			<span className="fair-finance-entries__date">
				{ item.entry_date }
			</span>
		),
	} ),
	labelledField( {
		id: 'type',
		label: __( 'Type', 'fair-finance' ),
		enableSorting: false,
		getValue: ( { item } ) => typeLabel( item.entry_type ),
		render: ( { item } ) => <EntryType type={ item.entry_type } />,
	} ),
	labelledField( {
		id: 'amount',
		label: __( 'Amount', 'fair-finance' ),
		getValue: ( { item } ) => item.amount,
		render: ( { item } ) => (
			<strong className="fair-finance-entries__amount">
				{ formatAmount( item.amount ) }
			</strong>
		),
	} ),
	labelledField( {
		id: 'budget_id',
		label: __( 'Budget', 'fair-finance' ),
		getValue: ( { item } ) => item.budget_id,
		render: ( { item } ) => <EntryBudget entry={ item } />,
	} ),
	labelledField( {
		id: 'link',
		label: __( 'Link', 'fair-finance' ),
		enableSorting: false,
		getValue: ( { item } ) => item.event_url || '',
		render: ( { item } ) =>
			item.event_url ? <EventLink url={ item.event_url } /> : NO_VALUE,
	} ),
	labelledField( {
		id: 'matched',
		label: __( 'Matched', 'fair-finance' ),
		enableSorting: false,
		getValue: ( { item } ) => item.transaction_ids?.length || 0,
		render: ( { item } ) => <MatchedStatus entry={ item } />,
	} ),
	labelledField( {
		id: 'imported_at',
		label: __( 'Imported', 'fair-finance' ),
		getValue: ( { item } ) => item.imported_at || '',
		render: ( { item } ) =>
			item.imported_at ? (
				<span title={ item.import_source || undefined }>
					{ item.imported_at }
				</span>
			) : (
				NO_VALUE
			),
	} ),
];

const isAllocation = ( entry ) => !! entry.parent_entry_id;

// Entries recorded as event cash or personally paid are neither split nor
// matched, which would change what they mean; nor are transfers.
const isMatchable = ( entry ) =>
	! isAllocation( entry ) && ! isTransfer( entry ) && ! entry.payment_source;

const isMatched = ( entry ) => entry.transaction_ids?.length > 0;

/**
 * Row actions, each offered for the entries that have it. Transfers and
 * their legs open the transfer editor, split entries and their allocations
 * the split editor.
 *
 * @param {Object}   handlers                Each receives an entry.
 * @param {Function} handlers.onEdit         Edits an ordinary entry.
 * @param {Function} handlers.onEditSplit    Splits an entry or edits its split.
 * @param {Function} handlers.onEditTransfer Edits a transfer.
 * @param {Function} handlers.onMatch        Matches an entry to a transaction.
 * @param {Function} handlers.onUnmatch      Removes an entry's matches.
 * @param {Function} handlers.onDelete       Asks to delete an entry.
 * @param {Function} onOpen                  Receives the row's entry before any action runs.
 * @return {Array} DataViews actions.
 */
export const createActions = ( handlers, onOpen ) => {
	const run =
		( handler ) =>
		( [ entry ] ) => {
			onOpen( entry );
			handler( entry );
		};

	return [
		{
			id: 'edit',
			label: ( [ entry ] ) => {
				if ( isTransferLeg( entry ) ) {
					return __( 'Edit transfer', 'fair-finance' );
				}
				return isAllocation( entry ) || isSplit( entry )
					? __( 'Edit split', 'fair-finance' )
					: __( 'Edit', 'fair-finance' );
			},
			isPrimary: true,
			callback: run( ( entry ) => {
				const target =
					( isAllocation( entry ) && entry.parent ) || entry;
				if ( isTransfer( target ) ) {
					handlers.onEditTransfer( target );
				} else if ( isAllocation( entry ) || isSplit( entry ) ) {
					handlers.onEditSplit( target );
				} else {
					handlers.onEdit( entry );
				}
			} ),
		},
		{
			id: 'split',
			label: __( 'Split', 'fair-finance' ),
			isEligible: ( entry ) => isMatchable( entry ) && ! isSplit( entry ),
			callback: run( handlers.onEditSplit ),
		},
		{
			id: 'match',
			label: __( 'Match', 'fair-finance' ),
			isEligible: ( entry ) =>
				isMatchable( entry ) && ! isMatched( entry ),
			callback: run( handlers.onMatch ),
		},
		{
			id: 'unmatch',
			label: __( 'Unmatch', 'fair-finance' ),
			isEligible: ( entry ) => isMatchable( entry ) && isMatched( entry ),
			callback: run( handlers.onUnmatch ),
		},
		{
			id: 'delete',
			label: __( 'Delete', 'fair-finance' ),
			isEligible: ( entry ) =>
				! isAllocation( entry ) &&
				! isSplit( entry ) &&
				! entry.settled_sale,
			callback: run( handlers.onDelete ),
		},
		// DataViews disables an action for every row at once, so the delete a
		// split entry cannot have is an action of its own that says why.
		{
			id: 'delete-unavailable',
			label: __( 'Delete (unsplit this entry first)', 'fair-finance' ),
			disabled: true,
			isEligible: ( entry ) =>
				! isAllocation( entry ) && isSplit( entry ),
			callback: () => {},
		},
		{
			id: 'delete-settled',
			label: __(
				'Delete (delete the cash sale on the event instead)',
				'fair-finance'
			),
			disabled: true,
			isEligible: ( entry ) => !! entry.settled_sale,
			callback: () => {},
		},
	];
};
