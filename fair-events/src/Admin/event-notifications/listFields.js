/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { Notice } from '@wordpress/components';

/**
 * Shared dependencies
 */
import {
	ItemIdentity,
	StatusLabel,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import { followLink } from './listItems.js';

/**
 * A copy's progress and failure, shown in the row: the menu it was chosen
 * from closes at once.
 *
 * @param {Object} props
 * @param {Object} props.item List item.
 * @return {JSX.Element|null} The messages.
 */
function DuplicateFeedback( { item } ) {
	if ( ! item.duplicate ) {
		return null;
	}
	const { pending, error, run, dismissError } = item.duplicate;
	return (
		<>
			{ pending && (
				<span
					className="fair-events-notifications__row-pending"
					role="status"
				>
					{ sprintf(
						/* translators: %s: notification name */
						__( 'Duplicating “%s”…', 'fair-events' ),
						item.name
					) }
				</span>
			) }
			{ error && (
				<Notice
					status="error"
					className="fair-events-notifications__row-error"
					onRemove={ dismissError }
					actions={ [
						{
							label: __( 'Try again', 'fair-events' ),
							onClick: run,
							variant: 'secondary',
						},
					] }
				>
					{ error }
				</Notice>
			) }
		</>
	);
}

// No sorting, filters or hiding: the list keeps its own order, and its
// search and feed filter are in the URL.
const FIXED = {
	enableSorting: false,
	enableHiding: false,
	filterBy: false,
};

/**
 * Columns of the notification list. Kept at module level: DataViews mounts
 * a cell again whenever its `render` changes, which would lose focus.
 */
export const FIELDS = [
	{
		...FIXED,
		id: 'name',
		label: __( 'Notification', 'fair-events' ),
		getValue: ( { item } ) => item.name,
		render: ( { item } ) => (
			<div data-notification-item={ item.id }>
				<ItemIdentity
					title={ item.name }
					href={ item.primary.link.href }
					onClick={ item.primary.link.onClick }
					meta={ item.kind }
				>
					{ item.isDirty && (
						<span className="fair-events-notifications__unsaved">
							{ __( 'Unsaved changes', 'fair-events' ) }
						</span>
					) }
					{ item.problem && (
						<span className="fair-admin-table__warning">
							{ item.problem }
						</span>
					) }
					<DuplicateFeedback item={ item } />
				</ItemIdentity>
			</div>
		),
	},
	{
		...FIXED,
		id: 'audience',
		label: __( 'Sends to', 'fair-events' ),
		getValue: ( { item } ) => item.audience,
		render: ( { item } ) => (
			<span className="fair-events-notifications__audience">
				{ item.audience }
			</span>
		),
	},
	{
		...FIXED,
		id: 'status',
		label: __( 'Status', 'fair-events' ),
		getValue: ( { item } ) => item.status.label,
		render: ( { item } ) => (
			<StatusLabel tone={ item.status.tone }>
				{ item.status.label }
			</StatusLabel>
		),
	},
	{
		...FIXED,
		id: 'next_send',
		label: __( 'Next send', 'fair-events' ),
		getValue: ( { item } ) => item.nextSend || '',
		// The default render truncates; let the date wrap.
		render: ( { item } ) => (
			<span>
				{ item.nextSend || __( 'Not scheduled', 'fair-events' ) }
			</span>
		),
	},
	{
		...FIXED,
		id: 'latest',
		label: __( 'Latest send or test', 'fair-events' ),
		getValue: ( { item } ) => item.latest?.text || '',
		render: ( { item } ) =>
			item.latest ? (
				<div className="fair-events-notifications__latest">
					<a { ...item.latest.link }>{ item.latest.text }</a>
					<span className="fair-events-notifications__reason">
						<StatusLabel tone={ item.latest.tone }>
							{ item.latest.label }
						</StatusLabel>
					</span>
				</div>
			) : (
				__( 'Nothing sent yet', 'fair-events' )
			),
	},
];

/**
 * Row actions, each offered for the items that have it. DataViews disables
 * an action for every row at once, so a copy that is being made or cannot
 * be made is an action of its own, whose label says why.
 */
export const ACTIONS = [
	{
		id: 'open',
		label: ( [ item ] ) => item.primary.label,
		isPrimary: true,
		callback: ( [ item ] ) => followLink( item.primary.link ),
	},
	{
		id: 'history',
		label: __( 'History', 'fair-events' ),
		isEligible: ( item ) => !! item.history,
		callback: ( [ item ] ) => followLink( item.history ),
	},
	{
		id: 'duplicate',
		label: __( 'Duplicate', 'fair-events' ),
		isEligible: ( { duplicate } ) =>
			!! duplicate && duplicate.available && ! duplicate.pending,
		callback: ( [ item ] ) => item.duplicate.run(),
	},
	{
		id: 'duplicate-pending',
		label: __( 'Duplicating…', 'fair-events' ),
		disabled: true,
		isEligible: ( { duplicate } ) => !! duplicate?.pending,
		callback: () => {},
	},
	{
		id: 'duplicate-unavailable',
		label: __(
			'Duplicate (not available now, see the warning next to its name)',
			'fair-events'
		),
		disabled: true,
		isEligible: ( { duplicate } ) =>
			!! duplicate && ! duplicate.available && ! duplicate.pending,
		callback: () => {},
	},
	{
		id: 'delete',
		label: __( 'Delete', 'fair-events' ),
		isEligible: ( item ) => !! item.askDelete,
		callback: ( [ item ] ) => item.askDelete(),
	},
];
