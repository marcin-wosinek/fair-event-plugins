/**
 * Tests for resolveIntlLocale/formatDateLabel (#2523): WordPress locale IDs
 * become browser locale tags, with graceful fallbacks.
 */
import {
	resolveIntlLocale,
	formatDateLabel,
	FALLBACK_INTL_LOCALE,
} from '../intlLocale.js';
import { getWeekdayLabels } from '../calendarUtils.js';
import { formatMonthLabel } from '../dateTime.js';

describe( 'resolveIntlLocale', () => {
	it.each( [
		[ 'es_ES', 'es-ES' ],
		[ 'en_US', 'en-US' ],
		[ 'pl_PL', 'pl-PL' ],
		[ 'de_DE_formal', 'de-DE' ],
		[ 'de_CH_informal', 'de-CH' ],
		[ 'pt_PT_ao90', 'pt-PT' ],
		[ 'es', 'es' ],
	] )( 'maps %s to %s', ( wpLocale, expected ) => {
		expect( resolveIntlLocale( wpLocale ) ).toBe( expected );
	} );

	it.each( [ undefined, null, '', '_', 'xx_YY', 'not a locale!', 42 ] )(
		'falls back to en-US for %p without throwing',
		( wpLocale ) => {
			expect( resolveIntlLocale( wpLocale ) ).toBe(
				FALLBACK_INTL_LOCALE
			);
		}
	);
} );

describe( 'formatDateLabel', () => {
	it( 'keeps the Gregorian calendar for an explicit locale', () => {
		expect(
			formatDateLabel( new Date( 2026, 10, 1 ), 'th', {
				year: 'numeric',
			} )
		).toContain( '2026' );
	} );

	it( 'uses the browser language without a locale', () => {
		const date = new Date( 2026, 10, 1 );
		expect( formatDateLabel( date, undefined, { month: 'long' } ) ).toBe(
			date.toLocaleDateString( undefined, { month: 'long' } )
		);
	} );
} );

describe( 'calendar labels with an explicit locale', () => {
	it( 'formats the month title in Spanish and English', () => {
		const date = new Date( 2026, 10, 1 );
		expect( formatMonthLabel( date, 'es-ES' ) ).toBe( 'noviembre de 2026' );
		expect( formatMonthLabel( date, 'en-US' ) ).toBe( 'November 2026' );
	} );

	it( 'orders Spanish weekdays Monday first', () => {
		expect( getWeekdayLabels( 1, { locale: 'es-ES' } ) ).toEqual( [
			'lun',
			'mar',
			'mié',
			'jue',
			'vie',
			'sáb',
			'dom',
		] );
	} );

	it( 'orders English weekdays Sunday first', () => {
		expect( getWeekdayLabels( 0, { locale: 'en-US' } ) ).toEqual( [
			'Sun',
			'Mon',
			'Tue',
			'Wed',
			'Thu',
			'Fri',
			'Sat',
		] );
	} );

	it( 'renders readable German names for de_DE_formal', () => {
		const locale = resolveIntlLocale( 'de_DE_formal' );
		expect( formatMonthLabel( new Date( 2026, 10, 1 ), locale ) ).toBe(
			'November 2026'
		);
		expect( getWeekdayLabels( 1, { locale } )[ 0 ] ).toBe( 'Mo' );
	} );
} );
