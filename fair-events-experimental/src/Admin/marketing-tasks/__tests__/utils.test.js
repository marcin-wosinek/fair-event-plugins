/**
 * Tests for the Marketing Tasks editor helpers (#2605): form state, save
 * payload, required fields and assignable team members.
 */
import {
	EMPTY_TASK,
	fieldErrors,
	itemOptions,
	memberName,
	missingFields,
	toFormState,
	toSavePayload,
	usesOldVersion,
} from '../utils.js';

const assignees = [
	{ id: 1, name: 'Ana', surname: 'Linked', assignable: true },
	{ id: 2, name: 'Bo', surname: '', assignable: false },
];

describe( 'form state', () => {
	it( 'starts empty and reads a saved task', () => {
		expect( toFormState( null ) ).toEqual( EMPTY_TASK );
		expect(
			toFormState( {
				id: 3,
				title: 'Share',
				due_date: '2026-12-21',
				member_id: '1',
				instructions: 'Copy',
				assignee: null,
			} )
		).toEqual( {
			title: 'Share',
			due_date: '2026-12-21',
			member_id: 1,
			instructions: 'Copy',
			deliverable_id: 0,
			approval_id: 0,
			channel: '',
		} );
	} );

	it( 'trims text in the payload', () => {
		expect(
			toSavePayload( {
				title: ' Share ',
				due_date: '2026-12-21',
				member_id: '1',
				instructions: '\nCopy\n',
			} )
		).toEqual( {
			title: 'Share',
			due_date: '2026-12-21',
			member_id: 1,
			instructions: 'Copy',
			deliverable_id: null,
			approval_id: null,
			channel: '',
		} );
	} );
} );

describe( 'attached item', () => {
	const item = {
		deliverable_id: 7,
		approval_id: 70,
		current_approval_id: 71,
		label: 'Story',
	};

	it( 'warns about an earlier version until it is updated', () => {
		const task = { item, completed: false, channel: 'other' };
		const state = toFormState( task );
		expect( state ).toMatchObject( {
			deliverable_id: 7,
			approval_id: 70,
			channel: 'other',
		} );
		expect( usesOldVersion( state, task ) ).toBe( true );
		expect( usesOldVersion( { ...state, approval_id: 71 }, task ) ).toBe(
			false
		);
		expect( usesOldVersion( state, { ...task, completed: true } ) ).toBe(
			false
		);
		expect( usesOldVersion( toFormState( null ), null ) ).toBe( false );
	} );

	it( 'keeps an unavailable item in the choices', () => {
		const options = itemOptions(
			[
				{
					deliverable_id: 9,
					label: 'Poster',
					owner: { name: 'Summer promotion', date: null },
				},
			],
			{ item }
		);
		expect( options ).toEqual( [
			{ value: '7', label: 'Story (unavailable)' },
			{ value: '9', label: 'Poster · Summer promotion' },
		] );
	} );
} );

describe( 'missingFields', () => {
	it( 'lists every missing field', () => {
		expect(
			Object.keys( missingFields( { ...EMPTY_TASK }, assignees ) )
		).toEqual( [ 'title', 'due_date', 'member_id', 'instructions' ] );
	} );

	it( 'refuses a team member without a linked account', () => {
		const state = {
			title: 'Post a Status',
			due_date: '2026-12-21',
			member_id: 2,
			instructions: 'Post it',
		};
		expect( Object.keys( missingFields( state, assignees ) ) ).toEqual( [
			'member_id',
		] );
		expect(
			missingFields( { ...state, member_id: 1 }, assignees )
		).toEqual( {} );
	} );
} );

describe( 'helpers', () => {
	it( 'names members with a fallback', () => {
		expect( memberName( assignees[ 0 ] ) ).toBe( 'Ana Linked' );
		expect( memberName( null ) ).toBe( '(unnamed team member)' );
	} );

	it( 'reads per-field errors', () => {
		expect(
			fieldErrors( { data: { params: { title: 'Enter a title' } } } )
		).toEqual( { title: 'Enter a title' } );
		expect( fieldErrors( new Error( 'x' ) ) ).toEqual( {} );
	} );
} );
