/**
 * Marketing assets - editor model
 *
 * Pure helpers for the Marketing tab's editor: the form state of one asset,
 * whether it changed, whether it can be saved (and why not), and the
 * request body a save sends. The form keeps text exactly as typed, in its
 * text format: plain text, or HTML source the server sanitizes on save.
 *
 * An asset may also carry an SVG source (#2599): uploaded separately, then
 * linked with the save like the image. It is never shown on the public page.
 *
 * Linking a team member publishes their name on the public asset page, so
 * a save that adds one needs `publishMemberNames`; members linked before
 * that confirmation existed stay private until a save publishes them.
 *
 * @package FairEventsExperimental
 */

/**
 * Whether text has a character that is not whitespace, a separator, a
 * control or a formatting character. Mirrors the server's check.
 *
 * @param {string} text Text.
 * @return {boolean} True when the text says something.
 */
export function hasMeaningfulText( text ) {
	return /[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( text || '' );
}

export const FORMAT_PLAIN = 'plain';
export const FORMAT_HTML = 'html';

/**
 * Whether HTML source shows a visible character once its tags are
 * removed. The server decides finally, after sanitizing.
 *
 * @param {string} html HTML source.
 * @return {boolean} True when the HTML says something.
 */
export function hasReadableHtml( html ) {
	const doc = new window.DOMParser().parseFromString(
		html || '',
		'text/html'
	);
	doc.querySelectorAll( 'script, style, template' ).forEach( ( node ) =>
		node.remove()
	);
	return hasMeaningfulText( doc.body.textContent );
}

/**
 * Whether the form's text shows something, in its format.
 *
 * @param {Object} form Form, `{ text, textFormat }`.
 * @return {boolean} True when there is text.
 */
export function hasFormText( form ) {
	return FORMAT_HTML === form.textFormat
		? hasReadableHtml( form.text )
		: hasMeaningfulText( form.text );
}

/**
 * Form state for a new asset.
 *
 * @return {Object} Empty form.
 */
export function emptyForm() {
	return {
		label: '',
		text: '',
		textFormat: FORMAT_PLAIN,
		image: null,
		source: null,
		memberIds: [],
		scheduleItemId: null,
		useFrom: '',
		useTo: '',
		publishMemberNames: false,
	};
}

/**
 * Form state for a stored asset.
 *
 * @param {Object} asset Asset from the API.
 * @return {Object} Form.
 */
export function formFromAsset( asset ) {
	return {
		label: asset.label || '',
		text: asset.text || '',
		textFormat:
			FORMAT_HTML === asset.text_format ? FORMAT_HTML : FORMAT_PLAIN,
		image: asset.image || null,
		source: asset.source || null,
		memberIds: [ ...( asset.member_ids || [] ) ],
		scheduleItemId: asset.schedule_item_id || null,
		useFrom: asset.use_from || '',
		useTo: asset.use_to || '',
		publishMemberNames: false,
	};
}

/**
 * Image state from a Media Library attachment.
 *
 * @param {Object}   attachment Attachment from `wp.media` (`toJSON()`).
 * @param {string[]} mimeTypes  Accepted MIME types.
 * @return {Object} Image, `available: false` for an unsupported type.
 */
export function imageFromAttachment( attachment, mimeTypes ) {
	const supported = mimeTypes.includes( attachment.mime );
	return {
		attachment_id: attachment.id,
		available: supported,
		unavailable_reason: supported ? null : 'unsupported_type',
		url: attachment.url || null,
		mime_type: attachment.mime || null,
		width: attachment.width || null,
		height: attachment.height || null,
		alt: attachment.alt || null,
		title: attachment.title || '',
		filename: attachment.filename || null,
	};
}

/**
 * SVG source state from a Media Library attachment. The server decides
 * finally whether it was checked on upload.
 *
 * @param {Object} attachment Attachment from `wp.media` (`toJSON()`).
 * @param {string} mimeType   Accepted MIME type.
 * @return {Object} Source, `available: false` for another type.
 */
export function sourceFromAttachment( attachment, mimeType ) {
	const supported = mimeType === attachment.mime;
	return {
		attachment_id: attachment.id,
		available: supported,
		unavailable_reason: supported ? null : 'unsupported_type',
		url: attachment.url || null,
		filename: attachment.filename || null,
		filesize: attachment.filesizeInBytes || null,
		title: attachment.title || '',
	};
}

const sourceId = ( form ) => form.source?.attachment_id || null;

const byNumber = ( x, y ) => x - y;

const sameIds = ( a, b ) => {
	if ( a.length !== b.length ) {
		return false;
	}
	const sortedB = [ ...b ].sort( byNumber );
	return [ ...a ].sort( byNumber ).every( ( id, i ) => id === sortedB[ i ] );
};

/**
 * Whether the form differs from what it was opened with.
 *
 * @param {Object} form     Current form.
 * @param {Object} original Form as opened.
 * @return {boolean} True when there are unsaved changes.
 */
export function isFormDirty( form, original ) {
	return (
		form.label !== original.label ||
		form.text !== original.text ||
		form.textFormat !== original.textFormat ||
		( form.image?.attachment_id || null ) !==
			( original.image?.attachment_id || null ) ||
		sourceId( form ) !== sourceId( original ) ||
		form.scheduleItemId !== original.scheduleItemId ||
		form.useFrom !== original.useFrom ||
		form.useTo !== original.useTo ||
		form.publishMemberNames !== original.publishMemberNames ||
		! sameIds( form.memberIds, original.memberIds )
	);
}

/**
 * Which selected members a save would make public: those added in this
 * edit, and those linked earlier whose names are not public yet.
 *
 * @param {Object}      form          Form.
 * @param {Object|null} original      Form as opened; null for a create.
 * @param {Object[]}    linkedMembers Stored links, `{ id, public }`.
 * @return {{ added: number[], unpublished: number[] }} Member IDs.
 */
export function publicationNeeds( form, original, linkedMembers = [] ) {
	const before = original ? original.memberIds : [];
	const added = form.memberIds.filter( ( id ) => ! before.includes( id ) );
	const unpublished = form.memberIds.filter(
		( id ) =>
			before.includes( id ) &&
			linkedMembers.some(
				( member ) => member.id === id && false === member.public
			)
	);
	return { added, unpublished };
}

/**
 * The message for a usage range that ends before it starts, or an empty
 * string. Days are `YYYY-MM-DD`, so they compare as text; equal days are
 * fine and a blank day never conflicts.
 *
 * @param {Object} form     Form.
 * @param {string} message  Translated message.
 * @return {string} Message, or an empty string.
 */
export function useRangeError( form, message ) {
	return form.useFrom && form.useTo && form.useTo < form.useFrom
		? message
		: '';
}

/**
 * Why the form cannot be saved, or an empty string when it can.
 *
 * @param {Object}   form       Form.
 * @param {Object}   messages   Translated reasons.
 * @param {string}   messages.label   No use case.
 * @param {string}   messages.content Neither text nor a usable image.
 * @param {string}   messages.image   The chosen image cannot be used.
 * @param {string}   [messages.source] The chosen SVG source cannot be used.
 * @param {string}   [messages.tooLong] Text or label over the limit.
 * @param {string}   [messages.range] The last day is before the first.
 * @param {string}   [messages.publication] Members added without confirming their names are public.
 * @param {Object}   limits     `{ maxLabel, maxText }`.
 * @param {Object}   [needs]    From publicationNeeds().
 * @return {string} Reason.
 */
export function saveBlocker( form, messages, limits = {}, needs = null ) {
	if ( ! hasMeaningfulText( form.label ) ) {
		return messages.label;
	}
	if (
		( limits.maxLabel && [ ...form.label ].length > limits.maxLabel ) ||
		( limits.maxText && [ ...form.text ].length > limits.maxText )
	) {
		return messages.tooLong || '';
	}
	if ( form.useFrom && form.useTo && form.useTo < form.useFrom ) {
		return messages.range || '';
	}
	if ( form.image && ! form.image.available ) {
		return messages.image;
	}
	if ( form.source && ! form.source.available ) {
		return messages.source || '';
	}
	if ( ! hasFormText( form ) && ! form.image ) {
		return messages.content;
	}
	if ( needs?.added.length && ! form.publishMemberNames ) {
		return messages.publication || '';
	}
	return '';
}

/**
 * Request body for a save. A create sends every field; an update sends
 * only what changed, so a concurrent edit of another field is kept.
 * Publishing names always sends the member list it applies to.
 *
 * @param {Object}      form     Form.
 * @param {Object|null} original Form as opened; null for a create.
 * @return {Object} Body.
 */
export function toPayload( form, original = null ) {
	const full = {
		label: form.label,
		text: form.text,
		text_format: form.textFormat,
		attachment_id: form.image ? form.image.attachment_id : null,
		source_attachment_id: sourceId( form ),
		member_ids: form.memberIds,
		schedule_item_id: form.scheduleItemId,
		use_from: form.useFrom || null,
		use_to: form.useTo || null,
	};
	if ( form.publishMemberNames ) {
		full.publish_member_names = true;
	}
	if ( ! original ) {
		return full;
	}
	const body = {};
	if ( form.label !== original.label ) {
		body.label = full.label;
	}
	if ( form.text !== original.text ) {
		body.text = full.text;
	}
	if ( form.textFormat !== original.textFormat ) {
		body.text_format = full.text_format;
	}
	if (
		( form.image?.attachment_id || null ) !==
		( original.image?.attachment_id || null )
	) {
		body.attachment_id = full.attachment_id;
	}
	if ( sourceId( form ) !== sourceId( original ) ) {
		body.source_attachment_id = full.source_attachment_id;
	}
	if (
		form.publishMemberNames ||
		! sameIds( form.memberIds, original.memberIds )
	) {
		body.member_ids = full.member_ids;
	}
	if ( form.publishMemberNames ) {
		body.publish_member_names = true;
	}
	if ( form.scheduleItemId !== original.scheduleItemId ) {
		body.schedule_item_id = full.schedule_item_id;
	}
	if ( form.useFrom !== original.useFrom ) {
		body.use_from = full.use_from;
	}
	if ( form.useTo !== original.useTo ) {
		body.use_to = full.use_to;
	}
	return body;
}

/**
 * Display name of a team member.
 *
 * @param {Object} member `{ name, surname }`.
 * @return {string} Name.
 */
export function memberName( member ) {
	return [ member.name, member.surname ].filter( Boolean ).join( ' ' );
}
