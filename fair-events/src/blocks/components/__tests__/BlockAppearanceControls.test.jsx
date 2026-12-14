/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import BlockCategorySelector from '../BlockCategorySelector.js';
import BlockColorSettings, {
	DEFAULT_BLOCK_COLORS,
} from '../BlockColorSettings.js';

jest.mock( '@wordpress/api-fetch' );

let colorPanelProps;
jest.mock( '@wordpress/block-editor', () => ( {
	PanelColorSettings: ( props ) => {
		colorPanelProps = props;
		return <div data-testid="color-panel">{ props.children }</div>;
	},
} ) );

const colorAttributes = {
	backgroundColor: '#123456',
	textColor: '#abcdef',
	headerBackgroundColor: 'secondary',
};

describe( 'BlockColorSettings', () => {
	beforeEach( () => {
		colorPanelProps = null;
	} );

	it( 'shows the block colors in the order editors know', () => {
		render(
			<BlockColorSettings
				attributes={ colorAttributes }
				setAttributes={ jest.fn() }
			/>
		);

		expect( colorPanelProps.title ).toBe( 'Colors' );
		expect(
			colorPanelProps.colorSettings.map( ( { label, value } ) => [
				label,
				value,
			] )
		).toEqual( [
			[ 'Event Background', '#123456' ],
			[ 'Event Text', '#abcdef' ],
			[ 'Header Background', 'secondary' ],
		] );
	} );

	it( 'stores a chosen color on the attribute it belongs to', () => {
		const setAttributes = jest.fn();
		render(
			<BlockColorSettings
				attributes={ colorAttributes }
				setAttributes={ setAttributes }
			/>
		);

		colorPanelProps.colorSettings[ 1 ].onChange( '#000000' );

		expect( setAttributes ).toHaveBeenCalledWith( {
			textColor: '#000000',
		} );
	} );

	it( 'restores each default when a color is cleared', () => {
		const setAttributes = jest.fn();
		render(
			<BlockColorSettings
				attributes={ colorAttributes }
				setAttributes={ setAttributes }
			/>
		);

		colorPanelProps.colorSettings.forEach( ( setting ) =>
			setting.onChange( undefined )
		);

		expect( setAttributes.mock.calls ).toEqual( [
			[ { backgroundColor: 'primary' } ],
			[ { textColor: '#ffffff' } ],
			[ { headerBackgroundColor: '#f9f9f9' } ],
		] );
		expect( DEFAULT_BLOCK_COLORS ).toEqual( {
			backgroundColor: 'primary',
			textColor: '#ffffff',
			headerBackgroundColor: '#f9f9f9',
		} );
	} );

	it( 'renders extra content below the colors', () => {
		render(
			<BlockColorSettings
				attributes={ colorAttributes }
				setAttributes={ jest.fn() }
			>
				<p>Draft note</p>
			</BlockColorSettings>
		);

		expect( screen.getByTestId( 'color-panel' ) ).toHaveTextContent(
			'Draft note'
		);
	} );
} );

describe( 'BlockCategorySelector', () => {
	it( 'binds the selection to the block categories attribute', async () => {
		apiFetch.mockResolvedValue( [
			{ id: 4, name: 'Concerts', slug: 'concerts' },
			{ id: 7, name: 'Workshops', slug: 'workshops' },
		] );
		const setAttributes = jest.fn();

		render(
			<BlockCategorySelector
				attributes={ { categories: [ 4 ] } }
				setAttributes={ setAttributes }
			/>
		);

		expect( await screen.findByLabelText( 'Concerts' ) ).toBeChecked();
		expect( screen.getByLabelText( 'Workshops' ) ).not.toBeChecked();

		fireEvent.click( screen.getByLabelText( 'Workshops' ) );

		expect( setAttributes ).toHaveBeenCalledWith( {
			categories: [ 4, 7 ],
		} );
	} );
} );
