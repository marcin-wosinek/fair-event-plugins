/**
 * Event photos - Manage Event Overview card
 *
 * The event's own ordered photos, in the Event photos card of Overview
 * (#2736). Saved on their own with "Save photos"; unsaved edits are
 * parked with the host page while another tab is open.
 *
 * @package FairEventsExperimental
 */

import { useCallback } from '@wordpress/element';
import { Spinner, Notice } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import ImageCollectionEditor from './ImageCollectionEditor.js';
import useImageCollections from './useImageCollections.js';

export const SECTION_NAME = 'event-photos';

const DIRTY_KEY = `event-details/${ SECTION_NAME }`;
const isEventKey = ( key ) => key === 'event';

export default function EventPhotos( {
	eventDateId,
	setTabDirty,
	getTabDraft,
	setTabDraft,
} ) {
	const onDirtyChange = useCallback(
		( dirty ) => setTabDirty?.( DIRTY_KEY, dirty ),
		[ setTabDirty ]
	);
	const photos = useImageCollections( {
		eventDateId,
		isOwnKey: isEventKey,
		draftKey: DIRTY_KEY,
		getTabDraft,
		setTabDraft,
		onDirtyChange,
	} );

	if ( photos.loading ) {
		return <Spinner />;
	}

	if ( photos.loadError ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ photos.loadError }
			</Notice>
		);
	}

	const { meta } = photos;

	return (
		<div className="fair-events-event-photos">
			{ meta.readOnly && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'This date is part of a series. Its photos are managed on the series and shown here as they are.',
						'fair-events-experimental'
					) }{ ' ' }
					{ meta.ownerEditUrl && (
						<a href={ meta.ownerEditUrl }>
							{ __(
								'Edit photos on the series',
								'fair-events-experimental'
							) }
						</a>
					) }
				</Notice>
			) }
			<ImageCollectionEditor
				list={ photos.lists.event }
				meta={ meta }
				listName={ __( 'the event', 'fair-events-experimental' ) }
				saveLabel={ __( 'Save photos', 'fair-events-experimental' ) }
				emptyText={
					meta.readOnly
						? __(
								'The series has no event photos yet.',
								'fair-events-experimental'
							)
						: __(
								'No event photos yet. Add images from the Media Library or upload new ones; the first one is listed first wherever the photos are used.',
								'fair-events-experimental'
							)
				}
				saving={ !! photos.savingKeys.event }
				notice={ photos.notices.event }
				onNotice={ ( notice ) => photos.setNotice( 'event', notice ) }
				onEntriesChange={ ( updater ) =>
					photos.updateEntries( 'event', updater )
				}
				onSave={ () =>
					photos.save(
						'event',
						__( 'Event photos saved.', 'fair-events-experimental' )
					)
				}
				idPrefix="fair-events-event-photos"
			/>
		</div>
	);
}
