import {
	serializeALaCarta,
	withALaCartaDraft,
	withoutALaCartaDraft,
	offeredCount,
} from '../a-la-carta.js';

const response = {
	ticket_type_activities: [
		{ ticket_type_id: 7, ticket_option_id: 31 },
		{ ticket_type_id: 7, ticket_option_id: 32 },
	],
	activity_prices: [
		{
			ticket_type_id: 7,
			ticket_option_id: 31,
			sale_period_id: 5,
			price: 15,
		},
		{
			ticket_type_id: 7,
			ticket_option_id: 32,
			sale_period_id: 5,
			price: 0,
		},
	],
};

describe( 'A la carta draft', () => {
	it( 'keeps stored zero and leaves a missing price blank when reopened', () => {
		const [ type ] = withALaCartaDraft(
			[ { id: 7, kind: 'a_la_carta' } ],
			response,
			{ 31: 'option-a', 32: 'option-b' }
		);
		expect( type.offered_keys ).toEqual( [ 'option-a', 'option-b' ] );
		expect( type.activity_prices_map ).toEqual( {
			'option-a|5': '15',
			'option-b|5': '0',
		} );
		expect( type.activity_prices_map[ 'option-a|6' ] ).toBeUndefined();
	} );

	it( 'does not add a draft to a standard ticket', () => {
		const [ type ] = withALaCartaDraft(
			[ { id: 8, kind: 'standard' } ],
			response,
			{}
		);
		expect( type.offered_keys ).toBeUndefined();
	} );

	it( 'saves a price and an explicit zero, and skips a blank price', () => {
		const types = [
			{ kind: 'standard' },
			{
				kind: 'a_la_carta',
				offered_keys: [ 'a', 'b' ],
				activity_prices_map: { 'a|5': '15', 'a|6': '', 'b|5': '0' },
			},
		];
		const rows = serializeALaCarta(
			types,
			[ { client_key: 'a' }, { client_key: 'b' }, { client_key: 'c' } ],
			[ { id: 5 }, { id: 6 } ]
		);
		expect( rows.ticket_type_activities ).toEqual( [
			{ ticket_type_index: 1, option_index: 0 },
			{ ticket_type_index: 1, option_index: 1 },
		] );
		expect( rows.activity_prices ).toEqual( [
			{
				ticket_type_index: 1,
				option_index: 0,
				sale_period_index: 0,
				price: 15,
			},
			{
				ticket_type_index: 1,
				option_index: 1,
				sale_period_index: 0,
				price: 0,
			},
		] );
	} );

	it( 'drops activities that were removed and prices of unsaved periods by position', () => {
		const types = [
			{
				kind: 'a_la_carta',
				offered_keys: [ 'gone', 'a' ],
				activity_prices_map: { 'a|new-0': '4', 'gone|new-0': '9' },
			},
		];
		const rows = serializeALaCarta(
			types,
			[ { client_key: 'a' } ],
			[ {} ]
		);
		expect( rows.ticket_type_activities ).toHaveLength( 1 );
		expect( rows.activity_prices ).toEqual( [
			{
				ticket_type_index: 0,
				option_index: 0,
				sale_period_index: 0,
				price: 4,
			},
		] );
		expect( offeredCount( types[ 0 ], [ { client_key: 'a' } ] ) ).toBe( 1 );
	} );

	it( 'strips draft fields before sending a ticket', () => {
		expect(
			withoutALaCartaDraft( {
				id: 1,
				offered_keys: [],
				activity_prices_map: {},
			} )
		).toEqual( { id: 1 } );
	} );
} );
