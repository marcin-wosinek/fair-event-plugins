/**
 * Clean up a tracked event post and dispose the spec's request context.
 *
 * @param {import('@playwright/test').APIRequestContext} api     Spec's request context.
 * @param {Object}                                       headers Administrator request headers.
 * @param {Object}                                       event   Tracker for the event post.
 */
export async function cleanupEventPost( api, headers, event ) {
	try {
		if ( event.postId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ event.postId }?force=true`,
				{ headers }
			);
		}
	} finally {
		await api.dispose();
	}
}
