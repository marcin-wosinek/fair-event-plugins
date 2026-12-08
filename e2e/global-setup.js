/**
 * Playwright global setup: check the tests site runs the pinned core (#2616).
 */

import { checkCorePin } from './support/core-pin.js';

export default function globalSetup() {
	checkCorePin( 'setup' );
}
