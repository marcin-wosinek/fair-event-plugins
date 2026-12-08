/**
 * Playwright global teardown: check core did not change during the run (#2616).
 */

import { checkCorePin } from './support/core-pin.js';

export default function globalTeardown() {
	checkCorePin( 'teardown' );
}
