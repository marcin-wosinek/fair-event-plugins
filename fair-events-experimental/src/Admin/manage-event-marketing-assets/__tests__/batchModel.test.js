/**
 * @jest-environment jsdom
 *
 * Tests for the image versions batch model (#2607).
 */
import {
	ROW_FAILED,
	ROW_PENDING,
	ROW_SAVING,
	ROW_UNCERTAIN,
	addImages,
	batchBlocker,
	editRow,
	emptyBatch,
	isBatchDirty,
	isUncertainFailure,
	newRequestId,
	removeRow,
	restoreBatch,
	rowPayload,
	setLabel,
} from '../batchModel.js';

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const image = ( id, available = true ) => ( {
	attachment_id: id,
	available,
	filename: `image-${ id }.png`,
} );

const messages = {
	label: 'label',
	tooLong: 'tooLong',
	empty: 'empty',
	image: 'image',
	source: 'source',
	upload: 'upload',
};

describe( 'newRequestId', () => {
	const original = window.crypto;

	afterEach( () => {
		Object.defineProperty( window, 'crypto', {
			value: original,
			configurable: true,
		} );
	} );

	it( 'makes version 4 UUIDs without randomUUID', () => {
		Object.defineProperty( window, 'crypto', {
			value: {
				getRandomValues: ( bytes ) => bytes.fill( 255 ),
			},
			configurable: true,
		} );
		expect( newRequestId() ).toBe( 'ffffffff-ffff-4fff-bfff-ffffffffffff' );
	} );

	it( 'makes distinct UUIDs', () => {
		const ids = new Set( [ newRequestId(), newRequestId() ] );
		expect( ids.size ).toBe( 2 );
		ids.forEach( ( id ) => expect( id ).toMatch( UUID ) );
	} );
} );

describe( 'batch model', () => {
	it( 'adds images once, each with its own request ID', () => {
		let batch = addImages( emptyBatch(), [ image( 1 ), image( 2 ) ] );
		batch = addImages( batch, [ image( 2 ), image( 3 ) ] );
		expect( batch.rows.map( ( row ) => row.image.attachment_id ) ).toEqual(
			[ 1, 2, 3 ]
		);
		expect(
			new Set( batch.rows.map( ( row ) => row.requestId ) ).size
		).toBe( 3 );
		expect( batch.rows[ 0 ].status ).toBe( ROW_PENDING );
		expect( isBatchDirty( batch ) ).toBe( true );
		expect( isBatchDirty( emptyBatch() ) ).toBe( false );
		expect( isBatchDirty( null ) ).toBe( false );
	} );

	it( 'builds a payload from the batch, or replays what was sent', () => {
		let batch = setLabel(
			addImages( emptyBatch(), [ image( 1 ) ] ),
			'Poster'
		);
		const [ row ] = batch.rows;
		batch = editRow( batch, row.key, { source: { attachment_id: 9 } } );
		expect( rowPayload( batch, batch.rows[ 0 ] ) ).toEqual( {
			label: 'Poster',
			attachment_id: 1,
			source_attachment_id: 9,
			request_id: row.requestId,
		} );

		const sent = { label: 'Old', attachment_id: 1, request_id: 'x' };
		const uncertain = { ...batch.rows[ 0 ], status: ROW_UNCERTAIN, sent };
		expect( rowPayload( batch, uncertain ) ).toBe( sent );
	} );

	it( 'locks the label and an unanswered row, and reopens a refused one', () => {
		let batch = setLabel(
			addImages( emptyBatch(), [ image( 1 ), image( 2 ) ] ),
			'Poster'
		);
		const [ first, second ] = batch.rows;
		batch = {
			...batch,
			rows: [
				{ ...first, status: ROW_FAILED, error: { message: 'No' } },
				{ ...second, status: ROW_UNCERTAIN },
			],
		};
		expect( setLabel( batch, 'Other' ) ).toBe( batch );
		expect( removeRow( batch, second.key ).rows ).toHaveLength( 2 );
		expect( editRow( batch, second.key, { source: null } ).rows[ 1 ] ).toBe(
			batch.rows[ 1 ]
		);

		const edited = editRow( batch, first.key, { source: null } );
		expect( edited.rows[ 0 ] ).toMatchObject( {
			status: ROW_PENDING,
			error: null,
		} );
		expect( removeRow( batch, first.key ).rows ).toHaveLength( 1 );

		const unlocked = {
			...batch,
			rows: [ batch.rows[ 0 ], { ...second, status: ROW_PENDING } ],
		};
		expect( setLabel( unlocked, 'Other' ).rows[ 0 ] ).toMatchObject( {
			status: ROW_PENDING,
			error: null,
		} );
	} );

	it( 'treats only refusals as certain failures', () => {
		expect( isUncertainFailure( { data: { status: 400 } } ) ).toBe( false );
		expect( isUncertainFailure( { data: { status: 403 } } ) ).toBe( false );
		expect( isUncertainFailure( { data: { status: 500 } } ) ).toBe( true );
		expect( isUncertainFailure( { code: 'fetch_error' } ) ).toBe( true );
		expect( isUncertainFailure( undefined ) ).toBe( true );
	} );

	it( 'says why a batch cannot be saved', () => {
		const block = ( batch ) =>
			batchBlocker( batch, messages, { maxLabel: 5 } );
		const batch = addImages( emptyBatch(), [ image( 1 ) ] );
		expect( block( batch ) ).toBe( 'label' );
		expect( block( setLabel( batch, 'Poster!' ) ) ).toBe( 'tooLong' );
		expect( block( setLabel( emptyBatch(), 'Post' ) ) ).toBe( 'empty' );
		expect(
			block(
				setLabel(
					addImages( emptyBatch(), [ image( 2, false ) ] ),
					'Post'
				)
			)
		).toBe( 'image' );
		const named = setLabel( batch, 'Post' );
		const key = named.rows[ 0 ].key;
		expect(
			block(
				editRow( named, key, {
					source: { attachment_id: 3, available: false },
				} )
			)
		).toBe( 'source' );
		expect(
			block( {
				...named,
				rows: [ { ...named.rows[ 0 ], sourceUpload: { busy: true } } ],
			} )
		).toBe( 'upload' );
		expect( block( named ) ).toBe( '' );
	} );

	it( 'restores a parked batch with an interrupted save as unanswered', () => {
		const batch = setLabel(
			addImages( emptyBatch(), [ image( 1 ), image( 2 ) ] ),
			'Poster'
		);
		const restored = restoreBatch( {
			...batch,
			rows: [
				{
					...batch.rows[ 0 ],
					sourceUpload: { busy: true, error: null },
				},
				{ ...batch.rows[ 1 ], status: ROW_SAVING },
			],
		} );
		expect( restored.label ).toBe( 'Poster' );
		expect( restored.rows[ 0 ].sourceUpload ).toEqual( {
			busy: false,
			error: null,
		} );
		expect( restored.rows[ 1 ].status ).toBe( ROW_UNCERTAIN );
		expect( restoreBatch( undefined ) ).toBeNull();
	} );
} );
