/**
 * Marketing tab - workflow model (#2733)
 *
 * Pure helpers for the Production and Ready to publish sections: REST
 * paths, the files of a revision being edited, what blocks a save, and
 * what a deliverable shows in each phase.
 *
 * @package FairEventsExperimental
 */

import {
	FORMAT_HTML,
	FORMAT_PLAIN,
	hasMeaningfulText,
	hasReadableHtml,
} from './assetsModel.js';

export const KIND_IMAGE = 'image';
export const KIND_FRAMES = 'frames';
export const KIND_VIDEO = 'video';

export const ROLE_IMAGE = 'image';
export const ROLE_FRAME = 'frame';
export const ROLE_VIDEO = 'video';
export const ROLE_STILL = 'still';

/** Most frames in one revision, and most stills with one video. */
export const MAX_FRAMES = 30;

/** Image types a revision accepts. */
export const IMAGE_MIME_TYPES = [ 'image/png', 'image/jpeg' ];

/** Video types a revision accepts. */
export const VIDEO_MIME_TYPES = [
	'video/mp4',
	'video/webm',
	'video/quicktime',
	'video/ogg',
];

/**
 * REST path of a date's deliverables.
 *
 * @param {number} eventDateId Event date ID.
 * @return {string} Path.
 */
export const deliverablesPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`;

/**
 * REST path of one deliverable.
 *
 * @param {number} eventDateId   Event date ID.
 * @param {number} deliverableId Deliverable ID.
 * @return {string} Path.
 */
export const deliverablePath = ( eventDateId, deliverableId ) =>
	`${ deliverablesPath( eventDateId ) }/${ deliverableId }`;

/**
 * Deliverables with work in progress.
 *
 * @param {Object[]} items Deliverables.
 * @return {Object[]} Those in Production.
 */
export const inProduction = ( items ) =>
	( items || [] ).filter( ( item ) => item.phases?.production );

/**
 * Deliverables with an approved revision.
 *
 * @param {Object[]} items Deliverables.
 * @return {Object[]} Those ready to publish.
 */
export const readyToPublish = ( items ) =>
	( items || [] ).filter( ( item ) => !! item.publication );

/**
 * The latest revision of an alternative.
 *
 * @param {Object} alternative Alternative with `revisions`, oldest first.
 * @return {Object|null} Revision.
 */
export const latestRevision = ( alternative ) => {
	const revisions = alternative?.revisions || [];
	return revisions.length ? revisions[ revisions.length - 1 ] : null;
};

/**
 * Every revision of a deliverable with its alternative, newest first.
 *
 * @param {Object} deliverable Deliverable.
 * @return {Object[]} `{ alternative, alternativeIndex, revision }`.
 */
export const allRevisions = ( deliverable ) => {
	const out = [];
	( deliverable?.alternatives || [] ).forEach(
		( alternative, alternativeIndex ) => {
			( alternative.revisions || [] ).forEach( ( revision ) =>
				out.push( { alternative, alternativeIndex, revision } )
			);
		}
	);
	return out.sort( ( a, b ) => b.revision.id - a.revision.id );
};

/**
 * Revisions saved after the active publication's revision: candidates
 * for an explicit update of the Ready to publish item.
 *
 * @param {Object} deliverable Deliverable.
 * @return {Object[]} Newest first, as allRevisions().
 */
export const newerRevisions = ( deliverable ) => {
	const sourceId = deliverable?.publication?.source?.revision_id;
	if ( ! sourceId ) {
		return [];
	}
	return allRevisions( deliverable ).filter(
		( entry ) => entry.revision.id > sourceId
	);
};

/**
 * The roles a deliverable kind takes.
 *
 * @param {string} kind Kind.
 * @return {Object} `{ main, extra }`: the role of the main files, and the
 *                  role of the ordered stills with a video (or null).
 */
export const rolesOf = ( kind ) => {
	if ( KIND_VIDEO === kind ) {
		return { main: ROLE_VIDEO, extra: ROLE_STILL };
	}
	if ( KIND_FRAMES === kind ) {
		return { main: ROLE_FRAME, extra: null };
	}
	return { main: ROLE_IMAGE, extra: null };
};

let fileCounter = 0;

/**
 * A key for a file row, stable while it is edited.
 *
 * @return {string} Key.
 */
const nextKey = () => {
	fileCounter += 1;
	return `file-${ fileCounter }`;
};

/**
 * A file row from a Media Library attachment.
 *
 * @param {Object} attachment Attachment from `wp.media` (`toJSON()`).
 * @param {string} role       Role.
 * @return {Object} File row.
 */
export function fileFromAttachment( attachment, role ) {
	const types = ROLE_VIDEO === role ? VIDEO_MIME_TYPES : IMAGE_MIME_TYPES;
	const supported = types.includes( attachment.mime );
	return {
		key: nextKey(),
		role,
		attachmentId: attachment.id,
		available: supported,
		unavailableReason: supported ? null : 'unsupported_type',
		url: attachment.url || null,
		mimeType: attachment.mime || null,
		title: attachment.filename || attachment.title || '',
		source: null,
	};
}

/**
 * File rows from a stored revision.
 *
 * @param {Object|null} revision Revision with `media`.
 * @return {Object[]} File rows, in order.
 */
export function filesFromRevision( revision ) {
	return ( revision?.media || [] ).map( ( item ) => ( {
		key: nextKey(),
		role: item.role,
		attachmentId: item.attachment_id,
		available: !! item.file?.available,
		unavailableReason: item.file?.unavailable_reason || null,
		url: item.file?.url || null,
		mimeType: item.file?.mime_type || null,
		title: item.file?.url ? item.file.url.split( '/' ).pop() : '',
		source: item.source_attachment_id
			? {
					attachment_id: item.source_attachment_id,
					available: !! item.source?.available,
					unavailable_reason: item.source?.unavailable_reason || null,
					url: item.source?.url || null,
					filename: item.source?.url
						? item.source.url.split( '/' ).pop()
						: '',
				}
			: null,
	} ) );
}

/**
 * Files of one role, in order.
 *
 * @param {Object[]} files File rows.
 * @param {string}   role  Role.
 * @return {Object[]} Matching rows.
 */
export const filesOfRole = ( files, role ) =>
	( files || [] ).filter( ( file ) => file.role === role );

/**
 * Add files of a role, after the others of that role. A role that takes
 * one file (an image, a video) is replaced.
 *
 * @param {Object[]} files File rows.
 * @param {string}   role  Role.
 * @param {Object[]} added New rows.
 * @return {Object[]} Rows.
 */
export function addFiles( files, role, added ) {
	if ( ROLE_IMAGE === role || ROLE_VIDEO === role ) {
		return [
			...files.filter( ( file ) => file.role !== role ),
			...added.slice( 0, 1 ),
		];
	}
	return [ ...files, ...added ];
}

/**
 * Remove a file row.
 *
 * @param {Object[]} files File rows.
 * @param {string}   key   Row key.
 * @return {Object[]} Rows.
 */
export const removeFile = ( files, key ) =>
	files.filter( ( file ) => file.key !== key );

/**
 * Move a file one place earlier or later among the rows of its role.
 *
 * @param {Object[]} files File rows.
 * @param {string}   key   Row key.
 * @param {number}   delta -1 for earlier, 1 for later.
 * @return {Object[]} Rows.
 */
export function moveFile( files, key, delta ) {
	const file = files.find( ( row ) => row.key === key );
	if ( ! file ) {
		return files;
	}
	const sameRole = filesOfRole( files, file.role );
	const index = sameRole.indexOf( file );
	const target = index + delta;
	if ( target < 0 || target >= sameRole.length ) {
		return files;
	}
	const reordered = [ ...sameRole ];
	reordered.splice( index, 1 );
	reordered.splice( target, 0, file );
	let next = 0;
	return files.map( ( row ) =>
		row.role === file.role ? reordered[ next++ ] : row
	);
}

/**
 * Set or clear the SVG source of an image or frame row.
 *
 * @param {Object[]}    files  File rows.
 * @param {string}      key    Row key.
 * @param {Object|null} source Source state, null to remove it.
 * @return {Object[]} Rows.
 */
export const setSource = ( files, key, source ) =>
	files.map( ( file ) => ( file.key === key ? { ...file, source } : file ) );

/**
 * The files of a revision as the API takes them: main files first, then
 * the stills of a video, each in its order.
 *
 * @param {Object[]} files File rows.
 * @param {string}   kind  Deliverable kind.
 * @return {Object[]} `{ role, attachment_id, source_attachment_id }`.
 */
export function mediaPayload( files, kind ) {
	const { main, extra } = rolesOf( kind );
	const ordered = [
		...filesOfRole( files, main ),
		...( extra ? filesOfRole( files, extra ) : [] ),
	];
	return ordered.map( ( file ) => ( {
		role: file.role,
		attachment_id: file.attachmentId,
		source_attachment_id: file.source?.attachment_id || null,
	} ) );
}

/**
 * An empty form for new work.
 *
 * @param {string} kind Kind.
 * @return {Object} Form.
 */
export const emptyWorkForm = ( kind = KIND_IMAGE ) => ( {
	kind,
	label: '',
	format: '',
	alternativeLabel: '',
	text: '',
	textFormat: FORMAT_PLAIN,
	files: [],
} );

/**
 * A form for the next revision of an alternative, starting from its
 * latest revision; or for a new alternative, starting empty.
 *
 * @param {Object}      deliverable Deliverable.
 * @param {Object|null} alternative Alternative to revise; null for a new one.
 * @return {Object} Form.
 */
export function workFormFor( deliverable, alternative ) {
	const latest = alternative ? latestRevision( alternative ) : null;
	return {
		...emptyWorkForm( deliverable.kind ),
		label: deliverable.label,
		text: latest?.text || '',
		textFormat: latest?.text_format || FORMAT_PLAIN,
		files: filesFromRevision( latest ),
	};
}

const filesKey = ( files ) =>
	JSON.stringify(
		( files || [] ).map( ( file ) => [
			file.role,
			file.attachmentId,
			file.source?.attachment_id || null,
		] )
	);

/**
 * Whether a work form differs from what it was opened with.
 *
 * @param {Object} form     Form.
 * @param {Object} original Form as opened.
 * @return {boolean} True with unsaved changes.
 */
export const isWorkDirty = ( form, original ) =>
	form.kind !== original.kind ||
	form.label !== original.label ||
	form.format !== original.format ||
	form.alternativeLabel !== original.alternativeLabel ||
	form.text !== original.text ||
	form.textFormat !== original.textFormat ||
	filesKey( form.files ) !== filesKey( original.files );

/**
 * Whether text is readable in its format.
 *
 * @param {string} text   Text.
 * @param {string} format `plain` or `html`.
 * @return {boolean} True when it has content.
 */
export const hasReadableText = ( text, format ) =>
	FORMAT_HTML === format
		? hasReadableHtml( text )
		: hasMeaningfulText( text );

/**
 * Why a work form cannot be saved, or an empty string.
 *
 * @param {Object}  form              Form.
 * @param {Object}  original          Form as opened.
 * @param {string}  mode              `create`, `alternative` or `revision`.
 * @param {Object}  messages          Translated reasons.
 * @param {string}  messages.label    No name (create).
 * @param {string}  messages.format   Malformed format (create).
 * @param {string}  messages.files    Wrong number of files for the kind.
 * @param {string}  messages.problem  A chosen file cannot be used.
 * @param {string}  messages.tooLong  Text over the limit.
 * @param {string}  messages.same     Nothing changed (revision).
 * @param {Object}  limits            `{ maxLabel, maxText }`.
 * @return {string} Reason.
 */
export function workBlocker( form, original, mode, messages, limits = {} ) {
	if ( 'create' === mode ) {
		if ( ! hasMeaningfulText( form.label ) ) {
			return messages.label;
		}
		if (
			form.format &&
			! /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test( form.format )
		) {
			return messages.format;
		}
	}
	if (
		( limits.maxLabel &&
			( [ ...form.label ].length > limits.maxLabel ||
				[ ...form.alternativeLabel ].length > limits.maxLabel ) ) ||
		( limits.maxText && [ ...form.text ].length > limits.maxText )
	) {
		return messages.tooLong;
	}
	const { main, extra } = rolesOf( form.kind );
	const mainCount = filesOfRole( form.files, main ).length;
	const extraCount = extra ? filesOfRole( form.files, extra ).length : 0;
	let countOk = 1 === mainCount && extraCount <= MAX_FRAMES;
	if ( KIND_FRAMES === form.kind ) {
		countOk = mainCount >= 1 && mainCount <= MAX_FRAMES;
	} else if ( KIND_IMAGE === form.kind ) {
		// A single image may be text only.
		countOk =
			1 === mainCount ||
			( 0 === mainCount &&
				hasReadableText( form.text, form.textFormat ) );
	}
	if ( ! countOk ) {
		return messages.files;
	}
	if (
		form.files.some(
			( file ) =>
				! file.available || ( file.source && ! file.source.available )
		)
	) {
		return messages.problem;
	}
	if ( 'revision' === mode && ! isWorkDirty( form, original ) ) {
		return messages.same;
	}
	return '';
}

/**
 * Request body for a work form.
 *
 * @param {Object} form Form.
 * @param {string} mode `create`, `alternative` or `revision`.
 * @return {Object} Body.
 */
export function workPayload( form, mode ) {
	const body = {
		media: mediaPayload( form.files, form.kind ),
		text: form.text,
		text_format: form.textFormat,
	};
	if ( 'create' === mode ) {
		body.kind = form.kind;
		body.label = form.label;
		if ( form.format ) {
			body.format = form.format;
		}
	}
	if ( 'revision' !== mode ) {
		// Sent even when empty: the API would otherwise name the first
		// alternative after the deliverable.
		body.alternative_label = hasMeaningfulText( form.alternativeLabel )
			? form.alternativeLabel
			: '';
	}
	return body;
}

/**
 * A publish form for one revision: the active publication's text and days
 * when it keeps the same revision, else the revision's text.
 *
 * @param {Object} deliverable Deliverable.
 * @param {number} revisionId  Revision to publish.
 * @return {Object} Form.
 */
export function publishFormFor( deliverable, revisionId ) {
	const publication = deliverable.publication;
	const entry = allRevisions( deliverable ).find(
		( candidate ) => candidate.revision.id === revisionId
	);
	const keepText =
		publication && publication.source?.revision_id === revisionId;
	return {
		revisionId,
		text: keepText ? publication.text : entry?.revision.text || '',
		textFormat: keepText
			? publication.text_format
			: entry?.revision.text_format || FORMAT_PLAIN,
		useFrom: publication?.use_from || '',
		useTo: publication?.use_to || '',
	};
}

/**
 * Switch a publish form to another revision, taking that revision's text
 * unless the organizer already changed the text.
 *
 * @param {Object} form        Publish form.
 * @param {Object} deliverable Deliverable.
 * @param {number} revisionId  Revision.
 * @return {Object} Form.
 */
export function choosePublishRevision( form, deliverable, revisionId ) {
	const before = publishFormFor( deliverable, form.revisionId );
	const after = publishFormFor( deliverable, revisionId );
	const textEdited =
		form.text !== before.text || form.textFormat !== before.textFormat;
	return {
		...form,
		revisionId,
		text: textEdited ? form.text : after.text,
		textFormat: textEdited ? form.textFormat : after.textFormat,
	};
}

/**
 * Whether a revision still has a usable file.
 *
 * @param {Object|null} revision Revision.
 * @return {boolean} True when one of its files is available.
 */
export const hasAvailableMedia = ( revision ) =>
	( revision?.media || [] ).some( ( item ) => item.file?.available );

/**
 * Why a publish form cannot be saved, or an empty string.
 *
 * @param {Object} form        Publish form.
 * @param {Object} deliverable Deliverable.
 * @param {Object} messages    `{ revision, range, content, tooLong }`.
 * @param {Object} limits      `{ maxText }`.
 * @return {string} Reason.
 */
export function publishBlocker( form, deliverable, messages, limits = {} ) {
	const entry = allRevisions( deliverable ).find(
		( candidate ) => candidate.revision.id === form.revisionId
	);
	if ( ! entry ) {
		return messages.revision;
	}
	if ( limits.maxText && [ ...form.text ].length > limits.maxText ) {
		return messages.tooLong;
	}
	if ( form.useFrom && form.useTo && form.useTo < form.useFrom ) {
		return messages.range;
	}
	if (
		! hasAvailableMedia( entry.revision ) &&
		! hasReadableText( form.text, form.textFormat )
	) {
		return messages.content;
	}
	return '';
}

/**
 * Request body for a publish form.
 *
 * @param {Object} form Publish form.
 * @return {Object} Body.
 */
export const publishPayload = ( form ) => ( {
	revision_id: form.revisionId,
	text: form.text,
	text_format: form.textFormat,
	use_from: form.useFrom || null,
	use_to: form.useTo || null,
} );

/**
 * A form for the files of the active publication (#2808), with its text to
 * tell whether the item may have no image.
 *
 * @param {Object} deliverable Deliverable with a publication.
 * @return {Object} Work form.
 */
export const mediaFormFor = ( deliverable ) => ( {
	...emptyWorkForm( deliverable.kind ),
	label: deliverable.label,
	text: deliverable.publication.text || '',
	textFormat: deliverable.publication.text_format || FORMAT_PLAIN,
	files: filesFromRevision( deliverable.publication ),
} );

/**
 * Request body replacing the files of a publication.
 *
 * @param {Object} form          Work form.
 * @param {number} publicationId Active publication the form was opened on.
 * @return {Object} Body.
 */
export const publicationMediaPayload = ( form, publicationId ) => ( {
	publication_id: publicationId,
	media: mediaPayload( form.files, form.kind ),
} );

/**
 * A details form: name, format, team members and schedule item.
 *
 * @param {Object} deliverable Deliverable.
 * @return {Object} Form.
 */
export const detailsFormFor = ( deliverable ) => ( {
	label: deliverable.label,
	format: deliverable.format || '',
	memberIds: ( deliverable.members || [] ).map( ( member ) => member.id ),
	scheduleItemId: deliverable.schedule_item_id || null,
	publishMemberNames: false,
} );

const sortedIds = ( ids ) => [ ...ids ].map( Number ).sort( ( x, y ) => x - y );

const sameIds = ( a, b ) =>
	a.length === b.length &&
	sortedIds( a ).join( ',' ) === sortedIds( b ).join( ',' );

/**
 * Whether a details form differs from what it was opened with.
 *
 * @param {Object} form     Form.
 * @param {Object} original Form as opened.
 * @return {boolean} True with unsaved changes.
 */
export const isDetailsDirty = ( form, original ) =>
	form.label !== original.label ||
	form.format !== original.format ||
	form.scheduleItemId !== original.scheduleItemId ||
	form.publishMemberNames !== original.publishMemberNames ||
	! sameIds( form.memberIds, original.memberIds );

/**
 * Request body for a details form: only what changed. Publishing names
 * always sends the member list it applies to.
 *
 * @param {Object} form     Form.
 * @param {Object} original Form as opened.
 * @return {Object} Body.
 */
export function detailsPayload( form, original ) {
	const body = {};
	if ( form.label !== original.label ) {
		body.label = form.label;
	}
	if ( form.format !== original.format ) {
		body.format = form.format;
	}
	if (
		form.publishMemberNames ||
		! sameIds( form.memberIds, original.memberIds )
	) {
		body.member_ids = form.memberIds;
	}
	if ( form.publishMemberNames ) {
		body.publish_member_names = true;
	}
	if ( form.scheduleItemId !== original.scheduleItemId ) {
		body.schedule_item_id = form.scheduleItemId;
	}
	return body;
}

/**
 * Restore an editor parked in the tab draft against the loaded
 * deliverables: dropped when its deliverable or alternative is gone.
 *
 * @param {Object|undefined} draft Parked editor.
 * @param {Object[]}         items Deliverables.
 * @return {Object|null} Editor.
 */
export function restoreEditor( draft, items ) {
	if ( ! draft?.form || ! draft?.original ) {
		return null;
	}
	if ( 'create' === draft.mode ) {
		return draft;
	}
	const deliverable = ( items || [] ).find(
		( item ) => item.id === draft.deliverableId
	);
	if ( ! deliverable ) {
		return null;
	}
	if (
		'revision' === draft.mode &&
		! deliverable.alternatives.some(
			( alternative ) => alternative.id === draft.alternativeId
		)
	) {
		return null;
	}
	return draft;
}
