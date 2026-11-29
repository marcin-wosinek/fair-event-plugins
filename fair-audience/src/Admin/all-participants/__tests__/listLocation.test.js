/**
 * The All Participants search and filters round-trip through the list URL
 * (#2466).
 */
import { parseListLocation, listLocationUrl } from '../listLocation.js';

const location = ( search, hash = '' ) => ( {
	pathname: '/wp-admin/admin.php',
	search,
	hash,
} );

describe( 'parseListLocation', () => {
	it( 'opens the plain list with the defaults', () => {
		expect( parseListLocation( '?page=fair-audience' ) ).toEqual( {
			search: '',
			filters: [],
		} );
	} );

	it( 'reads the exact search, including an email address with a plus', () => {
		const url = listLocationUrl(
			{ search: 'ana+list@example.com', filters: [] },
			location( '?page=fair-audience' )
		);
		expect( parseListLocation( url.split( '?' )[ 1 ] ).search ).toBe(
			'ana+list@example.com'
		);
	} );

	it( 'turns supported filter values into DataViews filters', () => {
		expect(
			parseListLocation(
				'?page=fair-audience&email_profile=marketing&status=confirmed'
			).filters
		).toEqual( [
			{ field: 'email_profile', operator: 'is', value: 'marketing' },
			{ field: 'status', operator: 'is', value: 'confirmed' },
		] );
	} );

	it( 'ignores unsupported filter values', () => {
		expect(
			parseListLocation( '?email_profile=everyone&status=deleted' )
				.filters
		).toEqual( [] );
	} );
} );

describe( 'listLocationUrl', () => {
	it( 'keeps other parameters and the fragment', () => {
		expect(
			listLocationUrl(
				{
					search: 'Ana',
					filters: [
						{ field: 'status', operator: 'is', value: 'pending' },
					],
				},
				location( '?page=fair-audience&other=1', '#top' )
			)
		).toBe(
			'/wp-admin/admin.php?page=fair-audience&other=1&search=Ana&status=pending#top'
		);
	} );

	it( 'removes cleared search and filters', () => {
		expect(
			listLocationUrl(
				{ search: '', filters: [] },
				location(
					'?page=fair-audience&search=Ana&email_profile=declined'
				)
			)
		).toBe( '/wp-admin/admin.php?page=fair-audience' );
	} );

	it( 'stores only supported filters', () => {
		expect(
			listLocationUrl(
				{
					search: '',
					filters: [
						{ field: 'groups', operator: 'is', value: '3' },
						{
							field: 'status',
							operator: 'isNot',
							value: 'pending',
						},
					],
				},
				location( '?page=fair-audience' )
			)
		).toBe( '/wp-admin/admin.php?page=fair-audience' );
	} );
} );
