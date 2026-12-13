/**
 * @jest-environment jsdom
 *
 * Shared server-paginated DataViews request lifecycle (#2763): query
 * serialization, caller filters, and X-WP-Total / X-WP-TotalPages parsing.
 */
import { renderHook, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import usePaginatedDataView, {
	buildDataViewQuery,
} from '../usePaginatedDataView.js';

jest.mock( '@wordpress/api-fetch' );

function response( data, headers = {} ) {
	return {
		headers: { get: ( name ) => headers[ name.toLowerCase() ] ?? null },
		json: () => Promise.resolve( data ),
	};
}

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'buildDataViewQuery', () => {
	it( 'omits empty values and falls back to a descending order', () => {
		expect(
			buildDataViewQuery( {
				search: '',
				sort: { field: 'title' },
				perPage: 10,
				page: 3,
			} )
		).toBe( 'orderby=title&order=desc&per_page=10&page=3' );
		expect( buildDataViewQuery( {} ) ).toBe( '' );
	} );

	it( 'lets the caller append filter parameters after the shared ones', () => {
		const appendFilters = ( params, view ) =>
			params.append( 'venue_id', view.filters[ 0 ].value );

		expect(
			buildDataViewQuery(
				{ search: 'jazz', page: 1, filters: [ { value: 'none' } ] },
				appendFilters
			)
		).toBe( 'search=jazz&page=1&venue_id=none' );
	} );
} );

describe( 'usePaginatedDataView', () => {
	it( 'fetches the unparsed response and reads header totals', async () => {
		apiFetch.mockResolvedValue(
			response( [ { id: 1 } ], {
				'x-wp-total': '41',
				'x-wp-totalpages': '5',
			} )
		);

		const { result } = renderHook( () =>
			usePaginatedDataView( {
				path: '/example/v1/items',
				view: { perPage: 10, page: 1 },
			} )
		);

		expect( result.current.isLoading ).toBe( true );
		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/example/v1/items?per_page=10&page=1',
			parse: false,
		} );
		expect( result.current.items ).toEqual( [ { id: 1 } ] );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 41,
			totalPages: 5,
		} );
		expect( result.current.queryArgs ).toBe( 'per_page=10&page=1' );
	} );

	it( 'keeps explicit zero totals', async () => {
		apiFetch.mockResolvedValue(
			response( [], { 'x-wp-total': '0', 'x-wp-totalpages': '0' } )
		);

		const { result } = renderHook( () =>
			usePaginatedDataView( { path: '/example/v1/items', view: {} } )
		);

		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/example/v1/items',
			parse: false,
		} );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 0,
			totalPages: 0,
		} );
	} );

	it( 'defaults missing headers to zero items and one page', async () => {
		apiFetch.mockResolvedValue( response( [ { id: 2 } ] ) );

		const { result } = renderHook( () =>
			usePaginatedDataView( { path: '/example/v1/items', view: {} } )
		);

		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 0,
			totalPages: 1,
		} );
	} );
} );
