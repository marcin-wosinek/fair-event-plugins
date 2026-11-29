/**
 * Locale helpers for formatting date labels in the WordPress language rather
 * than the browser's (#2523).
 *
 * Consumers pass the WordPress locale (`determine_locale()`, e.g. `es_ES`,
 * `de_DE_formal`) through their localized script data, resolve it once with
 * `resolveIntlLocale()`, and hand the result to the label helpers.
 *
 * @package FairEventsShared
 */

/** Final fallback when no candidate tag is supported by the browser. */
export const FALLBACK_INTL_LOCALE = 'en-US';

/**
 * Canonical supported tag for one candidate, or null.
 *
 * `supportedLocalesOf` rejects unknown languages (returns []) and throws on
 * malformed tags; `resolvedOptions()` then drops variants the browser
 * ignores, such as WordPress's `formal` (`de-DE-formal` → `de-DE`).
 *
 * @param {string} tag BCP 47 candidate tag.
 * @return {string|null} Supported tag, or null.
 */
function supportedTag( tag ) {
	try {
		const [ supported ] = Intl.DateTimeFormat.supportedLocalesOf( tag );
		if ( ! supported ) {
			return null;
		}
		return new Intl.DateTimeFormat( supported ).resolvedOptions().locale;
	} catch {
		return null;
	}
}

/**
 * Convert a WordPress locale ID into a browser (Intl) locale tag.
 *
 * Tries the full tag, then language + region (dropping a WordPress-specific
 * variant such as `_formal` or `_ao90`), then the language alone, and falls
 * back to `en-US`. Never throws.
 *
 * @param {string|undefined|null} wpLocale WordPress locale, e.g. `es_ES`.
 * @return {string} Supported Intl locale tag.
 */
export function resolveIntlLocale( wpLocale ) {
	if ( typeof wpLocale !== 'string' ) {
		return FALLBACK_INTL_LOCALE;
	}
	const parts = wpLocale.split( /[_-]/ ).filter( Boolean );
	if ( ! parts.length ) {
		return FALLBACK_INTL_LOCALE;
	}

	const candidates = [ parts.join( '-' ) ];
	if ( parts.length > 2 ) {
		candidates.push( parts.slice( 0, 2 ).join( '-' ) );
	}
	if ( parts.length > 1 ) {
		candidates.push( parts[ 0 ] );
	}

	for ( const candidate of candidates ) {
		const tag = supportedTag( candidate );
		if ( tag ) {
			return tag;
		}
	}
	return FALLBACK_INTL_LOCALE;
}

/**
 * `toLocaleDateString` with an optional explicit locale.
 *
 * Without `locale` the browser language is used, as before. With it, labels
 * stay on the Gregorian calendar so they match the calendar's date math
 * (e.g. Thai would otherwise show Buddhist-era years).
 *
 * @param {Date}        date     Date to format.
 * @param {string|null} locale   Intl locale tag from resolveIntlLocale(), or
 *                               undefined/null for the browser language.
 * @param {Object}      options  Intl.DateTimeFormat options.
 * @return {string} Formatted label.
 */
export function formatDateLabel( date, locale, options ) {
	if ( ! locale ) {
		return date.toLocaleDateString( undefined, options );
	}
	return date.toLocaleDateString( locale, {
		calendar: 'gregory',
		...options,
	} );
}
