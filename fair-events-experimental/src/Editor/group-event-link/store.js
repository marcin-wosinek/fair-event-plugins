/**
 * Session state of Group event link claims (#2507): which Group claims each
 * target. Kept in a data store so every Group's panel and indicator render
 * from the same claims.
 */

import { createReduxStore, register } from '@wordpress/data';

import { sameClaims } from './claims.js';

export const STORE_NAME = 'fair-events-experimental/group-event-link';

const DEFAULT_STATE = { claims: {} };

export const store = createReduxStore( STORE_NAME, {
	reducer( state = DEFAULT_STATE, action ) {
		if (
			'SET_CLAIMS' === action.type &&
			! sameClaims( state.claims, action.claims )
		) {
			return { ...state, claims: action.claims };
		}
		return state;
	},
	actions: {
		setClaims( claims ) {
			return { type: 'SET_CLAIMS', claims };
		},
	},
	selectors: {
		getClaims( state ) {
			return state.claims;
		},
		getClaimant( state, key ) {
			return key ? state.claims[ key ] || null : null;
		},
	},
} );

let registered = false;

/**
 * Register the store once.
 *
 * @return {Object} The store descriptor.
 */
export function registerStore() {
	if ( ! registered ) {
		register( store );
		registered = true;
	}
	return store;
}
