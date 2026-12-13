/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';

const mockUseSelect = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( ...args ) => mockUseSelect( ...args ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	SelectControl: ( { label, value, options, onChange, help, disabled } ) => (
		<label>
			{ label }
			<select
				value={ value }
				disabled={ disabled }
				onChange={ ( e ) => onChange( e.target.value ) }
			>
				{ options.map( ( option ) => (
					<option key={ option.value } value={ option.value }>
						{ option.label }
					</option>
				) ) }
			</select>
			<span>{ help }</span>
		</label>
	),
	Notice: ( { children } ) => <div role="note">{ children }</div>,
} ) );

import ClosedSalesPatternControl, {
	isEligibleClosedSalesPattern,
} from '../closed-sales-pattern-control.js';

const pattern = ( id, title, overrides = {} ) => ( {
	id,
	status: 'publish',
	password: '',
	title: { raw: title, rendered: title },
	content: { raw: '<!-- wp:paragraph --><p>x</p><!-- /wp:paragraph -->' },
	wp_pattern_sync_status: '',
	...overrides,
} );

const renderControl = ( {
	value = 0,
	onChange = () => {},
	patterns = [],
	isResolved = true,
} = {} ) => {
	const getEntityRecords = jest.fn( () => ( isResolved ? patterns : null ) );
	mockUseSelect.mockImplementation( ( callback ) =>
		callback( () => ( {
			getEntityRecords,
			hasFinishedResolution: () => isResolved,
		} ) )
	);
	render(
		<ClosedSalesPatternControl value={ value } onChange={ onChange } />
	);
	return { getEntityRecords };
};

const optionLabels = () =>
	Array.from( screen.getByRole( 'combobox' ).options ).map(
		( option ) => option.textContent
	);

describe( 'ClosedSalesPatternControl', () => {
	it( 'requests published patterns and offers them after the defaults choice', () => {
		const { getEntityRecords } = renderControl( {
			patterns: [ pattern( 11, 'Waitlist' ), pattern( 12, 'Door sale' ) ],
		} );

		expect( getEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'wp_block',
			expect.objectContaining( { status: 'publish', per_page: -1 } )
		);
		expect( optionLabels() ).toEqual( [
			'Use defaults',
			'Waitlist',
			'Door sale',
		] );
		expect( screen.getByRole( 'combobox' ) ).toHaveValue( '0' );
	} );

	it( 'leaves out unsynced and password-protected patterns', () => {
		renderControl( {
			patterns: [
				pattern( 11, 'Synced' ),
				pattern( 12, 'Unsynced', {
					wp_pattern_sync_status: 'unsynced',
				} ),
				pattern( 13, 'Unsynced via meta', {
					wp_pattern_sync_status: undefined,
					meta: { wp_pattern_sync_status: 'unsynced' },
				} ),
				pattern( 14, 'Protected', { password: 'secret' } ),
			],
		} );

		expect( optionLabels() ).toEqual( [ 'Use defaults', 'Synced' ] );
	} );

	it( 'selects, switches and clears a pattern as an integer ID', () => {
		const onChange = jest.fn();
		renderControl( {
			value: 11,
			onChange,
			patterns: [ pattern( 11, 'A' ), pattern( 12, 'B' ) ],
		} );
		const select = screen.getByRole( 'combobox' );
		expect( select ).toHaveValue( '11' );

		fireEvent.change( select, { target: { value: '12' } } );
		expect( onChange ).toHaveBeenLastCalledWith( 12 );

		fireEvent.change( select, { target: { value: '0' } } );
		expect( onChange ).toHaveBeenLastCalledWith( 0 );
	} );

	it( 'keeps an unavailable saved choice visible with a warning', () => {
		renderControl( { value: 99, patterns: [ pattern( 11, 'A' ) ] } );

		expect( screen.getByRole( 'combobox' ) ).toHaveValue( '99' );
		expect( optionLabels() ).toContain( 'Unavailable pattern (#99)' );
		expect( screen.getByRole( 'note' ) ).toHaveTextContent(
			'The selected pattern is no longer available, so visitors see the default from Settings'
		);
	} );

	it( 'uses the caller’s empty choice, label and unavailable message', () => {
		const getEntityRecords = jest.fn( () => [ pattern( 11, 'A' ) ] );
		mockUseSelect.mockImplementation( ( callback ) =>
			callback( () => ( {
				getEntityRecords,
				hasFinishedResolution: () => true,
			} ) )
		);
		render(
			<ClosedSalesPatternControl
				value={ 99 }
				onChange={ () => {} }
				label="Español pages"
				emptyLabel="Use site-wide default"
				unavailableMessage="Español pages use the site-wide default."
				disabled
			/>
		);

		expect( screen.getByText( 'Español pages' ) ).toBeInTheDocument();
		expect( optionLabels()[ 0 ] ).toBe( 'Use site-wide default' );
		expect( screen.getByRole( 'note' ) ).toHaveTextContent(
			'Español pages use the site-wide default.'
		);
		expect( screen.getByRole( 'combobox' ) ).toBeDisabled();
	} );

	it( 'does not flag the saved choice while patterns are still loading', () => {
		renderControl( { value: 11, isResolved: false } );

		expect( screen.getByRole( 'combobox' ) ).toHaveValue( '11' );
		expect( optionLabels() ).toContain( 'Pattern #11' );
		expect( screen.queryByRole( 'note' ) ).not.toBeInTheDocument();
	} );

	it( 'falls back to the ID for an untitled pattern', () => {
		renderControl( { patterns: [ pattern( 15, '' ) ] } );

		expect( optionLabels() ).toContain( 'Untitled pattern (#15)' );
	} );

	describe( 'isEligibleClosedSalesPattern', () => {
		it( 'rejects drafts and protected content', () => {
			expect(
				isEligibleClosedSalesPattern(
					pattern( 1, 'x', { status: 'draft' } )
				)
			).toBe( false );
			expect(
				isEligibleClosedSalesPattern(
					pattern( 1, 'x', {
						content: { protected: true },
					} )
				)
			).toBe( false );
			expect( isEligibleClosedSalesPattern( pattern( 1, 'x' ) ) ).toBe(
				true
			);
		} );
	} );
} );
