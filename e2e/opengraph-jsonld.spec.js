/**
 * Verifies the Schema.org Event JSON-LD emitted on wp_head for singular
 * event posts: a `location` node is always present, and `offers` reflects
 * ticket types + active sale-period prices when present.
 */

import { test, expect } from './support/fixture-records.js';
import { timingFields } from './support/event-timing.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

async function getJsonLd(page, url) {
	await page.goto(url);
	const scripts = await page
		.locator('script[type="application/ld+json"]')
		.allTextContents();
	for (const raw of scripts) {
		const data = JSON.parse(raw);
		if ('Event' === data['@type']) {
			return data;
		}
	}
	return null;
}

async function getMetaContent(page, url, property) {
	await page.goto(url);
	return page.locator(`meta[property="${property}"]`).getAttribute('content');
}

test.describe('Fair Events JSON-LD structured data', () => {
	test('emits location and offers for an event with a venue and ticket types', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);
		records.keepOptions([
			'fair_events_register_post_type',
			'fair_events_enabled_post_types',
		]);

		await apiFetch(page, {
			path: '/wp/v2/settings',
			method: 'POST',
			data: {
				fair_events_register_post_type: true,
				fair_events_enabled_post_types: ['fair_event'],
			},
		});

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Event With Tickets',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
			},
		});
		records.eventDate(eventDate);
		await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}`,
			method: 'PUT',
			data: { address: '123 Test Street, Testville' },
		});

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		// Active sale period covering "now" plus a public ticket type priced in it.
		await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [{ name: 'General Admission' }],
				sale_periods: [
					{
						name: 'Main sale',
						sale_start: iso(
							new Date(now.getTime() - 24 * 60 * 60 * 1000)
						),
						sale_end: iso(
							new Date(now.getTime() + 24 * 60 * 60 * 1000)
						),
					},
				],
				prices: [
					{
						ticket_type_index: 0,
						sale_period_index: 0,
						price: 15,
					},
				],
			},
		});

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data['@type']).toBe('Event');
		expect(data.location).toBeTruthy();
		expect(data.location.address.name).toBe('123 Test Street, Testville');
		expect(data.eventAttendanceMode).toBe(
			'https://schema.org/OfflineEventAttendanceMode'
		);
		expect(data.offers).toHaveLength(1);
		expect(data.offers[0].price).toBe('15');
		expect(data.offers[0].priceCurrency).toBeTruthy();
		// An active window's explicit start is still published (#1841).
		expect(data.offers[0].validFrom).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		expect(data.isAccessibleForFree).toBeUndefined();
	});

	test('still emits a valid location with no offers for an event without ticket types', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Event Without Tickets',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
			},
		});
		records.eventDate(eventDate);

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data['@type']).toBe('Event');
		expect(data.location).toBeTruthy();
		expect(data.location['@type']).toBe('Place');
		expect(data.offers).toBeUndefined();
		expect(data.isAccessibleForFree).toBeUndefined();
	});

	test('emits isAccessibleForFree for an event with only a zero-price ticket type', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Free Event',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
			},
		});
		records.eventDate(eventDate);

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [{ name: 'Free Admission' }],
				sale_periods: [
					{
						name: 'Main sale',
						sale_start: iso(
							new Date(now.getTime() - 24 * 60 * 60 * 1000)
						),
						sale_end: iso(
							new Date(now.getTime() + 24 * 60 * 60 * 1000)
						),
					},
				],
				prices: [
					{
						ticket_type_index: 0,
						sale_period_index: 0,
						price: 0,
					},
				],
			},
		});

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data.offers).toHaveLength(1);
		expect(data.offers[0].price).toBe('0');
		expect(data.isAccessibleForFree).toBe(true);
	});

	test('emits no offer for a ticket type without a sale period or price row', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Free RSVP Event',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
			},
		});
		records.eventDate(eventDate);

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		// A ticket type with no sale period and no price row is unavailable,
		// not free (#1624): it is never advertised, and never makes the event
		// accessible for free (#1841 decision).
		await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [{ name: 'Sign up' }],
				sale_periods: [],
				prices: [],
			},
		});

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data.offers).toBeUndefined();
		expect(data.isAccessibleForFree).toBeUndefined();
	});

	test('emits og:type "event" for an event page', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'OG Type Test Event',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
			},
		});
		records.eventDate(eventDate);

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		const permalink = post.link || `/?p=${postId}`;
		const ogType = await getMetaContent(page, permalink, 'og:type');

		expect(ogType).toBe('event');
	});

	test('emits a VirtualLocation node + OnlineEventAttendanceMode for an online event', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Online Event',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
				attendance_mode: 'online',
				joining_link: 'https://example.com/meet',
			},
		});
		records.eventDate(eventDate);

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data.eventAttendanceMode).toBe(
			'https://schema.org/OnlineEventAttendanceMode'
		);
		expect(data.location['@type']).toBe('VirtualLocation');
		expect(data.location.url).toBe('https://example.com/meet');
	});

	test('emits both a Place and a VirtualLocation node + MixedEventAttendanceMode for a hybrid event', async ({
		page,
		records,
	}) => {
		test.setTimeout(120_000);

		await page.setViewportSize({ width: 1200, height: 900 });
		await openAdminApi(page);

		const now = new Date();
		const start = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

		const eventDate = await apiFetch(page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'JSON-LD Test Hybrid Event',
				...timingFields(
					iso(start),
					iso(new Date(start.getTime() + 2 * 60 * 60 * 1000))
				),
				all_day: false,
				attendance_mode: 'hybrid',
				address: '123 Test Street, Testville',
				joining_link: 'https://example.com/hybrid-meet',
			},
		});
		records.eventDate(eventDate);
		// Creating an event date ignores `address`, and a partial update
		// resets the attendance mode, so set all three in one update.
		await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}`,
			method: 'PUT',
			data: {
				attendance_mode: 'hybrid',
				address: '123 Test Street, Testville',
				joining_link: 'https://example.com/hybrid-meet',
			},
		});

		const post = await apiFetch(page, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/create-post`,
			method: 'POST',
			data: { post_status: 'publish' },
		});
		const postId = records.post(post.event_id || post.post_id);

		const permalink = post.link || `/?p=${postId}`;
		const data = await getJsonLd(page, permalink);

		expect(data.eventAttendanceMode).toBe(
			'https://schema.org/MixedEventAttendanceMode'
		);
		expect(Array.isArray(data.location)).toBe(true);
		expect(data.location).toHaveLength(2);
		expect(data.location[0]['@type']).toBe('Place');
		expect(data.location[0].address.name).toBe(
			'123 Test Street, Testville'
		);
		expect(data.location[1]['@type']).toBe('VirtualLocation');
		expect(data.location[1].url).toBe('https://example.com/hybrid-meet');
	});
});
