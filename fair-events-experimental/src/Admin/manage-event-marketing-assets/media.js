/**
 * Marketing tab - Media Library picker
 *
 * @package FairEventsExperimental
 */

/**
 * Open the Media Library to choose or upload one file, or several.
 *
 * @param {Object}   options
 * @param {string}   options.title      Frame title.
 * @param {string}   options.button     Select button label.
 * @param {string[]} options.mimeTypes  Accepted MIME types.
 * @param {boolean}  [options.multiple] Allow choosing several.
 * @param {Function} options.onSelect   Receives the chosen attachment, or
 *                                      an array of them when `multiple`.
 * @return {boolean} False when the Media Library is not available.
 */
export function openMediaFrame( {
	title,
	button,
	mimeTypes,
	multiple = false,
	onSelect,
} ) {
	const media = window.wp?.media;
	if ( typeof media !== 'function' ) {
		return false;
	}
	const frame = media( {
		title,
		button: { text: button },
		library: { type: mimeTypes },
		multiple: multiple ? 'add' : false,
	} );
	frame.on( 'select', () => {
		const selection = frame.state().get( 'selection' );
		if ( multiple ) {
			const attachments = selection.map( ( item ) => item.toJSON() );
			if ( attachments.length > 0 ) {
				onSelect( attachments );
			}
			return;
		}
		const attachment = selection.first();
		if ( attachment ) {
			onSelect( attachment.toJSON() );
		}
	} );
	frame.open();
	return true;
}
