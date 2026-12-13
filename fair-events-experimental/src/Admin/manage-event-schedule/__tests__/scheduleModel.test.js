/**
 * Tests for the schedule editor's pure helpers (#1767).
 */
import {
	addMinutes,
	endForLength,
	entryFromItem,
	entryLength,
	eventWindow,
	inputLimits,
	lengthControl,
	errorsByEntry,
	newEntry,
	overlapsByEntry,
	serialize,
	toPayload,
	validateEntries,
} from '../scheduleModel.js';

const item = ( overrides = {} ) => ( {
	id: 5,
	ticket_option_id: 101,
	bookable: true,
	title: 'Acro',
	start_datetime: '2027-05-15 10:00:00',
	end_datetime: '2027-05-15 11:30:00',
	description: '',
	location: 'Main hall',
	...overrides,
} );

describe( 'entryFromItem / toPayload', () => {
	it( 'round-trips a saved item without touching its wall-clock times', () => {
		const [ payload ] = toPayload( [ entryFromItem( item() ) ] );

		expect( payload ).toEqual( {
			key: 'saved-5',
			id: 5,
			ticket_option_id: 101,
			// A workshop has a title of its own, like any program item.
			title: 'Acro',
			start_datetime: '2027-05-15 10:00:00',
			end_datetime: '2027-05-15 11:30:00',
		} );
		// Room, description and booking are not edited here, so they are
		// never sent: the server keeps what it has stored.
		expect( payload ).not.toHaveProperty( 'bookable' );
		expect( payload ).not.toHaveProperty( 'location' );
		expect( payload ).not.toHaveProperty( 'description' );
	} );

	it( 'sends an incomplete date or time as empty for the server to reject', () => {
		const entry = { ...entryFromItem( item() ), endTime: '' };

		expect( toPayload( [ entry ] )[ 0 ].end_datetime ).toBe( '' );
	} );

	it( 'ignores editor keys when comparing with the saved state', () => {
		const saved = entryFromItem( item() );

		expect( serialize( [ { ...saved, key: 'other' } ] ) ).toBe(
			serialize( [ saved ] )
		);
		expect( serialize( [ { ...saved, title: 'Acro 2' } ] ) ).not.toBe(
			serialize( [ saved ] )
		);
	} );
} );

describe( 'newEntry', () => {
	const eventDate = { start_date: '2027-05-15', start_time: '09:00:00' };

	it( 'starts a program item with the event', () => {
		expect( newEntry( eventDate ) ).toMatchObject( {
			id: null,
			ticket_option_id: null,
			title: '',
			startDate: '2027-05-15',
			startTime: '09:00',
			endDate: '2027-05-15',
			endTime: '10:00',
		} );
	} );

	it( 'links a workshop to its add-on, titled with its name', () => {
		const entry = newEntry( eventDate, { id: 102, name: 'Juggling' } );
		expect( entry ).toMatchObject( {
			ticket_option_id: 102,
			title: 'Juggling',
		} );
		expect( entry ).not.toHaveProperty( 'bookable' );
	} );

	it( 'starts at 09:00 on the event date when the event has no start time', () => {
		expect(
			newEntry( { start_date: '2027-05-15', start_time: null } )
		).toMatchObject( {
			startDate: '2027-05-15',
			startTime: '09:00',
			endDate: '2027-05-15',
			endTime: '10:00',
		} );
	} );

	it( 'leaves the dates empty when the event has none', () => {
		expect( newEntry( {} ) ).toMatchObject( {
			startDate: '',
			startTime: '',
			endDate: '',
			endTime: '',
		} );
	} );
} );

describe( 'addMinutes', () => {
	it( 'rolls over midnight and the end of a month', () => {
		expect( addMinutes( '2027-01-31', '23:30', 60 ) ).toEqual( {
			date: '2027-02-01',
			time: '00:30',
		} );
	} );

	it( 'stays on the wall clock across a daylight-saving change', () => {
		// Clocks in Madrid go from 02:00 to 03:00 on this night.
		expect( addMinutes( '2027-03-28', '01:30', 60 ) ).toEqual( {
			date: '2027-03-28',
			time: '02:30',
		} );
	} );
} );

describe( 'validateEntries', () => {
	it( 'accepts overlapping and overnight entries', () => {
		const entries = [
			entryFromItem( item() ),
			entryFromItem( item( { id: 6, ticket_option_id: 102 } ) ),
			entryFromItem(
				item( {
					id: 7,
					ticket_option_id: null,
					title: 'Night jam',
					start_datetime: '2027-05-15 22:00:00',
					end_datetime: '2027-05-16 02:00:00',
				} )
			),
		];

		expect( validateEntries( entries ) ).toEqual( {} );
	} );

	it( 'names the field of each problem', () => {
		const backwards = entryFromItem(
			item( { end_datetime: '2027-05-15 09:00:00' } )
		);
		const untitled = {
			...entryFromItem(
				item( { id: 8, ticket_option_id: null, title: '  ' } )
			),
			startTime: '',
		};

		expect( validateEntries( [ backwards, untitled ] ) ).toEqual( {
			'saved-5': { end_datetime: 'The end must be after the start.' },
			'saved-8': {
				title: 'Enter a title.',
				start_datetime: 'Enter a valid start date and time.',
			},
		} );
	} );
} );

describe( 'errorsByEntry', () => {
	it( 'groups server errors by entry and keeps the first message per field', () => {
		expect(
			errorsByEntry( [
				{ key: 'a', field: 'end_datetime', message: 'First' },
				{ key: 'a', field: 'end_datetime', message: 'Second' },
				{ key: 'a', field: 'bookable', message: 'Held' },
				{ key: 'b', field: 'title', message: 'Enter a title.' },
			] )
		).toEqual( {
			a: { end_datetime: 'First', bookable: 'Held' },
			b: { title: 'Enter a title.' },
		} );
		expect( errorsByEntry( undefined ) ).toEqual( {} );
	} );
} );

describe( 'overlapsByEntry', () => {
	it( 'finds entries sharing time, not those that only touch', () => {
		const acro = entryFromItem( item() );
		const parallel = entryFromItem(
			item( {
				id: 6,
				start_datetime: '2027-05-15 11:00:00',
				end_datetime: '2027-05-15 12:00:00',
			} )
		);
		const after = entryFromItem(
			item( {
				id: 7,
				start_datetime: '2027-05-15 12:00:00',
				end_datetime: '2027-05-15 13:00:00',
			} )
		);

		const overlaps = overlapsByEntry( [ acro, parallel, after ] );

		expect( overlaps[ acro.key ] ).toEqual( [ parallel ] );
		expect( overlaps[ parallel.key ] ).toEqual( [ acro ] );
		expect( overlaps[ after.key ] ).toBeUndefined();
	} );
} );

describe( 'event window', () => {
	const timed = {
		start_date: '2027-05-15',
		start_time: '09:00:00',
		end_date: '2027-05-16',
		end_time: '18:00:00',
	};
	const row = ( overrides = {} ) =>
		entryFromItem( item( { ticket_option_id: null, ...overrides } ) );

	it( 'applies the opening time to the first day and the closing time to the last', () => {
		const win = eventWindow( timed );
		expect( win ).toMatchObject( {
			start: '2027-05-15 09:00:00',
			end: '2027-05-16 18:00:00',
		} );

		const limits = ( date ) =>
			inputLimits( row( { start_datetime: `${ date } 12:00:00` } ), win )
				.startTime;
		expect( limits( '2027-05-15' ) ).toEqual( {
			min: '09:00',
			max: undefined,
		} );
		expect( limits( '2027-05-16' ) ).toEqual( {
			min: undefined,
			max: '18:00',
		} );
		expect( inputLimits( row(), win ).endDate ).toEqual( {
			min: '2027-05-15',
			max: '2027-05-16',
		} );
	} );

	it( 'allows the whole boundary day without a time, and for an all-day event', () => {
		expect(
			eventWindow( { ...timed, start_time: null, end_time: null } )
		).toMatchObject( {
			start: '2027-05-15 00:00:00',
			end: '2027-05-16 23:59:59',
		} );
		expect( eventWindow( { ...timed, all_day: true } ) ).toMatchObject( {
			start: '2027-05-15 00:00:00',
			end: '2027-05-16 23:59:59',
		} );
		expect( eventWindow( { start_date: null } ) ).toBeNull();
	} );

	it( 'accepts entries exactly at the opening and closing, and rejects one minute outside', () => {
		const check = ( start, end ) =>
			validateEntries(
				[
					{
						...row( {
							start_datetime: start,
							end_datetime: end,
						} ),
						key: 'a',
					},
				],
				timed
			).a || {};

		expect( check( '2027-05-15 09:00:00', '2027-05-15 10:00:00' ) ).toEqual(
			{}
		);
		expect( check( '2027-05-16 17:00:00', '2027-05-16 18:00:00' ) ).toEqual(
			{}
		);
		expect(
			check( '2027-05-15 08:59:00', '2027-05-15 10:00:00' ).start_datetime
		).toContain( '2027-05-15 09:00' );
		expect(
			check( '2027-05-16 17:00:00', '2027-05-16 18:01:00' ).end_datetime
		).toContain( '2027-05-16 18:00' );
		expect(
			check( '2027-05-15 12:00:00', '2027-05-15 12:00:00' ).end_datetime
		).toBe( 'The end must be after the start.' );
	} );

	it( 'does not bound entries of an undated event, but still orders them', () => {
		const undated = { start_date: null };
		const check = ( start, end ) =>
			validateEntries(
				[
					{
						...row( {
							start_datetime: start,
							end_datetime: end,
						} ),
						key: 'a',
					},
				],
				undated
			).a || {};
		expect( check( '2040-01-01 10:00:00', '2040-01-01 11:00:00' ) ).toEqual(
			{}
		);
		expect(
			check( '2040-01-01 11:00:00', '2040-01-01 10:00:00' ).end_datetime
		).toBeTruthy();
	} );

	it( 'keeps stored seconds on untouched fields', () => {
		const [ payload ] = toPayload( [
			entryFromItem(
				item( {
					start_datetime: '2027-05-15 10:00:30',
					end_datetime: '2027-05-15 11:00:15',
				} )
			),
		] );
		expect( payload.start_datetime ).toBe( '2027-05-15 10:00:30' );
		expect( payload.end_datetime ).toBe( '2027-05-15 11:00:15' );
	} );

	it( 'seeds a new entry with an hour, shortened to the event end, or empty when nothing fits', () => {
		expect( newEntry( timed ) ).toMatchObject( {
			startTime: '09:00',
			endDate: '2027-05-15',
			endTime: '10:00',
		} );
		expect(
			newEntry( {
				...timed,
				end_date: '2027-05-15',
				end_time: '09:20:00',
			} )
		).toMatchObject( { startTime: '09:00', endTime: '09:20' } );
		expect(
			newEntry( {
				...timed,
				end_date: '2027-05-15',
				end_time: '09:00:00',
			} )
		).toMatchObject( { startTime: '09:00', endDate: '', endTime: '' } );
		expect( newEntry( { start_date: null } ) ).toMatchObject( {
			startDate: '',
			startTime: '',
			endDate: '',
			endTime: '',
		} );
	} );
} );

describe( 'length', () => {
	const win = eventWindow( {
		start_date: '2027-05-15',
		start_time: '09:00:00',
		end_date: '2027-05-16',
		end_time: '01:00:00',
	} );
	const row = ( start, end ) =>
		entryFromItem(
			item( {
				ticket_option_id: null,
				start_datetime: start,
				end_datetime: end,
			} )
		);
	const available = ( control ) =>
		control.options
			.filter(
				( option ) => ! option.disabled && option.value !== 'other'
			)
			.map( ( option ) => Number( option.value ) );

	it( 'counts the length from the start, across midnight', () => {
		expect(
			entryLength( row( '2027-05-15 23:00:00', '2027-05-16 00:30:00' ) )
		).toBe( 90 );
		expect( endForLength( row( '2027-05-15 23:30:00', '' ), 60 ) ).toEqual(
			{ endDate: '2027-05-16', endTime: '00:30' }
		);
	} );

	it( 'counts wall-clock minutes over a daylight-saving change', () => {
		// 2027-03-28 is when Europe/Madrid skips 02:00-03:00.
		expect(
			entryLength( row( '2027-03-28 01:00:00', '2027-03-28 04:00:00' ) )
		).toBe( 180 );
		expect( endForLength( row( '2027-03-28 01:30:00', '' ), 60 ) ).toEqual(
			{ endDate: '2027-03-28', endTime: '02:30' }
		);
	} );

	it( 'selects the matching preset, or shows a custom length as its own option', () => {
		const preset = lengthControl(
			row( '2027-05-15 10:00:00', '2027-05-15 11:30:00' ),
			win
		);
		expect( preset.value ).toBe( '90' );

		const custom = lengthControl(
			row( '2027-05-15 10:00:00', '2027-05-15 11:20:00' ),
			win
		);
		expect( custom.value ).toBe( '80' );
		expect(
			custom.options.find( ( option ) => option.value === '80' ).label
		).toBe( '1 hour 20 minutes' );
	} );

	it( 'disables presets that would end after the event', () => {
		const control = lengthControl(
			row( '2027-05-15 23:00:00', '2027-05-15 23:30:00' ),
			win
		);
		// 01:00 is the latest end: two hours at most.
		expect( available( control ) ).toEqual( [ 15, 30, 45, 60, 90, 120 ] );

		const none = lengthControl(
			row( '2027-05-16 00:50:00', '2027-05-16 00:55:00' ),
			win
		);
		// Only the entry's own 5-minute length is left selectable.
		expect( available( none ) ).toEqual( [ 5 ] );
		expect( none.help ).toMatch( /No length fits/ );
	} );

	it( 'is unavailable until the start is entered', () => {
		const control = lengthControl( newEntry( { start_date: null } ), win );
		expect( control.disabled ).toBe( true );
		expect( control.help ).toMatch( /Enter a start/ );
	} );
} );
