/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ClosedSalesPatternsSection, {
	changedKeys,
	choicesFromResponse,
} from '../ClosedSalesPatternsSection.js';
import { loadClosedSalesPatterns, saveClosedSalesPattern } from '../api.js';

jest.mock( '../api.js' );

// The picker is tested on its own; here a plain select stands in, offering
// "none" (0) and patterns 11 and 12.
jest.mock(
	'../../../blocks/event-signup/closed-sales-pattern-control.js',
	() =>
		function MockPatternControl( {
			label,
			emptyLabel,
			value,
			onChange,
			disabled,
		} ) {
			return (
				<label>
					{ label }
					<select
						value={ String( value || 0 ) }
						disabled={ disabled }
						onChange={ ( event ) =>
							onChange( Number( event.target.value ) )
						}
					>
						<option value="0">{ emptyLabel }</option>
						<option value="11">Waitlist</option>
						<option value="12">Door sale</option>
					</select>
				</label>
			);
		}
);

const RESPONSE = {
	pattern_id: 11,
	languages: [
		{ slug: 'en', name: 'English', pattern_id: 0 },
		{ slug: 'es', name: 'Español', pattern_id: 12 },
	],
};

const flush = () => act( async () => {} );

const renderSection = async ( response = RESPONSE ) => {
	loadClosedSalesPatterns.mockResolvedValue( response );
	render( <ClosedSalesPatternsSection /> );
	await flush();
};

// Notice repeats its text in the a11y live region; read the visible copy.
const notice = ( text ) =>
	screen
		.getAllByText( text )
		.find( ( node ) => ! node.closest( '.a11y-speak-region' ) );

const saveButton = () =>
	screen.getByRole( 'button', { name: 'Save closed sales patterns' } );

const choose = ( label, value ) =>
	fireEvent.change( screen.getByRole( 'combobox', { name: label } ), {
		target: { value: String( value ) },
	} );

describe( 'ClosedSalesPatternsSection', () => {
	beforeEach( () => {
		jest.resetAllMocks();
	} );

	it( 'shows the saved site-wide and language choices with their empty labels', async () => {
		await renderSection();

		const site = screen.getByRole( 'combobox', {
			name: 'Site-wide default',
		} );
		expect( site ).toHaveValue( '11' );
		expect( site.options[ 0 ] ).toHaveTextContent( 'Standard notice' );

		const english = screen.getByRole( 'combobox', {
			name: 'English pages',
		} );
		expect( english ).toHaveValue( '0' );
		expect( english.options[ 0 ] ).toHaveTextContent(
			'Use site-wide default'
		);
		expect(
			screen.getByRole( 'combobox', { name: 'Español pages' } )
		).toHaveValue( '12' );
		expect( saveButton() ).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'shows only the site-wide choice without Polylang languages', async () => {
		await renderSection( { pattern_id: 0, languages: [] } );

		expect( screen.getAllByRole( 'combobox' ) ).toHaveLength( 1 );
	} );

	it( 'submits only the changed choices, clearing with 0', async () => {
		await renderSection();
		saveClosedSalesPattern.mockImplementation( ( key, id ) =>
			Promise.resolve( {
				...RESPONSE,
				languages: RESPONSE.languages.map( ( language ) =>
					language.slug === key
						? { ...language, pattern_id: id }
						: language
				),
			} )
		);

		choose( 'English pages', 11 );
		choose( 'Español pages', 0 );
		expect( screen.getByText( 'You have unsaved changes.' ) ).toBeVisible();

		fireEvent.click( saveButton() );
		await flush();

		expect( saveClosedSalesPattern ).toHaveBeenCalledTimes( 2 );
		expect( saveClosedSalesPattern ).toHaveBeenCalledWith( 'en', 11 );
		expect( saveClosedSalesPattern ).toHaveBeenCalledWith( 'es', 0 );
		expect(
			notice( 'Closed sales patterns saved.' )
		).toBeVisible();
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeVisible();
		expect(
			screen.getByRole( 'combobox', { name: 'Español pages' } )
		).toHaveValue( '0' );
	} );

	it( 'keeps a failed choice for retry and reports it by name', async () => {
		await renderSection();
		saveClosedSalesPattern.mockImplementation( ( key ) =>
			key === 'en'
				? Promise.reject( { message: 'Choose a published pattern.' } )
				: Promise.resolve( { ...RESPONSE, pattern_id: 0 } )
		);

		choose( 'Site-wide default', 0 );
		choose( 'English pages', 12 );
		fireEvent.click( saveButton() );
		await flush();

		expect(
			notice( 'English: Choose a published pattern.' )
		).toBeVisible();
		expect(
			screen.queryByText( 'Closed sales patterns saved.' )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'combobox', { name: 'English pages' } )
		).toHaveValue( '12' );
		expect(
			screen.getByRole( 'combobox', { name: 'Site-wide default' } )
		).toHaveValue( '0' );

		// Retry sends only the failed choice.
		saveClosedSalesPattern.mockReset();
		saveClosedSalesPattern.mockResolvedValue( {
			pattern_id: 0,
			languages: [ { slug: 'en', name: 'English', pattern_id: 12 } ],
		} );
		fireEvent.click( saveButton() );
		await flush();

		expect( saveClosedSalesPattern ).toHaveBeenCalledTimes( 1 );
		expect( saveClosedSalesPattern ).toHaveBeenCalledWith( 'en', 12 );
		expect(
			screen.queryByText( 'English: Choose a published pattern.' )
		).not.toBeInTheDocument();
	} );

	it( 'reports a load failure', async () => {
		loadClosedSalesPatterns.mockRejectedValue( { message: 'Forbidden.' } );
		render( <ClosedSalesPatternsSection /> );
		await flush();

		expect( notice( 'Forbidden.' ) ).toBeVisible();
	} );

	describe( 'helpers', () => {
		it( 'reads choices by key and finds changed ones', () => {
			const saved = choicesFromResponse( RESPONSE );
			expect( saved ).toEqual( { '': 11, en: 0, es: 12 } );
			expect(
				changedKeys( { ...saved, en: 12, es: 12 }, saved )
			).toEqual( [ 'en' ] );
		} );
	} );
} );
