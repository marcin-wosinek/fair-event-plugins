import { test, expect } from '@playwright/test';
import { startOf } from './support/event-timing.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

/**
 * Regression for #979: editing an irregular (manual) series' master event
 * only through its own start date and time — the "Event Details" start-date field,
 * not the "Edit series" modal — used to fall into the rrule-regenerate path
 * in EventDatesController::update_item(), which treated the manual master's
 * null rrule as "series ended" and wiped every hand-picked date.
 */

test.describe( 'Manual (irregular) series survives editing the master date', () => {
	test( 'PUT with only the start and end keeps recurrence_mode=manual and the other dates', async ( {
		page,
	} ) => {
		await openAdminApi( page );

		const master = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Manual series master-date-edit regression',
				start_date: '2026-08-01',
				start_time: '18:00:00',
				end_date: '2026-08-01',
				end_time: '20:00:00',
				all_day: false,
			},
		} );

		try {
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ master.id }`,
				method: 'PUT',
				data: {
					recurrence_mode: 'manual',
					manual_dates: [ '2026-08-01', '2026-08-15', '2026-09-01' ],
				},
			} );

			const afterCreate = await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ master.id }`,
			} );
			expect( afterCreate.recurrence_mode ).toBe( 'manual' );
			expect( afterCreate.generated_occurrences ).toHaveLength( 2 );

			// Edit only the master's own start/end time — what the Event
			// Details start-date field sends — with no rrule/manual_dates.
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ master.id }`,
				method: 'PUT',
				data: {
					start_date: '2026-08-01',
					start_time: '19:00:00',
					end_date: '2026-08-01',
					end_time: '21:00:00',
				},
			} );

			const afterEdit = await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ master.id }`,
			} );

			expect( afterEdit.recurrence_mode ).toBe( 'manual' );
			expect( afterEdit.occurrence_type ).toBe( 'master' );
			expect( startOf( afterEdit ) ).toBe( '2026-08-01 19:00:00' );
			expect( afterEdit.generated_occurrences ).toHaveLength( 2 );

			const dates = afterEdit.generated_occurrences
				.map( ( occ ) => startOf( occ ) )
				.sort();
			expect( dates ).toEqual( [
				'2026-08-15 19:00:00',
				'2026-09-01 19:00:00',
			] );
		} finally {
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ master.id }`,
				method: 'DELETE',
			} ).catch( () => {} );
		}
	} );
} );
