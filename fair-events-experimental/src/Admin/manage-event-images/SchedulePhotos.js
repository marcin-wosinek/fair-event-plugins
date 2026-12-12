/**
 * Schedule photos - per programme item photos in the Schedule tab
 *
 * Supplied to the Schedule tab through the
 * `fairEventsExperimental.manageEventSchedule.photos` filter, only while
 * the `event-images` bundle is on (#2736). The Schedule tab renders
 * `Controller` around its items; the controller loads the event's image
 * data once and hands the tab an object to render each item's photos and
 * to describe them in the removal confirmation.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { Notice, Spinner } from '@wordpress/components';
import ImageCollectionEditor from './ImageCollectionEditor.js';
import useImageCollections from './useImageCollections.js';
import { listKey } from './imagesModel.js';

export const DRAFT_KEY = 'schedule/photos';

const isItemKey = ( key ) => key.startsWith( 'item:' );

function Controller( {
	eventDateId,
	getTabDraft,
	setTabDraft,
	onDirtyChange,
	reloadToken,
	children,
} ) {
	const photos = useImageCollections( {
		eventDateId,
		isOwnKey: isItemKey,
		draftKey: DRAFT_KEY,
		getTabDraft,
		setTabDraft,
		onDirtyChange,
		reloadToken,
	} );

	const status = photos.loadError ? (
		<Notice status="error" isDismissible={ false }>
			{ photos.loadError }
		</Notice>
	) : null;

	/**
	 * What removing a saved item does to its photos, for the confirmation.
	 *
	 * @param {Object} entry Schedule entry.
	 * @return {string} Sentence, or an empty string.
	 */
	const describeRemoval = ( entry ) => {
		const list = entry.id ? photos.lists[ listKey( entry.id ) ] : null;
		if ( ! list ) {
			return '';
		}
		const saved = JSON.parse( list.saved ).length;
		const dirty = photos.dirtyKeys.includes( listKey( entry.id ) );
		if ( saved && dirty ) {
			return sprintf(
				/* translators: %d: number of photos */
				_n(
					'Its %d photo is unlinked from it when you save, and its unsaved photo changes are discarded. The images stay in the Media Library.',
					'Its %d photos are unlinked from it when you save, and its unsaved photo changes are discarded. The images stay in the Media Library.',
					saved,
					'fair-events-experimental'
				),
				saved
			);
		}
		if ( saved ) {
			return sprintf(
				/* translators: %d: number of photos */
				_n(
					'Its %d photo is unlinked from it when you save. The image stays in the Media Library.',
					'Its %d photos are unlinked from it when you save. The images stay in the Media Library.',
					saved,
					'fair-events-experimental'
				),
				saved
			);
		}
		if ( dirty ) {
			return __(
				'Its unsaved photo changes are discarded when you save.',
				'fair-events-experimental'
			);
		}
		return '';
	};

	const renderEntry = ( entry, entryName ) => {
		const key = entry.id ? listKey( entry.id ) : null;
		const list = key ? photos.lists[ key ] : null;
		let body;
		if ( photos.loading ) {
			body = <Spinner />;
		} else if ( photos.loadError ) {
			body = null;
		} else if ( ! list ) {
			body = (
				<p className="fair-events-images-empty">
					{ __(
						'Save the schedule to add photos to this item.',
						'fair-events-experimental'
					) }
				</p>
			);
		} else {
			body = (
				<ImageCollectionEditor
					list={ list }
					meta={ photos.meta }
					listName={ entryName }
					saveLabel={ sprintf(
						/* translators: %s: programme item name */
						__( 'Save photos for %s', 'fair-events-experimental' ),
						entryName
					) }
					emptyText={ __(
						'No photos for this item yet.',
						'fair-events-experimental'
					) }
					saving={ !! photos.savingKeys[ key ] }
					notice={ photos.notices[ key ] }
					onNotice={ ( notice ) => photos.setNotice( key, notice ) }
					onEntriesChange={ ( updater ) =>
						photos.updateEntries( key, updater )
					}
					onSave={ () =>
						photos.save(
							key,
							sprintf(
								/* translators: %s: programme item name */
								__(
									'Photos for %s saved.',
									'fair-events-experimental'
								),
								entryName
							)
						)
					}
					idPrefix={ `fair-events-schedule-photos-${ entry.key }` }
				/>
			);
		}

		return (
			<div className="fair-events-schedule-photos">
				<h4 className="fair-events-schedule-photos-heading">
					{ __( 'Photos', 'fair-events-experimental' ) }
				</h4>
				{ body }
			</div>
		);
	};

	return children( { status, renderEntry, describeRemoval } );
}

const SchedulePhotos = { Controller };

export default SchedulePhotos;
