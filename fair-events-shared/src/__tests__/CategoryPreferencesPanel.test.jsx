/**
 * @jest-environment jsdom
 *
 * Component tests for the category preferences panel shared by the Fair
 * Audience and Fair Form mailing signup blocks (#2761).
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent, act } from '@testing-library/react';

const mockStore = { records: null, resolving: false };

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ), {
	virtual: true,
} );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useSelect: ( callback ) =>
		callback( () => ( {
			getEntityRecords: () => mockStore.records,
			isResolving: () => mockStore.resolving,
		} ) ),
} ) );

import CategoryPreferencesPanel, {
	toggleCategoryId,
	preselectableCategories,
} from '../CategoryPreferencesPanel.js';

const CATEGORIES = [
	{ id: 1, name: 'Concerts' },
	{ id: 2, name: 'Workshops' },
	{ id: 3, name: 'Talks' },
];

function renderPanel( attributes, labels ) {
	const setAttributes = jest.fn();
	render(
		<CategoryPreferencesPanel
			attributes={ {
				showCategories: true,
				categoryIds: [],
				preselectedCategoryIds: [],
				...attributes,
			} }
			setAttributes={ setAttributes }
			labels={ labels }
		/>
	);
	return setAttributes;
}

function fieldset( name ) {
	return screen.getByText( name ).closest( 'fieldset' );
}

describe( 'CategoryPreferencesPanel', () => {
	beforeEach( () => {
		mockStore.records = CATEGORIES;
		mockStore.resolving = false;
	} );

	it( 'shows only the toggle while categories are hidden', () => {
		const setAttributes = renderPanel( { showCategories: false } );

		expect(
			screen.queryByText( 'Available categories' )
		).not.toBeInTheDocument();

		act( () => {
			fireEvent.click(
				screen.getByLabelText( 'Show category preferences' )
			);
		} );
		expect( setAttributes ).toHaveBeenCalledWith( {
			showCategories: true,
		} );
	} );

	it( 'shows a spinner while categories load', () => {
		mockStore.records = null;
		mockStore.resolving = true;
		const { container } = render(
			<CategoryPreferencesPanel
				attributes={ {
					showCategories: true,
					categoryIds: [],
					preselectedCategoryIds: [],
				} }
				setAttributes={ jest.fn() }
			/>
		);

		expect(
			container.querySelector( '.components-spinner' )
		).toBeInTheDocument();
		expect(
			screen.queryByText( 'Available categories' )
		).not.toBeInTheDocument();
	} );

	it( 'offers every category for preselection when no filter is set', () => {
		renderPanel();

		const preselected = fieldset( 'Preselected categories' );
		expect( preselected ).toHaveTextContent( 'Concerts' );
		expect( preselected ).toHaveTextContent( 'Workshops' );
		expect( preselected ).toHaveTextContent( 'Talks' );
	} );

	it( 'limits preselection to the offered categories and toggles each list', () => {
		const setAttributes = renderPanel( {
			categoryIds: [ 2, 3 ],
			preselectedCategoryIds: [ 3 ],
		} );

		const preselected = fieldset( 'Preselected categories' );
		expect( preselected ).not.toHaveTextContent( 'Concerts' );

		const checkboxes = preselected.querySelectorAll(
			'input[type="checkbox"]'
		);
		expect( checkboxes ).toHaveLength( 2 );
		expect( checkboxes[ 1 ] ).toBeChecked();

		act( () => {
			fireEvent.click( checkboxes[ 0 ] );
		} );
		expect( setAttributes ).toHaveBeenLastCalledWith( {
			preselectedCategoryIds: [ 3, 2 ],
		} );

		const available = fieldset( 'Available categories' ).querySelectorAll(
			'input[type="checkbox"]'
		);
		act( () => {
			fireEvent.click( available[ 1 ] );
		} );
		expect( setAttributes ).toHaveBeenLastCalledWith( {
			categoryIds: [ 3 ],
		} );
	} );

	it( 'uses the labels its caller supplies', () => {
		renderPanel( {}, { title: 'Preferencias', available: 'Disponibles' } );

		expect( screen.getByText( 'Preferencias' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Disponibles' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Preselected categories' )
		).toBeInTheDocument();
	} );
} );

describe( 'category list helpers', () => {
	it( 'toggles an ID in a list', () => {
		expect( toggleCategoryId( [ 1, 2 ], 2 ) ).toEqual( [ 1 ] );
		expect( toggleCategoryId( [ 1 ], 2 ) ).toEqual( [ 1, 2 ] );
	} );

	it( 'returns the offered categories, or all without a filter', () => {
		expect( preselectableCategories( CATEGORIES, [] ) ).toBe( CATEGORIES );
		expect( preselectableCategories( CATEGORIES, [ 1 ] ) ).toEqual( [
			CATEGORIES[ 0 ],
		] );
	} );
} );
