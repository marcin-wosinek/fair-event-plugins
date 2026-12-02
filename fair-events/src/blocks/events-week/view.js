/**
 * Events Week View - Interactivity API store
 *
 * Handles the "Copy summary" button click.
 */

import { store, getContext, getElement } from '@wordpress/interactivity';

import { copyText } from '../shared/clipboard.js';
import { navigatePeriod } from '../shared/period-navigation.js';

store( 'fair-events/copy-summary', {
	state: {
		get isLoading() {
			return !! getContext().isLoading;
		},
		get label() {
			const context = getContext();
			return context.copied ? context.copiedLabel : context.copyLabel;
		},
	},
	actions: {
		navigatePeriod,
		*copy() {
			const context = getContext();
			const { ref } = getElement();
			const summary = ref.dataset.summary;

			if ( ! summary ) {
				return;
			}

			const success = yield copyText( summary );

			if ( ! success ) {
				return;
			}

			context.copied = true;
			setTimeout( () => {
				context.copied = false;
			}, 2000 );
		},
	},
} );
