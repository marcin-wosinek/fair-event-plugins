/**
 * @jest-environment jsdom
 *
 * Tests for the marketing occasion page model (#2719): load phases, copy
 * outcomes per asset, and the authenticated image path.
 */
import {
	FAILED,
	LOADING,
	READY,
	imagePath,
	initialState,
	reducer,
} from '../model.js';

describe( 'reducer', () => {
	it( 'starts loading and then shows the occasion', () => {
		const state = initialState();
		expect( state.phase ).toBe( LOADING );
		const loaded = reducer( state, {
			type: 'loaded',
			occasion: { id: 1, assets: [] },
		} );
		expect( loaded.phase ).toBe( READY );
		expect( loaded.occasion.id ).toBe( 1 );
	} );

	it( 'keeps the server message when loading fails', () => {
		const failed = reducer( initialState(), {
			type: 'failed',
			message: 'No access',
		} );
		expect( failed.phase ).toBe( FAILED );
		expect( failed.error ).toBe( 'No access' );
	} );

	it( 'records a copy result per asset', () => {
		const next = reducer(
			reducer( initialState(), {
				type: 'copied',
				assetId: 1,
				result: 'ok',
			} ),
			{ type: 'copied', assetId: 2, result: 'error' }
		);
		expect( next.copied ).toEqual( { 1: 'ok', 2: 'error' } );
	} );
} );

describe( 'imagePath', () => {
	it( 'uses the occasion-scoped authenticated route', () => {
		expect( imagePath( 4, 9 ) ).toBe(
			'/fair-events/v1/marketing-occasions/4/assets/9/image'
		);
		expect( imagePath( 4, 9, true ) ).toBe(
			'/fair-events/v1/marketing-occasions/4/assets/9/image?download=1'
		);
	} );
} );
