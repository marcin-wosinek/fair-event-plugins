/**
 * Marketing assets - image versions batch model (#2607)
 *
 * Pure helpers for adding several PNG/JPEG versions at once under one use
 * case. Each row is one image, with an optional SVG source, that becomes its
 * own asset. Rows are saved one at a time; each carries a request UUID so a
 * retry after a lost response gets the asset already saved instead of a
 * duplicate.
 *
 * A row's status:
 * - `pending`: not sent yet, or edited after a refusal.
 * - `saving`: its request is running.
 * - `failed`: the server refused it, so nothing was saved; it stays
 *   editable and is sent again, rebuilt from the current form.
 * - `uncertain`: no answer (offline, timeout, server error), so it may have
 *   been saved. Its request is replayed exactly, with the same UUID, before
 *   it can be changed.
 *
 * @package FairEventsExperimental
 */

import { hasMeaningfulText } from './assetsModel.js';

export const ROW_PENDING = 'pending';
export const ROW_SAVING = 'saving';
export const ROW_FAILED = 'failed';
export const ROW_UNCERTAIN = 'uncertain';

export const IDLE_UPLOAD = { busy: false, error: null };

/**
 * A random UUID (version 4). `crypto.randomUUID` needs a secure context,
 * which a plain-HTTP admin is not, so it falls back to random bytes.
 *
 * @return {string} UUID.
 */
export function newRequestId() {
	const cryptoApi = window.crypto;
	if ( typeof cryptoApi?.randomUUID === 'function' ) {
		return cryptoApi.randomUUID();
	}
	const bytes = new Uint8Array( 16 );
	if ( typeof cryptoApi?.getRandomValues === 'function' ) {
		cryptoApi.getRandomValues( bytes );
	} else {
		for ( let i = 0; i < bytes.length; i++ ) {
			// Only for environments without Web Crypto; uniqueness, not secrecy.
			bytes[ i ] = Math.floor( Math.random() * 256 ); // NOSONAR
		}
	}
	// Version 4, variant 1.
	bytes[ 6 ] = ( bytes[ 6 ] % 16 ) + 64;
	bytes[ 8 ] = ( bytes[ 8 ] % 64 ) + 128;
	const hex = Array.from( bytes, ( byte ) =>
		byte.toString( 16 ).padStart( 2, '0' )
	).join( '' );
	return [
		hex.slice( 0, 8 ),
		hex.slice( 8, 12 ),
		hex.slice( 12, 16 ),
		hex.slice( 16, 20 ),
		hex.slice( 20 ),
	].join( '-' );
}

/**
 * An empty batch.
 *
 * @return {{label: string, rows: Object[]}} Batch.
 */
export function emptyBatch() {
	return { label: '', rows: [] };
}

/**
 * A new row for an image. Its request UUID is also its key.
 *
 * @param {Object} image Image, from imageFromAttachment().
 * @return {Object} Row.
 */
export function rowFromImage( image ) {
	const requestId = newRequestId();
	return {
		key: requestId,
		requestId,
		image,
		source: null,
		status: ROW_PENDING,
		error: null,
		sent: null,
		sourceUpload: IDLE_UPLOAD,
	};
}

/**
 * Add images as rows, skipping those already in the batch.
 *
 * @param {Object}   batch  Batch.
 * @param {Object[]} images Images, from imageFromAttachment().
 * @return {Object} Batch.
 */
export function addImages( batch, images ) {
	const known = new Set(
		batch.rows.map( ( row ) => row.image.attachment_id )
	);
	const rows = [ ...batch.rows ];
	images.forEach( ( image ) => {
		if ( ! known.has( image.attachment_id ) ) {
			known.add( image.attachment_id );
			rows.push( rowFromImage( image ) );
		}
	} );
	return { ...batch, rows };
}

/**
 * Whether a row's content is fixed: it is being sent, or it may already be
 * saved and must be replayed as sent.
 *
 * @param {Object} row Row.
 * @return {boolean} True when the row cannot be changed.
 */
export function isRowLocked( row ) {
	return ROW_SAVING === row.status || ROW_UNCERTAIN === row.status;
}

/**
 * Whether the shared use case is fixed because a row may be saved with it.
 *
 * @param {Object} batch Batch.
 * @return {boolean} True when the label cannot be changed.
 */
export function isLabelLocked( batch ) {
	return batch.rows.some( isRowLocked );
}

/**
 * Whether the batch holds anything the organizer would lose.
 *
 * @param {Object|null} batch Batch.
 * @return {boolean} True when there is something to save.
 */
export function isBatchDirty( batch ) {
	return !! batch && ( batch.label !== '' || batch.rows.length > 0 );
}

/**
 * Change a row's editable content; a refused row becomes pending again.
 *
 * @param {Object} batch   Batch.
 * @param {string} key     Row key.
 * @param {Object} changes Changes, e.g. `{ source }`.
 * @return {Object} Batch.
 */
export function editRow( batch, key, changes ) {
	return {
		...batch,
		rows: batch.rows.map( ( row ) => {
			if ( row.key !== key || isRowLocked( row ) ) {
				return row;
			}
			const edited = { ...row, ...changes };
			if ( ROW_FAILED === row.status && 'source' in changes ) {
				edited.status = ROW_PENDING;
				edited.error = null;
			}
			return edited;
		} ),
	};
}

/**
 * Change the shared use case. Refused rows become pending again, since
 * their error may have been about it.
 *
 * @param {Object} batch Batch.
 * @param {string} label Use case.
 * @return {Object} Batch.
 */
export function setLabel( batch, label ) {
	if ( isLabelLocked( batch ) ) {
		return batch;
	}
	return {
		...batch,
		label,
		rows: batch.rows.map( ( row ) =>
			ROW_FAILED === row.status
				? { ...row, status: ROW_PENDING, error: null }
				: row
		),
	};
}

/**
 * Update a row's state, whatever its status.
 *
 * @param {Object} batch   Batch.
 * @param {string} key     Row key.
 * @param {Object} changes Changes.
 * @return {Object} Batch.
 */
export function updateRow( batch, key, changes ) {
	return {
		...batch,
		rows: batch.rows.map( ( row ) =>
			row.key === key ? { ...row, ...changes } : row
		),
	};
}

/**
 * Remove an unlocked row.
 *
 * @param {Object} batch Batch.
 * @param {string} key   Row key.
 * @return {Object} Batch.
 */
export function removeRow( batch, key ) {
	return {
		...batch,
		rows: batch.rows.filter(
			( row ) => row.key !== key || isRowLocked( row )
		),
	};
}

/**
 * The create request of a row: as sent before when its result is
 * uncertain, otherwise built from the batch as it is now.
 *
 * @param {Object} batch Batch.
 * @param {Object} row   Row.
 * @return {Object} Request body.
 */
export function rowPayload( batch, row ) {
	if ( ROW_UNCERTAIN === row.status && row.sent ) {
		return row.sent;
	}
	return {
		label: batch.label,
		attachment_id: row.image.attachment_id,
		source_attachment_id: row.source?.attachment_id || null,
		request_id: row.requestId,
	};
}

/**
 * Whether a failed create may have been saved: anything but a refusal
 * (4xx), such as being offline, a timeout or a server error.
 *
 * @param {Object} error Error thrown by apiFetch.
 * @return {boolean} True when the result is unknown.
 */
export function isUncertainFailure( error ) {
	const status = error?.data?.status;
	return ! ( status >= 400 && status < 500 );
}

/**
 * Why the batch cannot be saved, or an empty string when it can.
 *
 * @param {Object} batch            Batch.
 * @param {Object} messages         Translated reasons.
 * @param {string} messages.label   No use case.
 * @param {string} messages.tooLong Use case over the limit.
 * @param {string} messages.empty   No images.
 * @param {string} messages.image   An image that cannot be used.
 * @param {string} messages.source  An SVG source that cannot be used.
 * @param {string} messages.upload  An SVG source still uploading.
 * @param {Object} limits           `{ maxLabel }`.
 * @return {string} Reason.
 */
export function batchBlocker( batch, messages, limits = {} ) {
	if ( ! hasMeaningfulText( batch.label ) ) {
		return messages.label;
	}
	if ( limits.maxLabel && [ ...batch.label ].length > limits.maxLabel ) {
		return messages.tooLong;
	}
	if ( batch.rows.length === 0 ) {
		return messages.empty;
	}
	const open = batch.rows.filter( ( row ) => ! isRowLocked( row ) );
	if ( open.some( ( row ) => ! row.image.available ) ) {
		return messages.image;
	}
	if ( open.some( ( row ) => row.source && ! row.source.available ) ) {
		return messages.source;
	}
	if ( batch.rows.some( ( row ) => row.sourceUpload.busy ) ) {
		return messages.upload;
	}
	return '';
}

/**
 * A batch parked while another tab was open, made ready to show again: an
 * interrupted request counts as uncertain and no upload is running.
 *
 * @param {Object|null|undefined} draft Parked batch.
 * @return {Object|null} Batch.
 */
export function restoreBatch( draft ) {
	if ( ! draft ) {
		return null;
	}
	return {
		label: draft.label || '',
		rows: ( draft.rows || [] ).map( ( row ) => ( {
			...row,
			status: ROW_SAVING === row.status ? ROW_UNCERTAIN : row.status,
			sourceUpload: row.sourceUpload?.error
				? { busy: false, error: row.sourceUpload.error }
				: IDLE_UPLOAD,
		} ) ),
	};
}
