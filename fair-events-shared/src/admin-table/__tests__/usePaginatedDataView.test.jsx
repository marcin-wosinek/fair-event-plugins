/**
 * @jest-environment jsdom
 *
 * Shared server-paginated DataViews request lifecycle (#2763): query
 * serialization, caller filters, and X-WP-Total / X-WP-TotalPages parsing.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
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

describe( 'refresh (#2794)', () => {
	const deferred = () => {
		let resolve;
		const promise = new Promise( ( res ) => {
			resolve = res;
		} );
		return { promise, resolve };
	};
	const totals = ( items, pages ) => ( {
		'x-wp-total': String( items ),
		'x-wp-totalpages': String( pages ),
	} );
	const renderList = async ( props ) => {
		const utils = renderHook(
			( options ) =>
				usePaginatedDataView( {
					path: '/example/v1/items',
					...options,
				} ),
			{ initialProps: props }
		);
		await waitFor( () =>
			expect( utils.result.current.isLoading ).toBe( false )
		);
		return utils;
	};

	it( 'repeats the current query and replaces rows and totals', async () => {
		apiFetch.mockResolvedValueOnce(
			response( [ { id: 1 }, { id: 2 } ], totals( 2, 1 ) )
		);
		const { result } = await renderList( {
			view: { search: 'jam', page: 1 },
		} );

		apiFetch.mockResolvedValueOnce(
			response( [ { id: 2 } ], totals( 1, 1 ) )
		);
		let refreshed;
		await act( async () => {
			refreshed = await result.current.refresh();
		} );

		expect( refreshed ).toBe( true );
		expect( apiFetch.mock.calls[ 1 ] ).toEqual( apiFetch.mock.calls[ 0 ] );
		expect( result.current.items ).toEqual( [ { id: 2 } ] );
		expect( result.current.paginationInfo.totalItems ).toBe( 1 );
	} );

	it( 'reports a failed refresh and keeps the rows', async () => {
		apiFetch.mockResolvedValueOnce(
			response( [ { id: 1 } ], totals( 1, 1 ) )
		);
		const { result } = await renderList( { view: { page: 1 } } );

		const failure = new Error( 'Network down' );
		const logged = jest
			.spyOn( console, 'error' )
			.mockImplementation( () => {} );
		apiFetch.mockRejectedValueOnce( failure );
		let refreshed;
		await act( async () => {
			refreshed = await result.current.refresh();
		} );

		expect( refreshed ).toBe( false );
		expect( result.current.items ).toEqual( [ { id: 1 } ] );
		expect( result.current.isLoading ).toBe( false );
		expect( logged ).toHaveBeenCalledWith( 'Error loading list:', failure );
		logged.mockRestore();
	} );

	it.each( [
		[ 2, 2 ],
		[ 0, 1 ],
	] )(
		'reports the last page when %i pages are left',
		async ( pages, expectedPage ) => {
			const onPageOutOfRange = jest.fn();
			apiFetch.mockResolvedValueOnce(
				response( [ { id: 1 } ], totals( 21, 3 ) )
			);
			const { result } = await renderList( {
				view: { page: 3 },
				onPageOutOfRange,
			} );

			apiFetch.mockResolvedValueOnce(
				response( [], totals( pages * 10, pages ) )
			);
			await act( async () => {
				await result.current.refresh();
			} );

			expect( onPageOutOfRange ).toHaveBeenCalledWith( expectedPage );
			// The empty page is never shown.
			expect( result.current.items ).toEqual( [ { id: 1 } ] );
			expect( result.current.isLoading ).toBe( true );
		}
	);

	it( 'ignores a response overtaken by a newer query', async () => {
		apiFetch.mockResolvedValueOnce( response( [], totals( 0, 0 ) ) );
		const { result, rerender } = await renderList( { view: { page: 1 } } );

		const slow = deferred();
		apiFetch.mockReturnValueOnce( slow.promise );
		act( () => {
			result.current.refresh();
		} );
		apiFetch.mockResolvedValueOnce(
			response( [ { id: 9 } ], totals( 1, 1 ) )
		);
		rerender( { view: { search: 'new', page: 1 } } );
		await waitFor( () =>
			expect( result.current.items ).toEqual( [ { id: 9 } ] )
		);

		await act( async () => {
			slow.resolve( response( [ { id: 1 } ], totals( 1, 1 ) ) );
		} );
		expect( result.current.items ).toEqual( [ { id: 9 } ] );
	} );
} );
