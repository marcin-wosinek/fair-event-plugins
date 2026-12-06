/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';

/**
 * Shared dependencies
 */
import {
	AdminTableCell,
	ItemIdentity,
	RowActions,
	StatusLabel,
} from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import { WHATSAPP_LABEL } from './whatsapp.js';

/**
 * An event feed's WhatsApp sharing reminder in the notification list,
 * described by the companion plugin (see WHATSAPP_FILTER), in the same
 * columns as a notification: its feed, its collaborator, its state, its
 * next send and its newest run, with the feed's view as the main action
 * and its reminder history in the row menu.
 *
 * @param {Object} props
 * @param {Object} props.row Row description from the companion plugin.
 * @return {JSX.Element} The row.
 */
export default function WhatsAppRow( { row } ) {
	const fallback = __( '(untitled feed)', 'fair-events' );
	const name = row.name || fallback;
	const asAction = ( link ) => ( {
		href: link.href,
		onLinkClick: link.onClick,
	} );
	const { latest } = row;

	return (
		<tr className="fair-events-notifications__whatsapp-row">
			<AdminTableCell variant="identity">
				<ItemIdentity
					title={ row.name }
					fallback={ fallback }
					href={ row.primary.link.href }
					onClick={ row.primary.link.onClick }
					meta={ WHATSAPP_LABEL }
				>
					{ row.isDirty && (
						<span className="fair-events-notifications__unsaved">
							{ __( 'Unsaved changes', 'fair-events' ) }
						</span>
					) }
					{ row.problem && (
						<span className="fair-admin-table__warning">
							{ row.problem }
						</span>
					) }
				</ItemIdentity>
			</AdminTableCell>
			<AdminTableCell label={ __( 'Sends to', 'fair-events' ) }>
				<span className="fair-events-notifications__audience">
					{ row.audience }
				</span>
			</AdminTableCell>
			<AdminTableCell
				label={ __( 'Status', 'fair-events' ) }
				variant="status"
			>
				<StatusLabel tone={ row.status.tone }>
					{ row.status.label }
				</StatusLabel>
			</AdminTableCell>
			<AdminTableCell label={ __( 'Next send', 'fair-events' ) }>
				{ row.nextSend || __( 'Not scheduled', 'fair-events' ) }
			</AdminTableCell>
			<AdminTableCell
				label={ __( 'Latest send or test', 'fair-events' ) }
			>
				{ latest ? (
					<div className="fair-events-notifications__latest">
						<a { ...latest.link }>{ latest.text }</a>
						<span className="fair-events-notifications__reason">
							<StatusLabel tone={ latest.tone }>
								{ latest.label }
							</StatusLabel>
						</span>
					</div>
				) : (
					__( 'Nothing sent yet', 'fair-events' )
				) }
			</AdminTableCell>
			<AdminTableCell variant="actions">
				<RowActions
					primary={ {
						label: row.primary.label,
						accessibleLabel: row.primary.accessibleLabel,
						...asAction( row.primary.link ),
					} }
					secondary={
						row.history
							? [
									{
										label: __( 'History', 'fair-events' ),
										...asAction( row.history ),
									},
								]
							: []
					}
					moreLabel={ sprintf(
						/* translators: %s: event feed name */
						__(
							'More actions for WhatsApp of “%s”',
							'fair-events'
						),
						name
					) }
				/>
			</AdminTableCell>
		</tr>
	);
}
