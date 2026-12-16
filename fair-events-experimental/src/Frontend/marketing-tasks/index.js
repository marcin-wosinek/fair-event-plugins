/**
 * My Marketing Tasks page - entry point
 *
 * Mounts the assignee's task list or one task into the shell
 * Frontend\MarketingTasksPage renders.
 *
 * @package FairEventsExperimental
 */

import { createRoot } from '@wordpress/element';
import App from './App.js';
import './marketing-tasks.css';

export const ROOT_SELECTOR = '.fair-marketing-tasks__app';

/**
 * Mount the page into every shell on the page.
 */
export function mount() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( root ) => {
		createRoot( root ).render(
			<App
				taskId={ Number( root.dataset.taskId ) || 0 }
				listUrl={ root.dataset.listUrl || window.location.href }
			/>
		);
	} );
}

// Deferred scripts may run after DOMContentLoaded has fired.
if ( 'loading' !== document.readyState ) {
	mount();
} else {
	document.addEventListener( 'DOMContentLoaded', mount );
}
