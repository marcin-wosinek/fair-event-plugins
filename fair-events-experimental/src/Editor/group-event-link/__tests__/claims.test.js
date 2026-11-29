import {
	ATTRIBUTE,
	collectLinkedGroups,
	linkKey,
	readLink,
	reconcileClaims,
	sameClaims,
} from '../claims.js';

const group = ( clientId, link = null, innerBlocks = [] ) => ( {
	clientId,
	name: 'core/group',
	attributes: link ? { [ ATTRIBUTE ]: link } : {},
	innerBlocks,
} );
const paragraph = ( clientId ) => ( {
	clientId,
	name: 'core/paragraph',
	attributes: {},
	innerBlocks: [],
} );

const workshop = { eventId: 7, type: 'schedule', id: 3 };
const member = { eventId: 7, type: 'team', id: 3 };
const fresh = { claims: {}, knownIds: new Set() };

describe( 'readLink', () => {
	it( 'accepts a complete link and rejects malformed ones', () => {
		expect( readLink( { eventId: '7', type: 'team', id: 3 } ) ).toEqual(
			member
		);
		expect( readLink( undefined ) ).toBeNull();
		expect( readLink( { eventId: 7, type: 'other', id: 3 } ) ).toBeNull();
		expect( readLink( { eventId: 7, type: 'team', id: 0 } ) ).toBeNull();
		expect( readLink( { type: 'team', id: 3 } ) ).toBeNull();
	} );
} );

describe( 'linkKey', () => {
	it( 'keeps equal IDs of different types and events distinct', () => {
		expect( linkKey( workshop ) ).not.toBe( linkKey( member ) );
		expect( linkKey( workshop ) ).not.toBe(
			linkKey( { ...workshop, eventId: 8 } )
		);
	} );
} );

describe( 'collectLinkedGroups', () => {
	it( 'walks nested Groups in document order', () => {
		const tree = [
			group( 'a', workshop ),
			group( 'b', null, [ paragraph( 'p' ), group( 'c', member ) ] ),
		];
		expect( collectLinkedGroups( tree ) ).toEqual( {
			allIds: [ 'a', 'b', 'p', 'c' ],
			groups: [
				{ clientId: 'a', key: linkKey( workshop ) },
				{ clientId: 'c', key: linkKey( member ) },
			],
		} );
	} );
} );

describe( 'reconcileClaims', () => {
	it( 'keeps duplicates found on load and flags them without clearing', () => {
		const tree = [
			group( 'a', workshop ),
			group( 'b', null, [ group( 'c', workshop ) ] ),
		];
		const next = reconcileClaims( fresh, tree );
		expect( next.claims ).toEqual( { [ linkKey( workshop ) ]: 'a' } );
		expect( next.toClear ).toEqual( [] );
	} );

	it( 'clears a duplicated copy and keeps the original', () => {
		const loaded = reconcileClaims( fresh, [ group( 'a', workshop ) ] );
		const next = reconcileClaims( loaded, [
			group( 'a', workshop ),
			group( 'copy', workshop ),
		] );
		expect( next.claims ).toEqual( { [ linkKey( workshop ) ]: 'a' } );
		expect( next.toClear ).toEqual( [ 'copy' ] );
	} );

	it( 'keeps the original even when the copy lands first', () => {
		const loaded = reconcileClaims( fresh, [
			paragraph( 'p' ),
			group( 'a', workshop ),
		] );
		const next = reconcileClaims( loaded, [
			group( 'copy', workshop ),
			paragraph( 'p' ),
			group( 'a', workshop ),
		] );
		expect( next.claims[ linkKey( workshop ) ] ).toBe( 'a' );
		expect( next.toClear ).toEqual( [ 'copy' ] );
	} );

	it( 'lets a new Group claim a free target', () => {
		const loaded = reconcileClaims( fresh, [ group( 'a', workshop ) ] );
		const next = reconcileClaims( loaded, [
			group( 'a', workshop ),
			group( 'n', member ),
		] );
		expect( next.toClear ).toEqual( [] );
		expect( next.claims[ linkKey( member ) ] ).toBe( 'n' );
	} );

	it( 'frees a target once its link is removed or changed', () => {
		const loaded = reconcileClaims( fresh, [
			group( 'a', workshop ),
			group( 'b' ),
		] );
		const cleared = reconcileClaims( loaded, [
			group( 'a' ),
			group( 'b' ),
		] );
		expect( cleared.claims ).toEqual( {} );
		const changed = reconcileClaims( loaded, [
			group( 'a', member ),
			group( 'b' ),
		] );
		expect( changed.claims ).toEqual( { [ linkKey( member ) ]: 'a' } );
	} );

	it( 'hands a target to the remaining Group when the claimant is deleted', () => {
		const loaded = reconcileClaims( fresh, [
			group( 'a', workshop ),
			group( 'b', workshop ),
		] );
		const next = reconcileClaims( loaded, [ group( 'b', workshop ) ] );
		expect( next.claims ).toEqual( { [ linkKey( workshop ) ]: 'b' } );
		expect( next.toClear ).toEqual( [] );
	} );

	it( 'treats a fully replaced tree as a fresh load', () => {
		const loaded = reconcileClaims( fresh, [ group( 'a', workshop ) ] );
		const next = reconcileClaims( loaded, [
			group( 'x', workshop ),
			group( 'y', workshop ),
		] );
		expect( next.claims ).toEqual( { [ linkKey( workshop ) ]: 'x' } );
		expect( next.toClear ).toEqual( [] );
	} );
} );

describe( 'sameClaims', () => {
	it( 'compares claim maps by content', () => {
		expect( sameClaims( { a: '1' }, { a: '1' } ) ).toBe( true );
		expect( sameClaims( { a: '1' }, { a: '2' } ) ).toBe( false );
		expect( sameClaims( { a: '1' }, {} ) ).toBe( false );
	} );
} );
