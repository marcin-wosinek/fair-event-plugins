/**
 * Get Tickets Block - Frontend JavaScript
 *
 * @package FairEvents
 */

import apiFetch from '@wordpress/api-fetch';
import { __, _n, sprintf } from '@wordpress/i18n';
// Specific browser modules, not the package root: the root also exports
// editor components, which would load on every page with this block.
import {
	showMessage,
	onDomReady,
	extractErrorMessage,
	setButtonLoading,
	wireNotYouButton,
} from 'fair-events-shared/src/form-utils.js';
import {
	initiatePayment,
	pollPaymentStatus,
} from 'fair-events-shared/src/payment-flow.js';
import {
	computeTicketTotal,
	formatMoney,
	formatMoneyInline,
} from 'fair-events-shared/src/ticket-pricing.js';
import {
	collectQuestionAnswers,
	validateQuestions,
	applyQuestionAnswers,
	setupQuestionnaire,
} from 'fair-events-shared/src/questionnaire.js';
import { createCheckoutKeyStore } from './checkout-key.js';
import './frontend.css';

const CSS_PREFIX = 'fair-events-get-tickets';
const PAYMENT_STATE_PATH = '/fair-events/v1/get-tickets/payment-state';
const VIEWER_CONTEXT_PATH = '/fair-events/v1/get-tickets/viewer-context';
// A member's discount/eligibility must be applied before the submit button
// is usable, but a slow/failed fetch must never strand the visitor with a
// permanently disabled form — release the gate after this either way.
const VIEWER_CONTEXT_TIMEOUT = 3000;
// Most tickets one purchase may hold (PurchaseAvailability::MAX_TICKETS),
// used until the server's own figure is known.
const MAX_TICKETS = 10;

( function () {
	'use strict';

	// One state model per signup form: the lifecycle phases that, together
	// with the selection minimums, decide whether the form can be submitted.
	// renderFormState() is the only place that turns it into DOM.
	const formStates = new WeakMap();
	// One state model per block: the untouched baseline form, whether the
	// block is registering another person (#1528), and a counter that tells
	// the latest viewer-context request from the ones it superseded.
	const blockStates = new WeakMap();
	// Elements whose listeners are attached. Hydration and form setup both
	// reach the same sections, and a second listener would submit twice.
	const wiredElements = new WeakSet();

	onDomReady( initialize );

	function initialize() {
		document
			.querySelectorAll( '.fair-events-get-tickets-callback-processing' )
			.forEach( wireProcessingCard );
		document
			.querySelectorAll(
				'.fair-events-get-tickets-callback-resume, .fair-events-get-tickets-callback-retry'
			)
			.forEach( function ( container ) {
				wireRetryButton( container );
				wireCancelLink( container );
			} );

		const forms = document.querySelectorAll(
			'.fair-events-get-tickets-form'
		);
		// Kept before anything personalizes the form: a form for another
		// person starts from this copy, never from the viewer's own.
		forms.forEach( function ( form ) {
			const block = form.closest( '.fair-events-get-tickets' );
			if ( block ) {
				getBlockState( block ).baselineForm = form.cloneNode( true );
			}
		} );
		forms.forEach( setupForm );

		// Companion wrapper rendered in place of the <form> for a recognised
		// viewer who already holds this signup (fair-audience's
		// SignupHookBridge, via the suppress_form context key) — no <form> to
		// hang the add-activities/cancel-signup wiring off of, so wire them
		// directly against the block.
		document
			.querySelectorAll( '.fair-events-get-tickets-companion' )
			.forEach( function ( companion ) {
				const block = companion.closest( '.fair-events-get-tickets' );
				wireNotYouButton(
					companion.querySelector( '.fair-events-not-you-button' )
				);
				wireAddActivities( block );
				wireCancelSignup( block );
				wireSignedUpOccurrenceSelector( block );
			} );

		// Per-viewer personalization (#1300): the markup above is the
		// cache-safe baseline, identical for every viewer. Hydrate the
		// actual viewer's restricted tiers, discounted prices, prefill, and
		// signed-up state after load, for every page load — cached or not —
		// so the visible result never depends on who the page was rendered
		// for.
		document
			.querySelectorAll( '.fair-events-get-tickets' )
			.forEach( hydrateViewerContext );
	}

	/**
	 * The block's state model, created on first use.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 * @return {Object} State: baselineForm, registeringAnother, generation.
	 */
	function getBlockState( block ) {
		let state = blockStates.get( block );
		if ( ! state ) {
			state = {
				baselineForm: null,
				registeringAnother: false,
				generation: 0,
			};
			blockStates.set( block, state );
		}
		return state;
	}

	/**
	 * Replace the block's form with a fresh copy of the baseline one — no
	 * identity, selection, answers, consent or checkout key carried over —
	 * and fetch the context it needs: an anonymous visitor's ticket types and
	 * prices while registering another person, the viewer's own otherwise.
	 * The mode lives in memory only, so a reload restores normal recognition.
	 * @param {HTMLElement} block                The .fair-events-get-tickets wrapper.
	 * @param {boolean}     registeringAnother   Whether the fresh form registers another person.
	 * @param {Object}      [options]
	 * @param {boolean}     [options.keepMessage] Leave the block's message as it is.
	 */
	function showFreshForm( block, registeringAnother, options = {} ) {
		const blockState = getBlockState( block );
		const current = block.querySelector( '.fair-events-get-tickets-form' );
		if ( ! current || ! blockState.baselineForm ) {
			return;
		}

		blockState.registeringAnother = registeringAnother;
		const fresh = blockState.baselineForm.cloneNode( true );
		current.replaceWith( fresh );

		if ( ! options.keepMessage ) {
			const messageContainer = getMessageContainer( block );
			if ( messageContainer ) {
				messageContainer.textContent = '';
				messageContainer.className = 'message-container';
			}
		}

		if ( registeringAnother ) {
			fresh.insertBefore(
				buildRegisterAnotherHeader( block ),
				fresh.firstChild
			);
		}

		setupForm( fresh );
		hydrateViewerContext( block );

		if ( registeringAnother ) {
			fresh
				.querySelector( '.fair-events-register-another-heading' )
				.focus();
		}
	}

	/**
	 * Heading of the form that registers another person, with the way back
	 * to the viewer's own ticket.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 * @return {HTMLElement} The header.
	 */
	function buildRegisterAnotherHeader( block ) {
		const header = document.createElement( 'div' );
		header.className = 'fair-events-register-another';

		const heading = document.createElement( 'h3' );
		heading.className = 'fair-events-register-another-heading';
		heading.tabIndex = -1;
		heading.textContent = __( 'Registering another person', 'fair-events' );
		header.appendChild( heading );

		const back = document.createElement( 'button' );
		back.type = 'button';
		back.className = 'fair-events-register-another-back';
		back.textContent = __( 'Back to your ticket', 'fair-events' );
		back.addEventListener( 'click', function () {
			const form = block.querySelector( '.fair-events-get-tickets-form' );
			// A purchase on its way is not abandoned half-sent.
			if ( form && getFormState( form ).processing ) {
				return;
			}
			showFreshForm( block, false );
		} );
		header.appendChild( back );

		return header;
	}

	/**
	 * Wire the "Register another person" action a companion plugin renders
	 * with the tickets the viewer holds. No-op when it isn't offered.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 */
	function wireRegisterAnother( block ) {
		const button = block
			? block.querySelector( '.fair-events-register-another-button' )
			: null;
		if ( ! button || wiredElements.has( button ) ) {
			return;
		}
		wiredElements.add( button );
		button.addEventListener( 'click', function () {
			const form = block.querySelector( '.fair-events-get-tickets-form' );
			if ( form && getFormState( form ).processing ) {
				return;
			}
			showFreshForm( block, true );
		} );
	}

	/**
	 * Fetch and apply the request-time viewer-context personalization for a
	 * single Event Signup block.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 */
	function hydrateViewerContext( block ) {
		const eventDateId = Number.parseInt(
			block.dataset.eventDateId || '0',
			10
		);
		if ( ! eventDateId ) {
			return;
		}

		const form = block.querySelector( '.fair-events-get-tickets-form' );
		if ( form ) {
			const state = getFormState( form );
			// Already personalized, or a purchase is under way: nothing to
			// fetch, and nothing that may take the form away again.
			if (
				state.viewerContextApplied ||
				state.processing ||
				state.completed
			) {
				return;
			}
			state.viewerContextLoading = true;
			renderFormState( form );
		}

		// A response is applied only while its request is the block's latest:
		// one that arrives after the form was replaced belongs to a form —
		// and an identity — no longer shown.
		const blockState = getBlockState( block );
		const generation = ++blockState.generation;
		const isCurrent = () => blockState.generation === generation;
		const registeringAnother = blockState.registeringAnother;

		let settled = false;
		const release = function () {
			if ( settled || ! isCurrent() ) {
				return;
			}
			settled = true;
			if ( form ) {
				getFormState( form ).viewerContextLoading = false;
				renderFormState( form );
			}
		};
		// Another person's form is never released without its answer: their
		// ticket types and prices must be the server's, not the ones last
		// shown to the viewer.
		const timeoutId = registeringAnother
			? null
			: setTimeout( release, VIEWER_CONTEXT_TIMEOUT );

		const params = new URLSearchParams( { event_date_id: eventDateId } );
		const pageToken = new URL( window.location.href ).searchParams.get(
			'participant_token'
		);
		if ( registeringAnother ) {
			params.set( 'register_another_person', '1' );
		} else if ( pageToken ) {
			params.set( 'participant_token', pageToken );
		}
		if ( block.dataset.showTicketPrice !== undefined ) {
			params.set( 'show_ticket_price', block.dataset.showTicketPrice );
		}
		if ( block.dataset.showOptionPrices !== undefined ) {
			params.set( 'show_option_prices', block.dataset.showOptionPrices );
		}

		apiFetch( { path: `${ VIEWER_CONTEXT_PATH }?${ params.toString() }` } )
			.then( function ( response ) {
				clearTimeout( timeoutId );
				if ( ! isCurrent() ) {
					return;
				}
				// Fresh availability for every viewer, recognised or not: the
				// page itself may come from a cache.
				if ( form && response ) {
					getFormState( form ).seriesRequest++;
					const seriesChanged = setSeriesCoverage(
						form,
						response.series_coverage
					);
					const availabilityChanged = setPurchaseAvailability(
						form,
						response.purchase_availability
					);
					if ( seriesChanged || availabilityChanged ) {
						refreshSignupState( form );
					}
					if ( response.a_la_carta_quotes ) {
						applyALaCartaQuotes( form, response.a_la_carta_quotes );
					}
				}
				if ( registeringAnother ) {
					if ( applyAnotherPersonContext( form, response ) ) {
						release();
					} else {
						showAnotherPersonUnavailable( block );
					}
					return;
				}
				applyViewerContext( block, form, response );
				release();
			} )
			.catch( function ( error ) {
				console.error( 'Viewer-context fetch error:', error );
				clearTimeout( timeoutId );
				if ( ! isCurrent() ) {
					return;
				}
				if ( registeringAnother ) {
					showAnotherPersonUnavailable( block );
					return;
				}
				release();
			} );
	}

	/**
	 * Give another person's form the ticket types, activities and prices of
	 * a visitor nobody remembers, as the server just resolved them.
	 * @param {HTMLFormElement|null} form     The fresh form.
	 * @param {Object}               response viewer-context response.
	 * @return {boolean} Whether the response was the anonymous one asked for.
	 */
	function applyAnotherPersonContext( form, response ) {
		if ( ! form || ! response || ! response.register_another_person ) {
			return false;
		}
		getFormState( form ).viewerContextApplied = true;

		if ( response.ticket_type_fieldset_html ) {
			replaceFieldset(
				form,
				'.fair-events-ticket-fieldset',
				response.ticket_type_fieldset_html
			);
			wireTicketTypeInputs( form );
		}
		if ( response.ticket_options_fieldset_html ) {
			replaceFieldset(
				form,
				'.fair-events-ticket-options',
				response.ticket_options_fieldset_html
			);
			wireTicketOptionInputs( form );
		}

		refreshSignupState( form );
		return true;
	}

	/**
	 * Say that another person's form could not be prepared. It stays
	 * unavailable; the way back to the viewer's own ticket remains.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 */
	function showAnotherPersonUnavailable( block ) {
		showMessage(
			getMessageContainer( block ),
			__(
				'We could not prepare the form for another person. Go back to your ticket and try again.',
				'fair-events'
			),
			'error',
			CSS_PREFIX
		);
	}

	/**
	 * Apply a viewer-context response to a block: swap to the companion
	 * markup for a signed-up viewer, or patch the selection fieldsets,
	 * prefill, signed-up occurrences, and render-slot fragments into the
	 * existing form.
	 * @param {HTMLElement}          block    The .fair-events-get-tickets wrapper.
	 * @param {HTMLFormElement|null} form     The block's signup form, if present.
	 * @param {Object}               response viewer-context response.
	 */
	function applyViewerContext( block, form, response ) {
		if ( ! response || ! response.viewer_resolved ) {
			return;
		}
		if ( form ) {
			// A response arriving after the visitor already submitted (the
			// wait for it is bounded), or a second one, must not rebuild the
			// selection of a purchase in progress.
			const state = getFormState( form );
			if (
				state.processing ||
				state.completed ||
				state.viewerContextApplied
			) {
				return;
			}
			state.viewerContextApplied = true;
		}
		if ( response.token_identity_validated ) {
			form?.setAttribute(
				'data-participant-token',
				new URL( window.location.href ).searchParams.get(
					'participant_token'
				) || ''
			);
		}

		if ( response.suppress_form ) {
			swapToCompanion( block, form, response );
			return;
		}

		if ( ! form ) {
			return;
		}

		placeExistingSignup( block, form, response.existing_signup_html );

		if ( response.ticket_type_fieldset_html ) {
			replaceFieldset(
				form,
				'.fair-events-ticket-fieldset',
				response.ticket_type_fieldset_html
			);
			wireTicketTypeInputs( form );
		}
		if ( response.ticket_options_fieldset_html ) {
			replaceFieldset(
				form,
				'.fair-events-ticket-options',
				response.ticket_options_fieldset_html
			);
			wireTicketOptionInputs( form );
		}

		const nameField = form.querySelector( 'input[name="name"]' );
		if ( nameField && response.prefill_name ) {
			nameField.value = response.prefill_name;
			// A companion that knows the form's surname field sends the
			// surname apart (#2215); an older one sends the whole name above.
			const surnameField = form.querySelector( 'input[name="surname"]' );
			if (
				surnameField &&
				typeof response.prefill_surname === 'string'
			) {
				surnameField.value = response.prefill_surname;
			}
		}
		const emailField = form.querySelector( 'input[name="email"]' );
		if ( emailField && response.prefill_email ) {
			emailField.value = response.prefill_email;
		}

		markSignedUpOccurrences( form, response.occurrences_signed_up || [] );

		prependSlotFragment( form, response.before_form_html );
		insertBeforeSubmitFragment( form, response.before_submit_html );
		appendSlotFragment( form, response.after_form_html );

		wireNotYouButton( form.querySelector( '.fair-events-not-you-button' ) );
		wireAddActivities( block );
		wireCancelSignup( block );
		wireSignedUpOccurrenceSelector( block );
		wireRegisterAnother( block );

		refreshSignupState( form );

		resumeStashedSignup( form );
	}

	/**
	 * Show what the viewer already holds for this date just before the form,
	 * outside it: the tickets they have stay apart from the purchase the
	 * form starts, and none of their controls is submitted with it.
	 * @param {HTMLElement}     block The .fair-events-get-tickets wrapper.
	 * @param {HTMLFormElement} form  The get-tickets form.
	 * @param {string|null}     html  Fragment HTML, or null/empty for nothing to show.
	 */
	function placeExistingSignup( block, form, html ) {
		if ( ! html || ! html.trim() ) {
			return;
		}
		let existing = block.querySelector(
			'.fair-events-get-tickets-existing'
		);
		if ( ! existing ) {
			existing = document.createElement( 'div' );
			existing.className = 'fair-events-get-tickets-existing';
			form.parentNode.insertBefore( existing, form );
		}
		existing.innerHTML = html;
	}

	/**
	 * Restore a submission the visitor continues from an emailed link: the
	 * page URL carries a `resume` token next to the participant token, and a
	 * companion plugin names the route that returns the stashed submission
	 * (once) through a marker in its render-slot fragment. Without a marker,
	 * or with a link that expired or was used already, the form stays as it is.
	 * @param {HTMLFormElement} form The get-tickets form, after hydration.
	 */
	function resumeStashedSignup( form ) {
		const marker = form.querySelector( '[data-resume-route]' );
		const participantToken = form.dataset.participantToken || '';
		const resumeToken = new URL( window.location.href ).searchParams.get(
			'resume'
		);
		if ( ! marker || ! participantToken || ! resumeToken ) {
			return;
		}

		const params = new URLSearchParams( {
			participant_token: participantToken,
			resume: resumeToken,
		} );
		apiFetch( {
			path: `${ marker.dataset.resumeRoute }?${ params.toString() }`,
		} )
			.then( function ( response ) {
				if ( ! response || ! response.payload ) {
					return;
				}
				applyResumePayload( form, response.payload );

				const notice = document.createElement( 'p' );
				notice.className = 'fair-events-get-tickets-resume-notice';
				notice.setAttribute( 'role', 'status' );
				notice.textContent = __(
					'Welcome back — we’ve restored your answers. Review and continue below.',
					'fair-events'
				);
				form.insertBefore( notice, form.firstChild );
				form.scrollIntoView( { behavior: 'smooth', block: 'start' } );
			} )
			.catch( function () {
				// Expired or already used: the plain form is still usable.
			} );
	}

	/**
	 * Put a stashed submission back into the form, in the order its parts
	 * depend on each other: ticket type and quantity decide which occurrence
	 * and activity inputs exist.
	 * @param {HTMLFormElement} form    The get-tickets form.
	 * @param {Object}          payload Stashed submission.
	 */
	function applyResumePayload( form, payload ) {
		const check = function ( scope, name, ids ) {
			const wanted = ( ids || [] ).map( String );
			scope
				.querySelectorAll( `input[name="${ name }"]` )
				.forEach( function ( input ) {
					if ( ! input.disabled ) {
						input.checked = wanted.includes( input.value );
					}
				} );
		};

		if ( payload.name ) {
			const nameField = form.querySelector( 'input[name="name"]' );
			if ( nameField ) {
				nameField.value = payload.name;
			}
			// A submission stashed before surnames existed has none.
			const surnameField = form.querySelector( 'input[name="surname"]' );
			if ( surnameField ) {
				surnameField.value =
					typeof payload.surname === 'string' ? payload.surname : '';
			}
		}

		if ( payload.ticket_type_id ) {
			check( form, 'ticket_type_id', [ payload.ticket_type_id ] );
		}

		const quantityField = form.querySelector( 'input[name="quantity"]' );
		if ( quantityField && payload.quantity ) {
			quantityField.value = payload.quantity;
		}

		const occurrenceSelect = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		if (
			occurrenceSelect &&
			payload.event_date_id &&
			Array.from( occurrenceSelect.options ).some(
				( option ) =>
					option.value === String( payload.event_date_id ) &&
					! option.disabled
			)
		) {
			occurrenceSelect.value = String( payload.event_date_id );
		}

		check( form, 'event_date_ids[]', payload.event_date_ids );

		// Builds one activities fieldset per ticket for the restored quantity.
		refreshSignupState( form );

		const selections =
			Array.isArray( payload.ticket_activities ) &&
			payload.ticket_activities.length > 1
				? payload.ticket_activities
				: [ payload.ticket_option_ids || [] ];
		getActivityFieldsets( form ).forEach( function ( fieldset, index ) {
			const wanted = ( selections[ index ] || [] ).map( String );
			fieldset
				.querySelectorAll( 'input[type="checkbox"]' )
				.forEach( function ( input ) {
					if ( ! input.disabled ) {
						input.checked = wanted.includes( input.value );
					}
				} );
		} );

		const mailingField = form.querySelector(
			'input[name="mailing_opt_in"]'
		);
		if ( mailingField ) {
			mailingField.checked = !! payload.keep_informed;
		}

		applyQuestionAnswers( form, payload.questionnaire_answers );
		// Conditional question sections follow the restored answers.
		form.dispatchEvent( new Event( 'change', { bubbles: true } ) );

		refreshSignupState( form );
	}

	/**
	 * Replace a fieldset's enclosing .form-row with freshly rendered markup
	 * for the same fieldset (identified by its own class), matching what
	 * FairEvents\Services\SignupFieldsetRenderer produces server-side.
	 * @param {HTMLFormElement} form          The get-tickets form.
	 * @param {string}          fieldsetClass CSS class identifying the fieldset (e.g. '.fair-events-ticket-fieldset').
	 * @param {string}          html          Replacement HTML, including the enclosing .form-row.
	 */
	function replaceFieldset( form, fieldsetClass, html ) {
		const existing = form.querySelector( fieldsetClass );
		const row = existing ? existing.closest( '.form-row' ) : null;
		if ( ! row ) {
			return;
		}
		const template = document.createElement( 'template' );
		template.innerHTML = html.trim();
		const replacement = template.content.firstElementChild;
		if ( ! replacement ) {
			return;
		}
		row.replaceWith( replacement );
	}

	/**
	 * Label occurrences the viewer already holds a signup for, mirroring the
	 * server-rendered "already signed up" treatment the baseline render can
	 * no longer bake in. They stay selectable: another ticket for a date
	 * already held is a purchase of its own.
	 * @param {HTMLFormElement} form          The get-tickets form.
	 * @param {number[]}        signedUpIds   event_date_ids the viewer already holds.
	 */
	function markSignedUpOccurrences( form, signedUpIds ) {
		if ( ! signedUpIds.length ) {
			return;
		}
		const idSet = new Set( signedUpIds.map( Number ) );

		const { series } = getFormState( form );
		if ( series ) {
			series.dates.forEach( function ( date ) {
				if ( idSet.has( date.id ) ) {
					date.signedUp = true;
				}
			} );
			renderSeriesDates( form );
			return;
		}

		const suffix = ' — ' + __( 'already signed up', 'fair-events' );

		const select = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		if ( select ) {
			Array.from( select.options ).forEach( function ( option ) {
				if (
					idSet.has( Number.parseInt( option.value, 10 ) ) &&
					option.textContent.indexOf( suffix ) === -1
				) {
					option.textContent += suffix;
				}
			} );
		}

		form.querySelectorAll( 'input[name="event_date_ids[]"]' ).forEach(
			function ( checkbox ) {
				if ( ! idSet.has( Number.parseInt( checkbox.value, 10 ) ) ) {
					return;
				}
				const label = checkbox.closest( 'label' );
				if ( label && label.textContent.indexOf( suffix ) === -1 ) {
					label.append( suffix );
				}
			}
		);
	}

	/**
	 * Insert a render-slot HTML fragment as the form's first child.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @param {string|null}     html Fragment HTML, or null/empty for nothing to insert.
	 */
	function prependSlotFragment( form, html ) {
		if ( ! html ) {
			return;
		}
		const wrapper = document.createElement( 'div' );
		wrapper.className = 'fair-events-get-tickets-viewer-slot';
		wrapper.innerHTML = html;
		form.insertBefore( wrapper, form.firstChild );
	}

	/**
	 * Append a render-slot HTML fragment as the form's last child.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @param {string|null}     html Fragment HTML, or null/empty for nothing to insert.
	 */
	function appendSlotFragment( form, html ) {
		if ( ! html ) {
			return;
		}
		const wrapper = document.createElement( 'div' );
		wrapper.className = 'fair-events-get-tickets-viewer-slot';
		wrapper.innerHTML = html;
		form.appendChild( wrapper );
	}

	/**
	 * Insert a render-slot HTML fragment immediately before the submit
	 * button's row, mirroring render.php's fair_events_signup_render_before_submit
	 * call site (inside the <form>, just before the submit button).
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @param {string|null}     html Fragment HTML, or null/empty for nothing to insert.
	 */
	function insertBeforeSubmitFragment( form, html ) {
		if ( ! html ) {
			return;
		}
		// The checkout total must stay immediately before the submit row, so
		// the slot lands ahead of it (where render.php fires the hook).
		const anchor =
			form.querySelector( '.fair-events-signup-coverage-summary' ) ||
			form.querySelector( '.fair-events-signup-checkout-total' ) ||
			form.querySelector( '.form-submit' );
		if ( ! anchor || ! anchor.parentNode ) {
			return;
		}
		const wrapper = document.createElement( 'div' );
		wrapper.className = 'fair-events-get-tickets-viewer-slot';
		wrapper.innerHTML = html;
		anchor.parentNode.insertBefore( wrapper, anchor );
	}

	/**
	 * Replace the <form> with the companion wrapper for a viewer who already
	 * holds this signup, mirroring render.php's suppress_form branch —
	 * done client-side here since the viewer isn't known until after load.
	 * @param {HTMLElement}          block    The .fair-events-get-tickets wrapper.
	 * @param {HTMLFormElement|null} form     The form being replaced.
	 * @param {Object}               response viewer-context response.
	 */
	function swapToCompanion( block, form, response ) {
		if ( ! form ) {
			return;
		}
		const companion = document.createElement( 'div' );
		companion.className = 'fair-events-get-tickets-companion';
		companion.setAttribute(
			'data-event-date-id',
			block.dataset.eventDateId || ''
		);
		if ( response.existing_signup_html ) {
			companion.insertAdjacentHTML(
				'beforeend',
				response.existing_signup_html
			);
		}
		if ( response.before_form_html ) {
			companion.insertAdjacentHTML(
				'beforeend',
				response.before_form_html
			);
		}
		if ( response.after_form_html ) {
			companion.insertAdjacentHTML(
				'beforeend',
				response.after_form_html
			);
		}
		form.replaceWith( companion );

		wireNotYouButton(
			companion.querySelector( '.fair-events-not-you-button' )
		);
		wireAddActivities( block );
		wireCancelSignup( block );
		wireSignedUpOccurrenceSelector( block );
	}

	/**
	 * Navigate a registered viewer between public recurring-event pages.
	 * This deliberately targets only the selector inside the signed-up card;
	 * the form's event_date_id_single selector still changes signup state.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 */
	function wireSignedUpOccurrenceSelector( block ) {
		const select = block
			? block.querySelector( '.fair-events-signed-up-occurrence-select' )
			: null;
		if ( ! select || wiredElements.has( select ) ) {
			return;
		}
		wiredElements.add( select );
		select.addEventListener( 'change', function () {
			const option = select.options[ select.selectedIndex ];
			const destination = option ? option.dataset.eventUrl : '';
			if ( destination ) {
				const link = document.createElement( 'a' );
				link.href = destination;
				link.click();
			}
		} );
	}

	/**
	 * Build the payment-state query string from a callback card's data
	 * attributes.
	 * @param {HTMLElement} container Card element carrying data-transaction-id/data-token.
	 * @return {string} Query string including the leading '?'.
	 */
	function paymentStateQuery( container ) {
		const transactionId = container.dataset.transactionId || '';
		const token = container.dataset.token || '';
		const params = new URLSearchParams();
		if ( transactionId ) {
			params.set( 'transaction_id', transactionId );
		}
		if ( token ) {
			params.set( 'token', token );
		}
		const query = params.toString();
		return query ? `?${ query }` : '';
	}

	/**
	 * Poll the payment-state endpoint while the "thank you, confirming with
	 * your bank" card is showing. Swaps to the confirmed card in place once
	 * paid; reloads the page on any other resolved outcome (failed/resume/
	 * retry) so the visitor sees the exact server-rendered card instead of a
	 * client-built approximation.
	 * @param {HTMLElement} container The processing card element.
	 */
	function wireProcessingCard( container ) {
		if ( ! container.dataset.transactionId ) {
			return;
		}

		wireCancelLink( container );
		const retry = container.querySelector(
			'.fair-events-get-tickets-callback-status-retry-button'
		);
		const retryWrapper = container.querySelector(
			'.fair-events-get-tickets-callback-status-retry'
		);
		const status = container.querySelector(
			'.fair-events-get-tickets-callback-status'
		);
		let polling = false;

		const showRecovery = ( message ) => {
			polling = false;
			status.textContent = message;
			retryWrapper.style.display = '';
			retry.disabled = false;
		};
		const startPolling = () => {
			if ( polling ) {
				return;
			}
			polling = true;
			retry.disabled = true;
			retryWrapper.style.display = 'none';
			pollPaymentStatus( {
				path: `${ PAYMENT_STATE_PATH }${ paymentStateQuery(
					container
				) }`,
				onConfirmed: ( response ) =>
					swapToConfirmedCard( container, response ),
				onFailed: () => window.location.reload(),
				onProcessing: ( response ) => {
					if (
						response.state === 'resume' ||
						response.state === 'retry'
					) {
						window.location.reload();
					}
				},
				onExhausted: () =>
					showRecovery(
						__(
							'Payment confirmation is taking longer than expected. You can check again or cancel and start over.',
							'fair-events'
						)
					),
				onError: () =>
					showRecovery(
						__(
							'We could not check your payment status. Please check again or cancel and start over.',
							'fair-events'
						)
					),
			} );
		};
		retry.addEventListener( 'click', startPolling );
		startPolling();
	}

	/**
	 * Replace the processing card's contents with the paid confirmation.
	 * @param {HTMLElement} container The processing card element.
	 * @param {Object}      response  payment-state response.
	 */
	function swapToConfirmedCard( container, response ) {
		container.classList.remove(
			'fair-events-get-tickets-callback-processing'
		);
		container.classList.add( 'fair-events-get-tickets-callback-confirmed' );
		container.innerHTML = '';

		const icon = document.createElement( 'div' );
		icon.className = 'fair-events-get-tickets-callback-icon';
		icon.setAttribute( 'aria-hidden', 'true' );
		icon.textContent = '✓';
		container.appendChild( icon );

		const heading = document.createElement( 'h2' );
		heading.className = 'fair-events-get-tickets-callback-heading';
		heading.textContent = __( 'Payment confirmed', 'fair-events' );
		container.appendChild( heading );

		if ( response.amount ) {
			const amountEl = document.createElement( 'p' );
			amountEl.className = 'fair-events-get-tickets-callback-amount';
			amountEl.textContent = `${ __(
				'Amount paid:',
				'fair-events'
			) } ${ formatMoney( response.amount, response.currency ) }`;
			container.appendChild( amountEl );
		}

		const purchase = buildPurchaseSummary( response.tickets );
		if ( purchase ) {
			container.appendChild( purchase );
		}

		const emailEl = document.createElement( 'p' );
		emailEl.className = 'fair-events-get-tickets-callback-email';
		emailEl.textContent = __(
			'A confirmation email is on its way. You can close this page.',
			'fair-events'
		);
		container.appendChild( emailEl );

		const returnEl = document.createElement( 'p' );
		returnEl.className = 'fair-events-get-tickets-callback-return';
		const returnLink = document.createElement( 'a' );
		returnLink.href = signupFormUrl();
		returnLink.textContent = __( 'Back to the signup form', 'fair-events' );
		returnEl.appendChild( returnLink );
		container.appendChild( returnEl );
	}

	/**
	 * The page's own address without the return-from-payment parameters and
	 * without a fragment, so following it loads the signup form afresh: the
	 * tickets now held, and a form ready for another purchase.
	 * @return {string} URL.
	 */
	function signupFormUrl() {
		const url = new URL( window.location.href );
		url.searchParams.delete( 'fair_payment_callback' );
		url.searchParams.delete( 'transaction_id' );
		url.searchParams.delete( 'token' );
		url.hash = '';
		return url.toString();
	}

	/**
	 * List the tickets of one purchase — each ticket's type and the
	 * activities chosen for it — matching the markup
	 * FairEvents\Services\SignupFieldsetRenderer::purchase_summary() renders.
	 * @param {Array|undefined} tickets Entries of { ticket_type, activities }.
	 * @return {HTMLElement|null} The summary, or null without tickets.
	 */
	function buildPurchaseSummary( tickets ) {
		if ( ! Array.isArray( tickets ) || tickets.length === 0 ) {
			return null;
		}
		const wrapper = document.createElement( 'div' );
		wrapper.className = 'fair-events-get-tickets-callback-purchase';

		const label = document.createElement( 'p' );
		label.className = 'fair-events-get-tickets-callback-purchase-label';
		label.textContent = __( 'This purchase:', 'fair-events' );
		wrapper.appendChild( label );

		const list = document.createElement( 'ul' );
		list.className = 'fair-events-get-tickets-callback-purchase-tickets';
		tickets.forEach( function ( ticket ) {
			const item = document.createElement( 'li' );
			item.textContent =
				ticket.ticket_type || __( 'Ticket', 'fair-events' );
			if (
				Array.isArray( ticket.activities ) &&
				ticket.activities.length
			) {
				const activities = document.createElement( 'ul' );
				ticket.activities.forEach( function ( name ) {
					const activity = document.createElement( 'li' );
					activity.textContent = name;
					activities.appendChild( activity );
				} );
				item.appendChild( activities );
			}
			list.appendChild( item );
		} );
		wrapper.appendChild( list );
		return wrapper;
	}

	/**
	 * Wire a resume/retry card's "Retry payment" button, if present (the
	 * resume card links straight to its existing checkout_url instead).
	 * @param {HTMLElement} container The resume/retry card element.
	 */
	function wireRetryButton( container ) {
		const button = container.querySelector(
			'.fair-events-get-tickets-callback-retry-button'
		);
		if ( ! button ) {
			return;
		}

		const messageContainer = container.querySelector(
			'.fair-events-get-tickets-callback-message'
		);

		button.addEventListener( 'click', function () {
			initiatePayment( {
				apiPath: '/fair-events/v1/get-tickets/retry-payment',
				data: {
					transaction_id: Number.parseInt(
						container.dataset.transactionId,
						10
					),
					token: container.dataset.token || '',
				},
				button,
				loadingText: __( 'Redirecting…', 'fair-events' ),
				defaultErrorMessage: __(
					'Could not start the retry. Please try again.',
					'fair-events'
				),
				onError: ( message ) => {
					showMessage(
						messageContainer,
						message,
						'error',
						CSS_PREFIX
					);
				},
			} )
				.then( function ( response ) {
					// The payment had been made after all.
					if ( response && response.state === 'confirmed' ) {
						swapToConfirmedCard( container, response );
					}
				} )
				.catch( function () {
					// Error already surfaced via onError.
				} );
		} );
	}

	/**
	 * Wire a resume/retry card's "Cancel and start over" link so it clears
	 * the pending_payment hold (and the session cookie) server-side before
	 * reloading with the callback params stripped — without this, the
	 * direct-navigation fallback would resurrect the same checkout on the
	 * next load.
	 * @param {HTMLElement} container The resume/retry card element.
	 */
	function wireCancelLink( container ) {
		const link = container.querySelector(
			'.fair-events-get-tickets-callback-cancel-link'
		);
		if ( ! link ) {
			return;
		}

		let cancelling = false;
		link.addEventListener( 'click', function ( event ) {
			event.preventDefault();
			if ( cancelling ) {
				return;
			}
			cancelling = true;
			const originalText = link.textContent;
			link.textContent = __( 'Cancelling…', 'fair-events' );
			link.setAttribute( 'aria-disabled', 'true' );
			const messageContainer = container.querySelector(
				'.fair-events-get-tickets-callback-message'
			);

			apiFetch( {
				path: '/fair-events/v1/get-tickets/cancel-payment',
				method: 'POST',
				data: {
					transaction_id: Number.parseInt(
						container.dataset.transactionId,
						10
					),
					token: container.dataset.token || '',
				},
			} )
				.then( function ( response ) {
					if ( response.state === 'confirmed' ) {
						swapToConfirmedCard( container, response );
						return;
					}
					const url = new URL( window.location.href );
					url.searchParams.delete( 'fair_payment_callback' );
					url.searchParams.delete( 'transaction_id' );
					url.searchParams.delete( 'token' );
					window.location.href = url.toString();
				} )
				.catch( function ( error ) {
					cancelling = false;
					link.textContent = originalText;
					link.removeAttribute( 'aria-disabled' );
					showMessage(
						messageContainer,
						extractErrorMessage(
							error,
							__(
								'Could not cancel this payment. Please try again.',
								'fair-events'
							)
						),
						'error',
						CSS_PREFIX
					);
				} );
		} );
	}

	function setupForm( form ) {
		// A form is set up once: a second submit listener would send every
		// purchase twice, each with a checkout key of its own.
		if ( wiredElements.has( form ) ) {
			return;
		}
		wiredElements.add( form );

		// One key per intended purchase (#1534): kept while the same purchase
		// is submitted again, so a repeated request cannot buy twice.
		const checkoutKeys = createCheckoutKeyStore();
		const state = getFormState( form );
		// Viewer-context hydration follows for every block with an event date;
		// the form stays unavailable until it settles.
		const block = form.closest( '.fair-events-get-tickets' );
		state.viewerContextLoading =
			!! block &&
			Number.parseInt( block.dataset.eventDateId || '0', 10 ) > 0;
		// Fixed for the life of this form: leaving the mode replaces it.
		state.registeringAnother =
			!! block && getBlockState( block ).registeringAnother;

		form.addEventListener( 'submit', function ( e ) {
			e.preventDefault();

			if (
				state.processing ||
				state.completed ||
				// The form's own alert explains why it can't be sent.
				state.questionKeyConflict ||
				// Another person's form is never sent before the server
				// resolved their own ticket types and prices.
				( state.registeringAnother && state.viewerContextLoading ) ||
				! validateForm( form )
			) {
				return;
			}

			const data = collectFormData( form );
			data.idempotency_key = checkoutKeys.keyFor( data );

			state.processing = true;
			renderFormState( form );
			submitForm( form, data, checkoutKeys ).then( function ( outcome ) {
				// A purchase on its way to checkout stays in processing until
				// the browser leaves the page.
				if ( outcome === 'redirecting' ) {
					return;
				}
				if ( outcome === 'completed' ) {
					// This purchase is done. Whatever is bought next is another
					// purchase and takes a key of its own, even with the very
					// same selection.
					checkoutKeys.reset();
					if ( state.registeringAnother && block ) {
						// The other person is registered: back to the viewer's
						// own ticket, with the confirmation left in place.
						showFreshForm( block, false, { keepMessage: true } );
						return;
					}
					state.completed = true;
				}
				state.processing = false;
				// A refused purchase may mean places ran out since the page
				// loaded: show what the server named at once, then fetch the
				// availability as it is now. The buyer submits the revised
				// selection themselves. A rejected nonce fetches nothing:
				// apiFetch would quietly fetch a fresh nonce to retry it, and
				// the buyer is asked to refresh the page instead.
				if ( outcome === 'rejected' ) {
					applyShortage( form );
					refreshSignupState( form );
					if ( ! state.sessionStale ) {
						refreshAvailability( form );
					}
				} else {
					renderFormState( form );
				}
			} );
		} );

		// The server's description of the series dates, read once; later
		// changes come from viewer-context responses.
		setSeriesCoverage( form, form.dataset.seriesCoverage || null );
		// What the form can still sell, read once the same way.
		setPurchaseAvailability(
			form,
			form.dataset.purchaseAvailability || null
		);

		wireTicketTypeInputs( form );
		wireInstancePickerInputs( form );
		wireTicketOptionInputs( form );

		const occurrenceSelect = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		if ( occurrenceSelect ) {
			occurrenceSelect.addEventListener( 'change', function () {
				state.limitNote = '';
				refreshSignupState( form );
			} );
		}

		const quantityField = form.querySelector( 'input[name="quantity"]' );
		if ( quantityField ) {
			quantityField.addEventListener( 'input', function () {
				state.limitNote = '';
				refreshSignupState( form );
			} );
		}

		wireAddActivities( form.closest( '.fair-events-get-tickets' ) );
		wireNotYouButton( form.querySelector( '.fair-events-not-you-button' ) );
		setupQuestionnaire( form );

		refreshSignupState( form );
	}

	/**
	 * Wire the ticket-type radios' change listener. Reusable both at initial
	 * setup and after a viewer-context swap replaces the fieldset (#1300).
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function wireTicketTypeInputs( form ) {
		form.querySelectorAll( 'input[name="ticket_type_id"]' ).forEach(
			function ( field ) {
				field.addEventListener( 'change', function () {
					const state = getFormState( form );
					state.typeChosen = true;
					state.limitNote = '';
					refreshSignupState( form );
				} );
			}
		);
	}

	/**
	 * Wire the multi-occurrence checkbox picker's change listener, if present.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function wireInstancePickerInputs( form ) {
		const instancePicker = form.querySelector(
			'.fair-events-instance-picker'
		);
		if ( ! instancePicker ) {
			return;
		}
		instancePicker
			.querySelectorAll( 'input[name="event_date_ids[]"]' )
			.forEach( function ( checkbox ) {
				checkbox.addEventListener( 'change', function () {
					getFormState( form ).limitNote = '';
					refreshSignupState( form );
				} );
			} );
	}

	/**
	 * Wire the activities (ticket options) checkboxes' change listener, if
	 * present. Reusable both at initial setup and after a viewer-context
	 * swap replaces the fieldset (#1300).
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function wireTicketOptionInputs( form ) {
		const ticketOptions = form.querySelector(
			'.fair-events-ticket-options'
		);
		if ( ! ticketOptions ) {
			return;
		}
		ticketOptions
			.querySelectorAll( 'input[name="ticket_option_ids[]"]' )
			.forEach( function ( checkbox ) {
				checkbox.addEventListener( 'change', function () {
					refreshSignupState( form );
				} );
			} );
	}

	/**
	 * Normalize A la carta quotes (render.php's data-a-la-carta-quotes, a
	 * viewer-context a_la_carta_quotes, or a quote_changed error's quote).
	 * @param {Object|string|undefined} raw Quotes by ticket type ID, or their JSON.
	 * @return {Object} { [ticketTypeId]: { revision, basePrice, activities: { [optionId]: number } } }
	 */
	function parseALaCartaQuotes( raw ) {
		let quotes = raw;
		if ( typeof raw === 'string' ) {
			try {
				quotes = JSON.parse( raw );
			} catch {
				return {};
			}
		}
		if (
			! quotes ||
			typeof quotes !== 'object' ||
			Array.isArray( quotes )
		) {
			return {};
		}

		const parsed = {};
		Object.keys( quotes ).forEach( function ( typeId ) {
			const quote = quotes[ typeId ];
			if ( ! quote || typeof quote.revision !== 'string' ) {
				return;
			}
			const activities = {};
			Object.keys( quote.activities || {} ).forEach( function ( id ) {
				activities[ id ] =
					Number.parseFloat( quote.activities[ id ] ) || 0;
			} );
			parsed[ typeId ] = {
				revision: quote.revision,
				basePrice: Number.parseFloat( quote.base_price ) || 0,
				activities,
			};
		} );
		return parsed;
	}

	/**
	 * The quote of the selected ticket type, when it is an A la carta ticket.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {Object|null} { revision, basePrice, activities }, or null for any other ticket.
	 */
	function getSelectedQuote( form ) {
		const selected = getSelectedTicketTypeOption( form );
		if ( ! selected || selected.dataset.kind !== 'a_la_carta' ) {
			return null;
		}
		return getFormState( form ).aLaCarta.quotes[ selected.value ] || null;
	}

	/**
	 * What an activity costs with the selected ticket. An A la carta ticket
	 * sells only the activities its quote lists, at the quote's prices; any
	 * other ticket sells the event-wide ones at their rendered prices.
	 * @param {HTMLFormElement}  form  The get-tickets form.
	 * @param {HTMLInputElement} input An activity checkbox.
	 * @return {number|null} The price, or null when the ticket does not sell it.
	 */
	function getActivityPrice( form, input ) {
		const selected = getSelectedTicketTypeOption( form );
		if ( selected && selected.dataset.kind === 'a_la_carta' ) {
			const quote = getSelectedQuote( form );
			return quote && input.value in quote.activities
				? quote.activities[ input.value ]
				: null;
		}
		return input.dataset.legacyOffered === '0'
			? null
			: Number.parseFloat( input.dataset.optionPrice ) || 0;
	}

	/**
	 * Replace the form's A la carta quotes with the server's current ones and
	 * redraw everything priced from them.
	 * @param {HTMLFormElement} form   The get-tickets form.
	 * @param {Object}          quotes Quotes by ticket type ID, as the server sends them.
	 */
	function applyALaCartaQuotes( form, quotes ) {
		getFormState( form ).aLaCarta.quotes = parseALaCartaQuotes( quotes );
		refreshSignupState( form );
	}

	/**
	 * Show each activity as the selected ticket sells it: only the ones it
	 * offers, with the price it asks, and a per-ticket subtotal. A selection
	 * the ticket no longer sells is dropped and named to the buyer.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function syncALaCartaOptions( form ) {
		const state = getFormState( form );
		const quote = getSelectedQuote( form );
		const block = form.closest( '.fair-events-get-tickets' );
		const currency = block?.dataset.currency || 'EUR';
		const showPrices = block?.dataset.showOptionPrices !== '0';

		getActivityFieldsets( form ).forEach( function ( fieldset ) {
			let total = quote ? quote.basePrice : 0;

			fieldset
				.querySelectorAll( 'input[type="checkbox"]' )
				.forEach( function ( input ) {
					const label = input.closest( 'label' );
					const price = getActivityPrice( form, input );
					const offered = price !== null;

					if ( label ) {
						label.hidden = ! offered;
						label.classList.toggle(
							'fair-events-ticket-option-unoffered',
							! offered
						);
					}
					if ( ! offered && input.checked ) {
						input.checked = false;
						const name = input.dataset.optionName || '';
						if (
							name &&
							! state.aLaCarta.dropped.includes( name )
						) {
							state.aLaCarta.dropped.push( name );
						}
					}
					if ( input.checked && offered && quote ) {
						total += price;
					}

					syncALaCartaPriceTag(
						label,
						quote && offered ? price : null,
						{
							currency,
							showPrices,
						}
					);
				} );

			syncALaCartaSubtotal( fieldset, quote ? total : null, currency );
		} );

		syncALaCartaNotice( form );
	}

	/**
	 * The price an A la carta ticket asks for one activity, beside its name.
	 * @param {HTMLElement|null} label  The activity's label.
	 * @param {number|null}      price  The price, or null when the ticket is not an A la carta ticket.
	 * @param {Object}           config { currency, showPrices }.
	 */
	function syncALaCartaPriceTag( label, price, { currency, showPrices } ) {
		if ( ! label ) {
			return;
		}
		const text = label.querySelector( '.fair-events-ticket-option-text' );
		let tag = label.querySelector( '.fair-events-a-la-carta-price' );
		const legacyTag = label.querySelector(
			'.fair-events-ticket-option-addon'
		);

		if ( price === null || ! showPrices || ! text ) {
			tag?.remove();
			return;
		}
		if ( legacyTag ) {
			legacyTag.style.display = 'none';
		}
		if ( ! tag ) {
			tag = document.createElement( 'span' );
			tag.className = 'fair-events-a-la-carta-price';
			text.appendChild( tag );
		}
		tag.textContent =
			price === 0
				? __( 'Free', 'fair-events' )
				: formatMoneyInline( price, currency );
	}

	/**
	 * One ticket's subtotal: its base price plus the activities it selected.
	 * @param {HTMLElement}  fieldset One ticket's activities fieldset.
	 * @param {number|null}  total    The subtotal, or null when the ticket is not an A la carta ticket.
	 * @param {string}       currency Currency code.
	 */
	function syncALaCartaSubtotal( fieldset, total, currency ) {
		let line = fieldset.querySelector( '.fair-events-a-la-carta-subtotal' );
		if ( total === null ) {
			line?.remove();
			return;
		}
		if ( ! line ) {
			line = document.createElement( 'p' );
			line.className = 'fair-events-a-la-carta-subtotal';
			fieldset.appendChild( line );
		}
		line.textContent = sprintf(
			/* translators: %s: formatted amount of one ticket with its activities */
			__( 'Ticket subtotal: %s', 'fair-events' ),
			formatMoneyInline( Math.round( total * 100 ) / 100, currency )
		);
	}

	/**
	 * Tell the buyer which of their activities the ticket no longer sells.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function syncALaCartaNotice( form ) {
		const { dropped } = getFormState( form ).aLaCarta;
		const base = getBaseActivityFieldset( form );
		let notice = form.querySelector( '.fair-events-a-la-carta-notice' );

		if ( ! dropped.length || ! base ) {
			notice?.remove();
			return;
		}
		if ( ! notice ) {
			notice = document.createElement( 'p' );
			notice.className = 'fair-events-a-la-carta-notice';
			notice.setAttribute( 'role', 'status' );
			( base.closest( '.form-row' ) || base ).before( notice );
		}
		notice.textContent = sprintf(
			/* translators: %s: names of the activities, separated by commas */
			__( 'No longer available with this ticket: %s.', 'fair-events' ),
			dropped.join( ', ' )
		);
	}

	/**
	 * Recompute every selection-dependent piece of UI (occurrence/instance
	 * picker, ticket-options fieldset, submit gate) in one pass. Wired to every
	 * input whose change can affect any of them, so the instance and activity
	 * gates always compose correctly regardless of which one changed.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function refreshSignupState( form ) {
		renderTicketAvailability( form );
		renderSeriesDates( form );
		updateInstancePicker( form );
		applyPurchaseLimit( form );
		syncTicketActivityFieldsets( form );
		syncALaCartaOptions( form );
		updateTicketOptions( form );
		updateCheckoutTotal( form );
		renderFormState( form );
	}

	/**
	 * Places left from a server payload: a whole number, or null when
	 * unlimited or not given.
	 * @param {number|string|null|undefined} value Payload value.
	 * @return {number|null} Places left.
	 */
	function parseRemaining( value ) {
		if ( value === null || value === undefined || value === '' ) {
			return null;
		}
		const number = Number.parseInt( value, 10 );
		return Number.isNaN( number ) ? null : Math.max( 0, number );
	}

	/**
	 * Normalize a server purchase-availability payload (render.php's
	 * data-purchase-availability, or a viewer-context purchase_availability).
	 * @param {Object|string|null} raw Payload, or its JSON.
	 * @return {Object|null} { maxTickets, eventDate, ticketTypes }, or null when there is none.
	 */
	function parsePurchaseAvailability( raw ) {
		let availability = raw;
		if ( typeof raw === 'string' ) {
			try {
				availability = JSON.parse( raw );
			} catch {
				return null;
			}
		}
		if ( ! availability || typeof availability !== 'object' ) {
			return null;
		}
		const ticketTypes = {};
		Object.entries( availability.ticket_types || {} ).forEach(
			( [ id, remaining ] ) => {
				ticketTypes[ Number.parseInt( id, 10 ) ] =
					parseRemaining( remaining );
			}
		);
		return {
			maxTickets:
				Number.parseInt( availability.max_tickets, 10 ) || MAX_TICKETS,
			eventDate: parseRemaining( availability.event_date ),
			ticketTypes,
		};
	}

	/**
	 * Replace the form's availability with the server's latest description.
	 * Ignored once a purchase is under way or done, like the series dates.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @param {Object|string}   raw  Server payload.
	 * @return {boolean} Whether the state changed.
	 */
	function setPurchaseAvailability( form, raw ) {
		const state = getFormState( form );
		const availability = parsePurchaseAvailability( raw );
		if ( ! availability || state.processing || state.completed ) {
			return false;
		}
		state.availability = availability;
		return true;
	}

	/**
	 * Apply the shortage a refused checkout named, before the fresh
	 * availability arrives: the ticket type or date it names has only the
	 * places the server said are left.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function applyShortage( form ) {
		const state = getFormState( form );
		const shortage = state.shortage;
		state.shortage = null;
		if ( ! shortage ) {
			return;
		}
		const remaining = parseRemaining( shortage.data.remaining );
		if ( remaining === null ) {
			return;
		}
		if ( shortage.code === 'ticket_type_sold_out' ) {
			const typeId = Number.parseInt( shortage.data.ticket_type_id, 10 );
			if ( state.availability && typeId ) {
				state.availability.ticketTypes[ typeId ] = remaining;
			}
			return;
		}
		const dateId = Number.parseInt( shortage.data.event_date_id, 10 );
		const date = state.series?.dates.find( ( item ) => item.id === dateId );
		if ( date ) {
			date.remaining = remaining;
			date.full = remaining === 0;
		} else if ( state.availability && ! state.series ) {
			state.availability.eventDate = remaining;
		}
	}

	/**
	 * Most tickets one purchase may hold.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {number} Limit.
	 */
	function getMaxTickets( form ) {
		return getFormState( form ).availability?.maxTickets || MAX_TICKETS;
	}

	/**
	 * Places left of a ticket type, null when unlimited or unknown.
	 * @param {Object} state  The form's state.
	 * @param {string} typeId Ticket type ID.
	 * @return {number|null} Places left.
	 */
	function remainingForType( state, typeId ) {
		const remaining =
			state.availability?.ticketTypes[ Number.parseInt( typeId, 10 ) ];
		return remaining === undefined ? null : remaining;
	}

	/**
	 * The series dates a ticket type can use: the dates a whole-series pass
	 * covers, or every listed date for a ticket bought per date.
	 * @param {Object}           state The form's state.
	 * @param {HTMLInputElement} radio Ticket type radio.
	 * @return {Object[]} Series dates.
	 */
	function usableSeriesDates( state, radio ) {
		if ( radio?.dataset.recurrenceScope !== 'whole_series' ) {
			return state.series.dates;
		}
		return state.series.dates.filter( ( date ) =>
			state.series.wholeSeries.includes( date.id )
		);
	}

	/**
	 * Whether a ticket type can't be bought at all right now: its own places
	 * are gone, its date is full, every series date it could be bought for
	 * is full, or a date a whole-series pass covers is full. Mirrors
	 * PurchaseAvailability::is_sold_out().
	 * @param {HTMLFormElement}  form  The get-tickets form.
	 * @param {HTMLInputElement} radio Ticket type radio.
	 * @return {boolean} True when sold out.
	 */
	function isTicketTypeSoldOut( form, radio ) {
		const state = getFormState( form );
		if ( ! state.availability ) {
			return false;
		}
		const left = remainingForType( state, radio.value );
		if ( left !== null && left <= 0 ) {
			return true;
		}
		if ( ! state.series ) {
			return state.availability.eventDate === 0;
		}
		const dates = usableSeriesDates( state, radio );
		// A pass takes a place on every date it covers; a ticket for one or
		// several dates needs one date with a place.
		if ( radio.dataset.recurrenceScope === 'whole_series' ) {
			return dates.some( ( date ) => date.full );
		}
		return dates.length > 0 && dates.every( ( date ) => date.full );
	}

	/**
	 * Whether nothing the form lists can be bought: every ticket type is sold
	 * out, or — without ticket types — the date or every series date is full.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when sold out.
	 */
	function isFormSoldOut( form ) {
		const state = getFormState( form );
		if ( ! state.availability ) {
			return false;
		}
		const radios = Array.from(
			form.querySelectorAll( 'input[name="ticket_type_id"]' )
		);
		if ( radios.length ) {
			return radios.every( ( radio ) =>
				isTicketTypeSoldOut( form, radio )
			);
		}
		if ( state.series ) {
			return (
				state.series.dates.length > 0 &&
				state.series.dates.every( ( date ) => date.full )
			);
		}
		return state.availability.eventDate === 0;
	}

	/**
	 * Show each ticket type's availability: a sold-out type stays listed
	 * with its label and cannot be chosen. A selection that sold out is
	 * cleared; a default one moves to the first type that can be bought.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function renderTicketAvailability( form ) {
		const state = getFormState( form );
		const radios = Array.from(
			form.querySelectorAll( 'input[name="ticket_type_id"]' )
		);
		radios.forEach( function ( radio ) {
			const soldOut = isTicketTypeSoldOut( form, radio );
			radio.disabled =
				soldOut || radio.dataset.paymentsUnavailable === '1';
			if ( radio.disabled && radio.checked ) {
				radio.checked = false;
			}
			const label = radio.closest( 'label' );
			label?.classList.toggle( 'is-sold-out', soldOut );
			const tag = label?.querySelector(
				'.fair-events-ticket-option-sold-out'
			);
			if ( tag ) {
				tag.hidden = ! soldOut;
			}
		} );

		if (
			! state.typeChosen &&
			radios.length &&
			! radios.some( ( radio ) => radio.checked )
		) {
			const first = radios.find( ( radio ) => ! radio.disabled );
			if ( first ) {
				first.checked = true;
			}
		}

		const notice = form.querySelector( '.fair-events-sold-out-notice' );
		if ( notice ) {
			notice.hidden = ! isFormSoldOut( form );
		}
	}

	/**
	 * How many tickets the current choice allows: at most the purchase
	 * limit, the selected type's places left and, for each date the ticket
	 * takes a place on, that date's places left. For a ticket bought per
	 * date, the number of dates that can be chosen. An unlimited value adds
	 * no restriction.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {number} Limit, 0 when nothing can be bought.
	 */
	function getPurchaseLimit( form ) {
		const state = getFormState( form );
		let limit = getMaxTickets( form );
		const consider = function ( remaining ) {
			if ( remaining !== null && remaining !== undefined ) {
				limit = Math.min( limit, remaining );
			}
		};

		const radio = getSelectedTicketTypeOption( form );
		if ( radio ) {
			consider( remainingForType( state, radio.value ) );
		}

		if ( ! state.series ) {
			consider( state.availability?.eventDate );
		} else if ( isWholeSeriesSelected( form ) ) {
			usableSeriesDates( state, radio ).forEach( ( date ) =>
				consider( date.remaining )
			);
		} else if ( ! isMultipleInstancesSelected( form ) ) {
			const select = form.querySelector(
				'select[name="event_date_id_single"]'
			);
			const chosen = select
				? state.series.dates.find(
						( date ) =>
							date.id === Number.parseInt( select.value, 10 )
					)
				: null;
			consider( chosen?.remaining );
		}

		return Math.max( 0, limit );
	}

	/**
	 * Whether the current choice can be bought at all: a listed ticket type
	 * is selected, and the choice has a place left.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when available.
	 */
	function isSelectionAvailable( form ) {
		if ( isFormSoldOut( form ) ) {
			return false;
		}
		const hasTypes = !! form.querySelector(
			'input[name="ticket_type_id"]'
		);
		if ( hasTypes && ! getSelectedTicketTypeOption( form ) ) {
			return false;
		}
		return getPurchaseLimit( form ) >= 1;
	}

	/**
	 * Keep the quantity — or, for a ticket bought per date, the chosen
	 * dates — within the current limit, and say so when a choice had to be
	 * brought down.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function applyPurchaseLimit( form ) {
		const state = getFormState( form );
		const limit = getPurchaseLimit( form );

		if ( isMultipleInstancesSelected( form ) ) {
			const boxes = Array.from(
				form.querySelectorAll( 'input[name="event_date_ids[]"]' )
			);
			const checked = boxes.filter( ( box ) => box.checked );
			if ( checked.length > limit ) {
				checked.slice( limit ).forEach( ( box ) => {
					box.checked = false;
				} );
				state.limitNote = sprintf(
					/* translators: %d: most dates that can be chosen */
					_n(
						'Only %d date can be chosen for this ticket, so the later dates were removed.',
						'Only %d dates can be chosen for this ticket, so the later dates were removed.',
						limit,
						'fair-events'
					),
					limit
				);
			}
			const atLimit =
				boxes.filter( ( box ) => box.checked ).length >= limit;
			boxes.forEach( ( box ) => {
				if ( atLimit && ! box.checked ) {
					box.disabled = true;
				}
			} );
			renderLimitNote(
				form,
				'.fair-events-instance-limit-note',
				state.limitNote ||
					( atLimit && limit > 0
						? sprintf(
								/* translators: %d: most dates that can be chosen */
								_n(
									'You can choose up to %d date for this ticket.',
									'You can choose up to %d dates for this ticket.',
									limit,
									'fair-events'
								),
								limit
							)
						: '' )
			);
			return;
		}

		renderLimitNote( form, '.fair-events-instance-limit-note', '' );
		const quantityField = form.querySelector( 'input[name="quantity"]' );
		if ( quantityField ) {
			quantityField.max = String( Math.max( 1, limit ) );
			const quantity = Number.parseInt( quantityField.value, 10 );
			if ( limit >= 1 && quantity > limit ) {
				quantityField.value = String( limit );
				state.limitNote = sprintf(
					/* translators: 1: most tickets available for the chosen ticket and date */
					_n(
						'Only %1$d ticket is available for this choice, so the quantity was changed to %1$d.',
						'Only %1$d tickets are available for this choice, so the quantity was changed to %1$d.',
						limit,
						'fair-events'
					),
					limit
				);
			}
		}
		renderLimitNote( form, '.fair-events-quantity-note', state.limitNote );
	}

	/**
	 * Show or hide one of the limit notes.
	 * @param {HTMLFormElement} form     The get-tickets form.
	 * @param {string}          selector Note element selector.
	 * @param {string}          text     Note, '' for none.
	 */
	function renderLimitNote( form, selector, text ) {
		const note = form.querySelector( selector );
		if ( note ) {
			note.hidden = ! text;
			note.textContent = text;
		}
	}

	/**
	 * The form's state model, created on first use.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {Object} State: viewerContextLoading, viewerContextApplied, processing, completed, registeringAnother, submitLabel, series, seriesRequest, questionKeyConflict.
	 */
	function getFormState( form ) {
		let state = formStates.get( form );
		if ( ! state ) {
			const submitButton = form.querySelector( 'button[type="submit"]' );
			state = {
				viewerContextLoading: false,
				viewerContextApplied: false,
				processing: false,
				completed: false,
				registeringAnother: false,
				submitLabel: submitButton ? submitButton.textContent : '',
				// The series' dates as the server last described them —
				// { dates: [{ id, label, full, signedUp }], wholeSeries: [ids] }
				// — or null when the form offers no series dates.
				series: null,
				// Tells the latest series-dates refresh from earlier ones.
				seriesRequest: 0,
				// What the form can still sell, as the server last described
				// it — { maxTickets, eventDate, ticketTypes } (places left,
				// null when unlimited) — or null when it has not said.
				availability: null,
				// Whether the buyer picked a ticket type themselves: only a
				// default choice moves on its own when it sells out.
				typeChosen: false,
				// Why the quantity or dates were just brought within the
				// limit, until the buyer changes the selection again.
				limitNote: '',
				// The shortage a refused checkout named, applied once the
				// purchase attempt has settled.
				shortage: null,
				// Whether the last attempt was refused for a stale nonce.
				sessionStale: false,
				// A question key is used twice in this form (#2577): the
				// server says so once in the markup, and the form never
				// submits, so neither answer can overwrite the other.
				questionKeyConflict: form.dataset.questionKeyConflict === '1',
				// What each A la carta ticket costs right now (#2600), by
				// ticket type ID: { revision, basePrice, activities }. Starts
				// from the rendered page and is replaced by the server's
				// current quotes, which a cached page may not match. The
				// names of activities a refresh took away from the buyer's
				// selection are kept until they have been told.
				aLaCarta: {
					quotes: parseALaCartaQuotes(
						form.closest( '.fair-events-get-tickets' )?.dataset
							.aLaCartaQuotes
					),
					dropped: [],
				},
			};
			formStates.set( form, state );
		}
		return state;
	}

	/**
	 * Normalize a server series-coverage payload (render.php's
	 * data-series-coverage, or a viewer-context series_coverage).
	 * @param {Object|string|null} raw Payload, or its JSON.
	 * @return {Object|null} { dates, wholeSeries }, or null when there is none.
	 */
	function parseSeriesCoverage( raw ) {
		let coverage = raw;
		if ( typeof raw === 'string' ) {
			try {
				coverage = JSON.parse( raw );
			} catch {
				return null;
			}
		}
		if ( ! coverage || ! Array.isArray( coverage.dates ) ) {
			return null;
		}
		return {
			dates: coverage.dates.map( ( date ) => ( {
				id: Number.parseInt( date.id, 10 ),
				label: String( date.label || '' ),
				full: !! date.full,
				signedUp: !! date.signed_up,
				remaining: parseRemaining( date.remaining ),
			} ) ),
			wholeSeries: ( coverage.whole_series || [] ).map( ( id ) =>
				Number.parseInt( id, 10 )
			),
		};
	}

	/**
	 * Replace the form's series dates with the server's latest description.
	 * Ignored once a purchase is under way or done: the dates it was made
	 * for stay as they were shown.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @param {Object|string}   raw  Server payload.
	 * @return {boolean} Whether the state changed.
	 */
	function setSeriesCoverage( form, raw ) {
		const state = getFormState( form );
		const series = parseSeriesCoverage( raw );
		if ( ! series || state.processing || state.completed ) {
			return false;
		}
		state.series = series;
		return true;
	}

	/**
	 * Fetch the series dates and places again — after a rejected checkout,
	 * a date or ticket type may have filled up since the page loaded. Only
	 * the latest request applies.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function refreshAvailability( form ) {
		const state = getFormState( form );
		const block = form.closest( '.fair-events-get-tickets' );
		const eventDateId = block
			? Number.parseInt( block.dataset.eventDateId || '0', 10 )
			: 0;
		if ( ( ! state.series && ! state.availability ) || ! eventDateId ) {
			return;
		}

		const request = ++state.seriesRequest;
		const params = new URLSearchParams( { event_date_id: eventDateId } );
		if ( state.registeringAnother ) {
			params.set( 'register_another_person', '1' );
		} else if ( form.dataset.participantToken ) {
			params.set( 'participant_token', form.dataset.participantToken );
		}
		apiFetch( { path: `${ VIEWER_CONTEXT_PATH }?${ params.toString() }` } )
			.then( function ( response ) {
				if ( request !== state.seriesRequest || ! response ) {
					return;
				}
				const seriesChanged = setSeriesCoverage(
					form,
					response.series_coverage
				);
				const availabilityChanged = setPurchaseAvailability(
					form,
					response.purchase_availability
				);
				if ( seriesChanged || availabilityChanged ) {
					refreshSignupState( form );
				}
			} )
			.catch( function () {
				// The dates shown stay; checkout keeps enforcing places.
			} );
	}

	/**
	 * A series date's label with what the visitor needs to know about it.
	 * @param {Object} date Series date from the form's state.
	 * @return {string} Label.
	 */
	function seriesDateLabel( date ) {
		let label = date.label;
		if ( date.full ) {
			label += ' — ' + __( 'full', 'fair-events' );
		}
		if ( date.signedUp ) {
			label += ' — ' + __( 'already signed up', 'fair-events' );
		}
		return label;
	}

	/**
	 * Apply the form's series dates to the date controls: a full date stays
	 * listed with its reason and cannot be chosen, and a choice that became
	 * full is dropped.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function renderSeriesDates( form ) {
		const { series } = getFormState( form );
		if ( ! series ) {
			return;
		}
		const byId = new Map(
			series.dates.map( ( date ) => [ date.id, date ] )
		);

		const select = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		if ( select ) {
			Array.from( select.options ).forEach( function ( option ) {
				const date = byId.get( Number.parseInt( option.value, 10 ) );
				if ( date ) {
					option.textContent = seriesDateLabel( date );
					option.disabled = date.full;
				}
			} );
			const selected = select.options[ select.selectedIndex ];
			if ( ! selected || selected.disabled ) {
				const open = Array.from( select.options ).find(
					( option ) => ! option.disabled
				);
				if ( open ) {
					select.value = open.value;
				}
			}
		}

		form.querySelectorAll( 'input[name="event_date_ids[]"]' ).forEach(
			function ( checkbox ) {
				const date = byId.get( Number.parseInt( checkbox.value, 10 ) );
				if ( ! date ) {
					return;
				}
				checkbox.disabled = date.full;
				if ( date.full ) {
					checkbox.checked = false;
				}
				const text = checkbox
					.closest( 'label' )
					?.querySelector( '.fair-events-instance-option-text' );
				if ( text ) {
					text.textContent = seriesDateLabel( date );
				}
			}
		);

		const hasFull = series.dates.some( ( date ) => date.full );
		form.querySelectorAll( '.fair-events-date-picker-note' ).forEach(
			function ( note ) {
				note.hidden = ! hasFull;
				note.textContent = hasFull
					? __(
							'Dates marked full have no places left and can’t be selected.',
							'fair-events'
						)
					: '';
			}
		);
	}

	/**
	 * What the selected ticket covers, derived from the form's series dates
	 * and the visitor's date choices, with the reason it can't be bought yet.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {Object|null} { scope, name, dates, reason }, or null when the form offers no series dates.
	 */
	function getSeriesCoverage( form ) {
		const { series } = getFormState( form );
		if ( ! series ) {
			return null;
		}
		const byId = new Map(
			series.dates.map( ( date ) => [ date.id, date ] )
		);
		const option = getSelectedTicketTypeOption( form );
		const scope = option?.dataset.recurrenceScope || 'single_instance';
		const name =
			option?.dataset.ticketName || __( 'Your ticket', 'fair-events' );

		if ( scope === 'whole_series' ) {
			const dates = series.wholeSeries
				.map( ( id ) => byId.get( id ) )
				.filter( Boolean );
			const full = dates.filter( ( date ) => date.full );
			let reason = null;
			if ( ! dates.length ) {
				reason = __(
					'This series has no upcoming dates left to cover.',
					'fair-events'
				);
			} else if ( full.length ) {
				reason = sprintf(
					/* translators: %s: list of full dates */
					_n(
						'This ticket can’t be bought right now because a date it covers is full: %s.',
						'This ticket can’t be bought right now because dates it covers are full: %s.',
						full.length,
						'fair-events'
					),
					full.map( ( date ) => date.label ).join( '; ' )
				);
			}
			return { scope, name, dates, reason };
		}

		if ( scope === 'multiple_instances' ) {
			const min = Math.max(
				1,
				Number.parseInt( option.dataset.minInstances || '0', 10 )
			);
			const dates = Array.from(
				form.querySelectorAll(
					'input[name="event_date_ids[]"]:checked'
				)
			)
				.map( ( checkbox ) =>
					byId.get( Number.parseInt( checkbox.value, 10 ) )
				)
				.filter( Boolean );
			const open = series.dates.filter( ( date ) => ! date.full ).length;
			const maxTickets = getMaxTickets( form );
			let reason = null;
			if ( min > maxTickets ) {
				reason = sprintf(
					/* translators: 1: minimum number of dates, 2: most dates one purchase may hold */
					__(
						'This ticket needs at least %1$d dates, but one purchase can include at most %2$d. Please ask the organizer to lower the minimum.',
						'fair-events'
					),
					min,
					maxTickets
				);
			} else if ( min > getPurchaseLimit( form ) ) {
				reason = __(
					'Too few places are left for this ticket.',
					'fair-events'
				);
			} else if ( open < min ) {
				reason = __(
					'Too few dates have places left for this ticket.',
					'fair-events'
				);
			} else if ( ! dates.length ) {
				reason = sprintf(
					/* translators: %d: minimum number of dates */
					_n(
						'No dates selected yet. Choose at least %d date.',
						'No dates selected yet. Choose at least %d dates.',
						min,
						'fair-events'
					),
					min
				);
			} else if ( dates.length < min ) {
				reason = sprintf(
					/* translators: %d: minimum number of dates */
					_n(
						'Choose at least %d date to continue.',
						'Choose at least %d dates to continue.',
						min,
						'fair-events'
					),
					min
				);
			}
			return { scope, name, dates, reason };
		}

		const select = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		const chosen = select
			? byId.get( Number.parseInt( select.value, 10 ) )
			: undefined;
		const dates = chosen && ! chosen.full ? [ chosen ] : [];
		const reason = dates.length
			? null
			: __( 'Every date is full.', 'fair-events' );
		return { scope, name, dates, reason };
	}

	/**
	 * Show what the selected ticket covers: the whole-series date list beside
	 * the ticket choices, and the summary above the total — or why the
	 * ticket can't be bought yet.
	 * @param {HTMLFormElement} form     The get-tickets form.
	 * @param {Object|null}     coverage Result of getSeriesCoverage().
	 */
	function renderSeriesCoverage( form, coverage ) {
		const listDates = function ( list, dates ) {
			list.replaceChildren(
				...dates.map( function ( date ) {
					const item = document.createElement( 'li' );
					item.textContent = seriesDateLabel( date );
					return item;
				} )
			);
		};

		const wholeSeries = form.querySelector(
			'.fair-events-series-coverage'
		);
		if ( wholeSeries ) {
			const active = !! coverage && coverage.scope === 'whole_series';
			wholeSeries.hidden = ! active;
			if ( active ) {
				listDates(
					wholeSeries.querySelector(
						'.fair-events-series-coverage-list'
					),
					coverage.dates
				);
				const note = wholeSeries.querySelector(
					'.fair-events-series-coverage-note'
				);
				note.hidden = ! coverage.dates.length;
				note.textContent = __(
					'Covers every upcoming date of the series. Dates that have already taken place are not included.',
					'fair-events'
				);
			}
		}

		const summary = form.querySelector(
			'.fair-events-signup-coverage-summary'
		);
		if ( ! summary ) {
			return;
		}
		summary.hidden = ! coverage;
		if ( ! coverage ) {
			return;
		}
		summary.querySelector(
			'.fair-events-signup-coverage-summary-heading'
		).textContent = coverage.dates.length
			? sprintf(
					/* translators: 1: ticket name, 2: number of dates */
					_n(
						'%1$s covers %2$d date:',
						'%1$s covers %2$d dates:',
						coverage.dates.length,
						'fair-events'
					),
					coverage.name,
					coverage.dates.length
				)
			: coverage.name;
		const dates = summary.querySelector(
			'.fair-events-signup-coverage-summary-dates'
		);
		dates.hidden = ! coverage.dates.length;
		listDates( dates, coverage.dates );
		const reason = summary.querySelector(
			'.fair-events-signup-coverage-summary-reason'
		);
		reason.hidden = ! coverage.reason;
		reason.textContent = coverage.reason || '';
	}

	/**
	 * Whether the form can be submitted right now: nothing is pending and
	 * both selection minimums (independent gates that must both hold) are
	 * satisfied.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when submission is available.
	 */
	function canSubmit( form ) {
		const state = getFormState( form );
		const coverage = getSeriesCoverage( form );
		return (
			! state.questionKeyConflict &&
			! state.viewerContextLoading &&
			! state.processing &&
			! state.completed &&
			( ! coverage || ! coverage.reason ) &&
			isSelectionAvailable( form ) &&
			meetsInstanceMinimum( form ) &&
			meetsActivityMinimum( form )
		);
	}

	/**
	 * Render the submit button and the checkout total from the form's state,
	 * so the total is only ever shown beside a button the visitor can use.
	 * The total's amount and data-amount stay current while it is hidden
	 * (see updateCheckoutTotal).
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function renderFormState( form ) {
		const state = getFormState( form );
		const available = canSubmit( form );

		const submitButton = form.querySelector( 'button[type="submit"]' );
		if ( submitButton ) {
			submitButton.disabled = ! available;
			submitButton.classList.toggle( 'is-disabled', ! available );
			submitButton.textContent = state.processing
				? __( 'Processing…', 'fair-events' )
				: state.submitLabel;
		}

		const totalEl = form.querySelector(
			'.fair-events-signup-checkout-total'
		);
		if ( totalEl ) {
			totalEl.hidden = ! available;
		}

		// Coverage stays visible while the total is hidden, so the visitor
		// sees why the purchase can't go ahead yet.
		renderSeriesCoverage( form, getSeriesCoverage( form ) );
		renderCompletedState( form, state );
	}

	/**
	 * Once a purchase is completed on this page, replace the form — and the
	 * list of tickets held before it, which no longer tells the whole story —
	 * with a way back to the signup form, where the new ticket is listed and
	 * another purchase can begin.
	 * @param {HTMLFormElement} form  The get-tickets form.
	 * @param {Object}          state The form's state.
	 */
	function renderCompletedState( form, state ) {
		const block = form.closest( '.fair-events-get-tickets' );
		form.hidden = state.completed;
		if ( ! block ) {
			return;
		}

		// The viewer's own tickets step aside while the form is another
		// person's, so it is never read as part of their registration.
		const existing = block.querySelector(
			'.fair-events-get-tickets-existing'
		);
		if ( existing ) {
			existing.hidden = state.completed || state.registeringAnother;
		}

		let returnEl = block.querySelector( '.fair-events-get-tickets-return' );
		if ( ! state.completed ) {
			if ( returnEl ) {
				returnEl.remove();
			}
			return;
		}
		if ( ! returnEl ) {
			returnEl = document.createElement( 'p' );
			returnEl.className = 'fair-events-get-tickets-return';
			const link = document.createElement( 'a' );
			link.href = signupFormUrl();
			link.textContent = __( 'Back to the signup form', 'fair-events' );
			returnEl.appendChild( link );
			block.appendChild( returnEl );
		}
	}

	/**
	 * The server-rendered activities fieldset: the first ticket's selection.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {HTMLElement|null} The fieldset, if present.
	 */
	function getBaseActivityFieldset( form ) {
		return form.querySelector(
			'.fair-events-ticket-options:not(.fair-events-ticket-options-copy)'
		);
	}

	/**
	 * Every activities fieldset in ticket order: the first ticket's, then one
	 * copy for each further ticket.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {HTMLElement[]} Fieldsets.
	 */
	function getActivityFieldsets( form ) {
		const base = getBaseActivityFieldset( form );
		if ( ! base ) {
			return [];
		}
		return [
			base,
			...form.querySelectorAll( '.fair-events-ticket-options-copy' ),
		];
	}

	/**
	 * Number of tickets that each need their own activity selection.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {number} Ticket count (1 when activities are not offered).
	 */
	function getActivityTicketCount( form ) {
		if (
			! hasActivityOptions( form ) ||
			! activitiesEnabled( form ) ||
			isMultipleInstancesSelected( form )
		) {
			return 1;
		}
		const quantityField = form.querySelector( 'input[name="quantity"]' );
		return quantityField
			? Math.max(
					1,
					Math.min(
						10,
						Number.parseInt( quantityField.value, 10 ) || 1
					)
				)
			: 1;
	}

	/**
	 * Give every ticket its own activities fieldset (#1697): the rendered
	 * fieldset holds the first ticket's selection, and a copy is added for
	 * each further ticket, with a control that applies the first ticket's
	 * selection to all of them. A selection is never copied silently.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function syncTicketActivityFieldsets( form ) {
		const base = getBaseActivityFieldset( form );
		let copies = form.querySelector(
			'.fair-events-ticket-activity-copies'
		);

		// A viewer-context swap replaces the rendered fieldset; copies of the
		// previous one are rebuilt from the new one.
		if ( copies && ( ! base || copies.fairEventsBase !== base ) ) {
			copies.remove();
			copies = null;
		}
		if ( ! base ) {
			return;
		}

		const legend = base.querySelector( 'legend' );
		if ( legend && legend.dataset.baseText === undefined ) {
			legend.dataset.baseText = legend.textContent;
		}

		const count = getActivityTicketCount( form );
		if ( ! copies && count > 1 ) {
			copies = document.createElement( 'div' );
			copies.className = 'fair-events-ticket-activity-copies';
			copies.fairEventsBase = base;

			const apply = document.createElement( 'button' );
			apply.type = 'button';
			apply.className = 'fair-events-ticket-activities-apply-all';
			apply.textContent = __(
				'Use the first ticket’s activities for all tickets',
				'fair-events'
			);
			apply.addEventListener( 'click', function () {
				applyFirstTicketActivities( form );
			} );
			copies.appendChild( apply );

			( base.closest( '.form-row' ) || base ).after( copies );
		}

		if ( copies ) {
			const existing = copies.querySelectorAll(
				'.fair-events-ticket-options-copy'
			);
			for ( let index = existing.length + 1; index < count; index++ ) {
				copies.appendChild(
					createActivityFieldsetCopy( form, base, index )
				);
			}
			Array.from( existing )
				.slice( Math.max( 0, count - 1 ) )
				.forEach( ( copy ) => copy.remove() );
			copies.style.display = count > 1 ? '' : 'none';
		}

		getActivityFieldsets( form ).forEach( function ( fieldset, index ) {
			const fieldsetLegend = fieldset.querySelector( 'legend' );
			if ( ! fieldsetLegend ) {
				return;
			}
			fieldsetLegend.textContent =
				count > 1
					? sprintf(
							/* translators: %d: ticket number within the purchase */
							__( 'Ticket %d: select activities', 'fair-events' ),
							index + 1
						)
					: ( legend?.dataset.baseText ??
						fieldsetLegend.textContent );
		} );
	}

	/**
	 * Copy the rendered activities fieldset for a further ticket, with its
	 * own input names and IDs and nothing selected.
	 * @param {HTMLFormElement} form  The get-tickets form.
	 * @param {HTMLElement}     base  The rendered fieldset.
	 * @param {number}          index Zero-based ticket index (1 or more).
	 * @return {HTMLElement} The copy.
	 */
	function createActivityFieldsetCopy( form, base, index ) {
		const copy = base.cloneNode( true );
		copy.classList.add( 'fair-events-ticket-options-copy' );
		copy.dataset.ticketIndex = String( index );
		copy.querySelectorAll( 'input[type="checkbox"]' ).forEach(
			function ( input ) {
				input.checked = false;
				input.name = `ticket_activities_${ index }[]`;
				if ( input.id ) {
					const label = copy.querySelector(
						`label[for="${ input.id }"]`
					);
					input.id = `${ input.id }-ticket-${ index + 1 }`;
					if ( label ) {
						label.htmlFor = input.id;
					}
				}
				input.addEventListener( 'change', function () {
					refreshSignupState( form );
				} );
			}
		);
		return copy;
	}

	/**
	 * Select the first ticket's activities on every other ticket, leaving
	 * out any activity another ticket cannot take (full or past a maximum).
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function applyFirstTicketActivities( form ) {
		const [ first, ...others ] = getActivityFieldsets( form );
		if ( ! first ) {
			return;
		}
		const chosen = Array.from(
			first.querySelectorAll( 'input[type="checkbox"]:checked' )
		).map( ( input ) => input.value );
		others.forEach( function ( fieldset ) {
			fieldset
				.querySelectorAll( 'input[type="checkbox"]' )
				.forEach( function ( input ) {
					const permanentlyFull = input
						.closest( 'label' )
						?.classList.contains(
							'fair-events-ticket-option-full'
						);
					input.checked =
						! permanentlyFull && chosen.includes( input.value );
				} );
		} );
		refreshSignupState( form );
	}

	/**
	 * Compute the amount currently payable for the form's selections,
	 * mirroring GetTicketsController's charge: the selected ticket price times
	 * the checked occurrence count ('multiple_instances') or the submitted
	 * quantity, plus checked activity prices. Discounts are already baked
	 * into the hydrated data-ticket-price/data-option-price attributes. A
	 * total reduced below zero is charged as free, so it floors at 0.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {number} The payable total, rounded to cents.
	 */
	function computeCheckoutTotal( form ) {
		const selected = getSelectedTicketTypeOption( form );
		const quote = getSelectedQuote( form );
		let unitPrice = selected
			? Number.parseFloat( selected.dataset.ticketPrice ) || 0
			: 0;
		if ( quote ) {
			unitPrice = quote.basePrice;
		}

		let count;
		if ( isMultipleInstancesSelected( form ) ) {
			count = form.querySelectorAll(
				'input[name="event_date_ids[]"]:checked'
			).length;
		} else {
			const quantityField = form.querySelector(
				'input[name="quantity"]'
			);
			count = quantityField
				? Math.max(
						1,
						Math.min(
							10,
							Number.parseInt( quantityField.value, 10 ) || 1
						)
					)
				: 1;
		}

		const optionPrices = activitiesEnabled( form )
			? getActivityFieldsets( form ).flatMap( ( fieldset ) =>
					Array.from(
						fieldset.querySelectorAll(
							'input[type="checkbox"]:checked'
						)
					).map( ( input ) => getActivityPrice( form, input ) ?? 0 )
				)
			: [];

		const total = computeTicketTotal( { unitPrice, count, optionPrices } );
		return Math.max( 0, Math.round( total * 100 ) / 100 );
	}

	/**
	 * Format an amount with the site locale's separators, matching PHP's
	 * number_format_i18n( $amount, 2 ) used for the server-rendered total.
	 * @param {number} amount       Amount to format.
	 * @param {string} decimalPoint Locale decimal separator.
	 * @param {string} thousandsSep Locale thousands separator.
	 * @return {string} Localized amount with two decimals.
	 */
	function formatLocalizedAmount( amount, decimalPoint, thousandsSep ) {
		const [ whole, fraction ] = amount.toFixed( 2 ).split( '.' );
		const grouped = whole.replace( /\B(?=(\d{3})+(?!\d))/g, thousandsSep );
		return `${ grouped }${ decimalPoint }${ fraction }`;
	}

	/**
	 * Refresh the checkout total's visible amount and its machine-readable
	 * data-amount from the same computed value, so tracking and the visitor
	 * never see different numbers.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function updateCheckoutTotal( form ) {
		const totalEl = form.querySelector(
			'.fair-events-signup-checkout-total'
		);
		if ( ! totalEl ) {
			return;
		}
		const total = computeCheckoutTotal( form );
		const currency = totalEl.dataset.currency || form.dataset.currency;
		totalEl.dataset.amount = total.toFixed( 2 );
		const amountEl = totalEl.querySelector(
			'.fair-events-signup-checkout-total-amount'
		);
		if ( amountEl ) {
			amountEl.textContent = `${ formatLocalizedAmount(
				total,
				totalEl.dataset.decimalPoint || '.',
				totalEl.dataset.thousandsSep ?? ','
			) } ${ currency }`;
		}
	}

	/**
	 * Whether the selected ticket type is a 'whole_series' scope pass.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when the selected ticket covers the whole series.
	 */
	function isWholeSeriesSelected( form ) {
		const option = getSelectedTicketTypeOption( form );
		return !! option && option.dataset.recurrenceScope === 'whole_series';
	}

	/**
	 * Checked ticket type radio input, if any.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {HTMLInputElement|null} The checked radio input element.
	 */
	function getSelectedTicketTypeOption( form ) {
		return form.querySelector( 'input[name="ticket_type_id"]:checked' );
	}

	/**
	 * Whether the selected ticket type is a 'multiple_instances' scope pass.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when the multi-occurrence checkbox picker applies.
	 */
	function isMultipleInstancesSelected( form ) {
		const option = getSelectedTicketTypeOption( form );
		return (
			!! option && option.dataset.recurrenceScope === 'multiple_instances'
		);
	}

	/**
	 * Toggle the single-occurrence dropdown based on the selected ticket type's
	 * scope: visible for 'single_instance' (or no ticket type selected), hidden
	 * for 'whole_series' and 'multiple_instances' (the checkbox picker handles
	 * that case instead).
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function updateOccurrencePicker( form ) {
		const occurrencePicker = form.querySelector(
			'.fair-events-occurrence-picker'
		);
		if ( ! occurrencePicker ) {
			return;
		}

		const active =
			! isMultipleInstancesSelected( form ) &&
			! isWholeSeriesSelected( form );
		occurrencePicker.style.display = active ? '' : 'none';
	}

	/**
	 * Toggle the multi-occurrence checkbox picker (and hide the quantity field,
	 * since v1 fixes quantity to 1 for this scope — instance count is the only
	 * multiplier) based on the selected ticket type, and keep the minimum hint
	 * and live total in sync.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function updateInstancePicker( form ) {
		updateOccurrencePicker( form );

		const instancePicker = form.querySelector(
			'.fair-events-instance-picker'
		);
		const quantityRow = form.querySelector( '.fair-events-quantity-row' );
		const quantityField = form.querySelector( 'input[name="quantity"]' );
		if ( ! instancePicker ) {
			return;
		}

		const active = isMultipleInstancesSelected( form );
		instancePicker.style.display = active ? '' : 'none';
		if ( quantityRow ) {
			quantityRow.style.display = active ? 'none' : '';
		}
		if ( active && quantityField ) {
			quantityField.value = '1';
		}

		if ( ! active ) {
			instancePicker
				.querySelectorAll( 'input[type="checkbox"]' )
				.forEach( function ( cb ) {
					cb.checked = false;
				} );
			return;
		}

		const option = getSelectedTicketTypeOption( form );
		const min = Number.parseInt( option.dataset.minInstances || '0', 10 );

		const hint = instancePicker.querySelector(
			'.fair-events-instance-picker-hint'
		);
		if ( hint ) {
			// The minimum is explained before the dates, so it is read
			// before choosing.
			hint.textContent =
				min > 1
					? sprintf(
							/* translators: %d: minimum number of dates required */
							_n(
								'Choose at least %d date. Each date is priced separately.',
								'Choose at least %d dates. Each date is priced separately.',
								min,
								'fair-events'
							),
							min
						)
					: __(
							'Choose one or more dates. Each date is priced separately.',
							'fair-events'
						);
		}
	}

	/**
	 * Whether the event date has an activities (ticket options) fieldset at
	 * all.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when an activities fieldset is present.
	 */
	function hasActivityOptions( form ) {
		return !! form.querySelector( '.fair-events-ticket-options' );
	}

	/**
	 * Compute the selected ticket type's authoritative activity minimum. The
	 * event-wide setting is only the fallback when no type is selected.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {number} The effective minimum (0 when no minimum applies).
	 */
	function getEffectiveActivityMinimum( form ) {
		const globalMin = Number.parseInt(
			form.dataset.minActivities || '0',
			10
		);
		const selectedTicketType = getSelectedTicketTypeOption( form );
		const typeMin = selectedTicketType
			? Number.parseInt(
					selectedTicketType.dataset.minActivities || '0',
					10
				)
			: 0;
		return selectedTicketType ? typeMin : globalMin;
	}

	function activitiesEnabled( form ) {
		const selected = getSelectedTicketTypeOption( form );
		return (
			! selected ||
			( selected.dataset.activitiesEnabled !== '0' &&
				selected.dataset.recurrenceScope !== 'multiple_instances' )
		);
	}

	function getEffectiveActivityMaximum( form ) {
		const selected = getSelectedTicketTypeOption( form );
		if ( ! selected || selected.dataset.maxActivities === '' ) {
			return null;
		}
		return Number.parseInt( selected.dataset.maxActivities, 10 );
	}

	/**
	 * Whether enough activities are currently checked to satisfy the
	 * effective minimum. Always true when the fieldset is hidden
	 * ('multiple_instances' ignores activities) or there's no minimum.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when the requirement is satisfied.
	 */
	function meetsActivityMinimum( form ) {
		if ( ! hasActivityOptions( form ) || ! activitiesEnabled( form ) ) {
			return true;
		}
		const effectiveMin = getEffectiveActivityMinimum( form );
		if ( ! effectiveMin ) {
			return true;
		}
		return getActivityFieldsets( form ).every(
			( fieldset ) =>
				fieldset.querySelectorAll( 'input[type="checkbox"]:checked' )
					.length >= effectiveMin
		);
	}

	/**
	 * Whether enough occurrences are checked to satisfy the selected
	 * 'multiple_instances' ticket type's minimum. Always true when that scope
	 * isn't active.
	 * @param {HTMLFormElement} form The get-tickets form.
	 * @return {boolean} True when the requirement is satisfied.
	 */
	function meetsInstanceMinimum( form ) {
		if ( ! isMultipleInstancesSelected( form ) ) {
			return true;
		}
		const option = getSelectedTicketTypeOption( form );
		const min = Math.max(
			1,
			Number.parseInt( option.dataset.minInstances || '0', 10 )
		);
		const checked = form.querySelectorAll(
			'input[name="event_date_ids[]"]:checked'
		).length;
		return checked >= min;
	}

	/**
	 * Toggle the activities (ticket options) fieldset based on the selected
	 * ticket type, and keep its selection bounds, per-option add-on price tags,
	 * and live total in sync.
	 * @param {HTMLFormElement} form The get-tickets form.
	 */
	function updateTicketOptions( form ) {
		getActivityFieldsets( form ).forEach( function ( fieldset ) {
			updateTicketOptionsFieldset( form, fieldset );
		} );
	}

	/**
	 * Keep one ticket's activities fieldset in line with the selected ticket
	 * type: visibility, selection bounds, hints and add-on price tags.
	 * @param {HTMLFormElement} form     The get-tickets form.
	 * @param {HTMLElement}     fieldset One ticket's activities fieldset.
	 */
	function updateTicketOptionsFieldset( form, fieldset ) {
		const row = fieldset.classList.contains(
			'fair-events-ticket-options-copy'
		)
			? fieldset
			: fieldset.closest( '.form-row' ) || fieldset;

		const hidden = ! activitiesEnabled( form );
		row.style.display = hidden ? 'none' : '';
		if ( hidden ) {
			fieldset
				.querySelectorAll( 'input[type="checkbox"]' )
				.forEach( function ( cb ) {
					cb.checked = false;
				} );
		}

		const effectiveMin = getEffectiveActivityMinimum( form );
		const effectiveMax = getEffectiveActivityMaximum( form );
		let checkedOptions = fieldset.querySelectorAll(
			'input[type="checkbox"]:checked'
		);
		if ( effectiveMax !== null && checkedOptions.length > effectiveMax ) {
			Array.from( checkedOptions )
				.slice( effectiveMax )
				.forEach( ( input ) => {
					input.checked = false;
				} );
			checkedOptions = fieldset.querySelectorAll(
				'input[type="checkbox"]:checked'
			);
		}

		const selectableCount = fieldset.querySelectorAll(
			'label:not(.fair-events-ticket-option-full):not(.fair-events-ticket-option-unoffered) input[type="checkbox"]'
		).length;
		const impossible = ! hidden && effectiveMin > selectableCount;

		const hint = fieldset.querySelector(
			'.fair-events-ticket-options-min-hint'
		);
		if ( hint ) {
			if ( ! hidden && effectiveMin > 0 ) {
				hint.textContent = sprintf(
					/* translators: %d: minimum number of activities required */
					_n(
						'Please select at least %d activity to sign up.',
						'Please select at least %d activities to sign up.',
						effectiveMin,
						'fair-events'
					),
					effectiveMin
				);
				hint.style.display = '';
			} else {
				hint.style.display = 'none';
			}
		}
		const maxHint = fieldset.querySelector(
			'.fair-events-ticket-options-max-hint'
		);
		const maximumReached =
			! hidden &&
			effectiveMax !== null &&
			checkedOptions.length >= effectiveMax;
		if ( maxHint ) {
			maxHint.textContent = maximumReached
				? sprintf(
						/* translators: %d: maximum number of activities allowed */
						_n(
							'You can select at most %d extension.',
							'You can select at most %d extensions.',
							effectiveMax,
							'fair-events'
						),
						effectiveMax
					)
				: '';
			maxHint.style.display = maximumReached ? '' : 'none';
		}
		const unavailable = fieldset.querySelector(
			'.fair-events-ticket-options-unavailable'
		);
		if ( unavailable ) {
			unavailable.style.display = impossible ? '' : 'none';
		}

		fieldset
			.querySelectorAll( 'input[type="checkbox"]' )
			.forEach( function ( input ) {
				const permanentlyFull = input
					.closest( 'label' )
					?.classList.contains( 'fair-events-ticket-option-full' );
				const unoffered = input
					.closest( 'label' )
					?.classList.contains(
						'fair-events-ticket-option-unoffered'
					);
				input.disabled =
					permanentlyFull ||
					unoffered ||
					( maximumReached && ! input.checked );
			} );

		// Reveal the per-option "(+price)" add-on tag on unchecked options once
		// the minimum is met (or there is none), so the checkbox list doesn't
		// show a price twice.
		const meetsMin =
			! impossible &&
			( effectiveMin === 0 || checkedOptions.length >= effectiveMin );
		fieldset
			.querySelectorAll( 'input[type="checkbox"]' )
			.forEach( function ( input ) {
				const label = input.closest( 'label' );
				const addon = label
					? label.querySelector( '.fair-events-ticket-option-addon' )
					: null;
				if ( ! addon ) {
					return;
				}
				addon.style.display =
					meetsMin && ! input.checked && ! getSelectedQuote( form )
						? ''
						: 'none';
			} );
	}

	/**
	 * Wire the "add activities" section shown to a signed-up viewer (rendered
	 * by fair-audience's SignupHookBridge, since only it can persist the
	 * selection): keep the Add button's total in sync with the checked
	 * options and submit on click. No-op when the section isn't present.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper (used to
	 *                              reach the shared currency/message container).
	 */
	function wireAddActivities( block ) {
		const section = block
			? block.querySelector( '.fair-events-add-activities' )
			: null;
		if ( ! section ) {
			return;
		}
		const button = section.querySelector(
			'.fair-events-add-activities-button'
		);
		if ( ! button || wiredElements.has( button ) ) {
			return;
		}
		wiredElements.add( button );
		const checkboxes = section.querySelectorAll(
			'input[name="add_option_ids[]"]'
		);
		// Present when the viewer holds several tickets for this date: the
		// activities go to the one they choose.
		const ticketSelect = section.querySelector(
			'select[name="add_ticket_id"]'
		);

		const baseText = __( 'Add activities', 'fair-events' );
		const updateButton = function () {
			const optionPrices = [];
			let anyChecked = false;
			checkboxes.forEach( function ( cb ) {
				if ( cb.checked ) {
					anyChecked = true;
					optionPrices.push(
						Number.parseFloat( cb.dataset.optionPrice || 0 )
					);
				}
			} );
			const total = computeTicketTotal( { unitPrice: 0, optionPrices } );
			button.disabled =
				! anyChecked || ( ticketSelect && ! ticketSelect.value );
			button.textContent =
				total > 0
					? baseText +
						' — ' +
						formatMoney( total, block.dataset.currency )
					: baseText;
		};

		checkboxes.forEach( function ( cb ) {
			cb.addEventListener( 'change', updateButton );
		} );
		if ( ticketSelect ) {
			ticketSelect.addEventListener( 'change', updateButton );
		}
		button.addEventListener( 'click', function () {
			submitAddActivities( block, section, button );
		} );

		updateButton();
	}

	/**
	 * Submit the add-activities request to fair-audience's existing route.
	 * Redirects to checkout when the added activities are priced; otherwise
	 * reloads to reflect the updated list.
	 * @param {HTMLElement} block   The .fair-events-get-tickets wrapper.
	 * @param {HTMLElement} section The .fair-events-add-activities section.
	 * @param {HTMLElement} button  The add-activities button.
	 */
	function submitAddActivities( block, section, button ) {
		const eventId = Number.parseInt( section.dataset.eventId, 10 );
		const eventDateId = section.dataset.eventDateId
			? Number.parseInt( section.dataset.eventDateId, 10 )
			: null;
		const token = section.dataset.participantToken || '';
		const messageContainer = getMessageContainer( block );

		const checked = section.querySelectorAll(
			'input[name="add_option_ids[]"]:checked'
		);
		if ( checked.length === 0 ) {
			return;
		}

		const requestData = {
			event_id: eventId,
			ticket_option_ids: Array.from( checked ).map( ( i ) =>
				Number.parseInt( i.value, 10 )
			),
		};
		if ( eventDateId ) {
			requestData.event_date_id = eventDateId;
		}
		const ticketSelect = section.querySelector(
			'select[name="add_ticket_id"]'
		);
		if ( ticketSelect && ticketSelect.value ) {
			requestData.ticket_id = Number.parseInt( ticketSelect.value, 10 );
		}
		if ( token ) {
			requestData.participant_token = token;
		}

		const restoreButton = setButtonLoading(
			button,
			__( 'Adding…', 'fair-events' )
		);

		apiFetch( {
			path: '/fair-audience/v1/event-signup/add-activities',
			method: 'POST',
			data: requestData,
		} )
			.then( function ( response ) {
				if (
					response &&
					response.status === 'payment_required' &&
					response.checkout_url
				) {
					window.location = response.checkout_url;
					return;
				}
				if ( response && response.success ) {
					showMessage(
						messageContainer,
						response.message ||
							__(
								'Your activities have been added!',
								'fair-events'
							),
						'success',
						CSS_PREFIX
					);
					window.location.reload();
					return;
				}
				restoreButton();
			} )
			.catch( function ( error ) {
				console.error( 'Add activities error:', error );
				const errorMessage = extractErrorMessage(
					error,
					__(
						'Failed to add activities. Please try again.',
						'fair-events'
					)
				);
				showMessage(
					messageContainer,
					errorMessage,
					'error',
					CSS_PREFIX
				);
				restoreButton();
			} );
	}

	/**
	 * Wire the cancel-signup button shown to a signed-up viewer (rendered by
	 * fair-audience's SignupHookBridge). The companion supplies the route via
	 * a data attribute — the base plugin never hardcodes a fair-audience/v1
	 * path. No-op when the card isn't present.
	 * @param {HTMLElement} block The .fair-events-get-tickets wrapper.
	 */
	function wireCancelSignup( block ) {
		const card = block
			? block.querySelector( '.fair-events-signed-up-card' )
			: null;
		if ( ! card ) {
			return;
		}
		const button = card.querySelector(
			'.fair-events-cancel-signup-button'
		);
		if ( ! button || wiredElements.has( button ) ) {
			return;
		}
		wiredElements.add( button );

		button.addEventListener( 'click', function () {
			submitCancelSignup( block, card, button );
		} );
	}

	/**
	 * Submit the cancel-signup request to the route the companion attached
	 * to the card via data-cancel-route, then reload to reflect the cleared
	 * signup.
	 * @param {HTMLElement} block  The .fair-events-get-tickets wrapper.
	 * @param {HTMLElement} card   The .fair-events-signed-up-card element.
	 * @param {HTMLElement} button The cancel-signup button.
	 */
	function submitCancelSignup( block, card, button ) {
		const route = card.dataset.cancelRoute || '';
		if ( ! route ) {
			return;
		}
		const eventId = Number.parseInt( card.dataset.eventId, 10 );
		const eventDateId = card.dataset.eventDateId
			? Number.parseInt( card.dataset.eventDateId, 10 )
			: null;
		const token = card.dataset.participantToken || '';
		const messageContainer = getMessageContainer( block );

		const requestData = { event_id: eventId };
		if ( eventDateId ) {
			requestData.event_date_id = eventDateId;
		}
		if ( token ) {
			requestData.participant_token = token;
		}

		const restoreButton = setButtonLoading(
			button,
			__( 'Cancelling…', 'fair-events' )
		);

		apiFetch( {
			path: route,
			method: 'DELETE',
			data: requestData,
		} )
			.then( function () {
				showMessage(
					messageContainer,
					__( 'Your signup has been cancelled.', 'fair-events' ),
					'success',
					CSS_PREFIX
				);
				window.location.reload();
			} )
			.catch( function ( error ) {
				console.error( 'Cancel signup error:', error );
				const errorMessage = extractErrorMessage(
					error,
					__(
						'Failed to cancel signup. Please try again.',
						'fair-events'
					)
				);
				showMessage(
					messageContainer,
					errorMessage,
					'error',
					CSS_PREFIX
				);
				restoreButton();
			} );
	}

	/**
	 * The block's message element. showMessage() replaces its class with the
	 * shown message's own, so it is found by either — otherwise the form
	 * could not be submitted again once it had shown an error.
	 * @param {HTMLElement|null} block The .fair-events-get-tickets wrapper.
	 * @return {HTMLElement|null} The message element.
	 */
	function getMessageContainer( block ) {
		return block
			? block.querySelector(
					`.message-container, .${ CSS_PREFIX }-message`
				)
			: null;
	}

	function validateForm( form ) {
		const messageContainer = getMessageContainer(
			form.closest( '.fair-events-get-tickets' )
		);
		const requiredFields = form.querySelectorAll( '[required]' );
		let isValid = true;

		requiredFields.forEach( function ( field ) {
			if ( ! field.value.trim() ) {
				isValid = false;
				field.classList.add( 'error' );
			} else {
				field.classList.remove( 'error' );
			}
		} );

		if ( ! isValid ) {
			showMessage(
				messageContainer,
				__( 'Please fill in all required fields.', 'fair-events' ),
				'error',
				CSS_PREFIX
			);
			return false;
		}

		const emailField = form.querySelector( 'input[name="email"]' );
		if ( emailField && emailField.value ) {
			const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
			if ( ! emailRegex.test( emailField.value ) ) {
				showMessage(
					messageContainer,
					__( 'Please enter a valid email address.', 'fair-events' ),
					'error',
					CSS_PREFIX
				);
				emailField.classList.add( 'error' );
				return false;
			}
		}

		const coverage = getSeriesCoverage( form );
		if ( coverage && coverage.reason ) {
			showMessage(
				messageContainer,
				coverage.reason,
				'error',
				CSS_PREFIX
			);
			return false;
		}

		if ( isMultipleInstancesSelected( form ) ) {
			const option = getSelectedTicketTypeOption( form );
			const min = Math.max(
				1,
				Number.parseInt( option.dataset.minInstances || '0', 10 )
			);
			const checked = form.querySelectorAll(
				'input[name="event_date_ids[]"]:checked'
			).length;
			if ( checked < min ) {
				showMessage(
					messageContainer,
					sprintf(
						/* translators: %d: minimum number of occurrences required */
						_n(
							'Please select at least %d occurrence.',
							'Please select at least %d occurrences.',
							min,
							'fair-events'
						),
						min
					),
					'error',
					CSS_PREFIX
				);
				return false;
			}
		} else {
			const quantityField = form.querySelector(
				'input[name="quantity"]'
			);
			if ( quantityField ) {
				const qty = Number.parseInt( quantityField.value, 10 );
				if (
					Number.isNaN( qty ) ||
					qty < 1 ||
					qty > getMaxTickets( form )
				) {
					showMessage(
						messageContainer,
						sprintf(
							/* translators: %d: most tickets one purchase may hold */
							__(
								'Quantity must be between 1 and %d.',
								'fair-events'
							),
							getMaxTickets( form )
						),
						'error',
						CSS_PREFIX
					);
					return false;
				}
			}
		}

		if ( ! meetsActivityMinimum( form ) ) {
			const effectiveMin = getEffectiveActivityMinimum( form );
			showMessage(
				messageContainer,
				sprintf(
					/* translators: %d: minimum number of activities required */
					_n(
						'Please select at least %d activity to sign up.',
						'Please select at least %d activities to sign up.',
						effectiveMin,
						'fair-events'
					),
					effectiveMin
				),
				'error',
				CSS_PREFIX
			);
			return false;
		}

		const questionError = validateQuestions( form );
		if ( questionError ) {
			showMessage( messageContainer, questionError, 'error', CSS_PREFIX );
			return false;
		}

		return true;
	}

	function collectFormData( form ) {
		const data = {};

		const occurrenceSelect = form.querySelector(
			'select[name="event_date_id_single"]'
		);
		if (
			occurrenceSelect &&
			! isMultipleInstancesSelected( form ) &&
			! isWholeSeriesSelected( form )
		) {
			data.event_date_id = Number.parseInt( occurrenceSelect.value, 10 );
		} else {
			data.event_date_id = Number.parseInt(
				form.getAttribute( 'data-event-date-id' ) || '0',
				10
			);
		}

		const nameField = form.querySelector( 'input[name="name"]' );
		if ( nameField ) {
			data.name = nameField.value;
		}

		const surnameField = form.querySelector( 'input[name="surname"]' );
		if ( surnameField ) {
			data.surname = surnameField.value;
		}

		const emailField = form.querySelector( 'input[name="email"]' );
		if ( emailField ) {
			data.email = emailField.value;
		}

		const ticketTypeField = form.querySelector(
			'input[name="ticket_type_id"]:checked'
		);
		if ( ticketTypeField && ticketTypeField.value ) {
			data.ticket_type_id = Number.parseInt( ticketTypeField.value, 10 );
		}

		// The quote the buyer was shown; the server refuses a changed one.
		const quote = getSelectedQuote( form );
		if ( quote ) {
			data.quote_revision = quote.revision;
		}

		if ( isMultipleInstancesSelected( form ) ) {
			data.quantity = 1;
			const instanceInputs = form.querySelectorAll(
				'input[name="event_date_ids[]"]:checked'
			);
			data.event_date_ids = Array.from( instanceInputs ).map( ( i ) =>
				Number.parseInt( i.value, 10 )
			);
		} else {
			const quantityField = form.querySelector(
				'input[name="quantity"]'
			);
			if ( quantityField ) {
				data.quantity = Math.max(
					1,
					Math.min(
						10,
						Number.parseInt( quantityField.value, 10 ) || 1
					)
				);
			}
		}

		if (
			hasActivityOptions( form ) &&
			! isMultipleInstancesSelected( form )
		) {
			// Several tickets send one selection each; a single ticket keeps
			// the flat list.
			const selections = getActivityFieldsets( form )
				.slice( 0, getActivityTicketCount( form ) )
				.map( ( fieldset ) =>
					Array.from(
						fieldset.querySelectorAll(
							'input[type="checkbox"]:checked'
						)
					).map( ( i ) => Number.parseInt( i.value, 10 ) )
				);
			if ( selections.length > 1 ) {
				data.ticket_activities = selections;
			} else {
				data.ticket_option_ids = selections[ 0 ] || [];
			}
		}

		const mailingField = form.querySelector(
			'input[name="mailing_opt_in"]'
		);
		data.mailing_opt_in = mailingField ? mailingField.checked : false;

		const honeypotField = form.querySelector( 'input[name="_honeypot"]' );
		data._honeypot = honeypotField ? honeypotField.value : '';

		data.questionnaire_answers = collectQuestionAnswers( form );
		// Server-issued (#2635): tells the server which shared questions
		// this form showed, so it checks the answers against the same ones.
		if ( form.dataset.formContext ) {
			data.form_context = form.dataset.formContext;
		}
		if ( getFormState( form ).registeringAnother ) {
			// The other person's own purchase: no credential of the viewer's
			// travels with it.
			data.register_another_person = true;
		} else if ( form.dataset.participantToken ) {
			data.participant_token = form.dataset.participantToken;
		}
		if ( typeof window.fairEventsMetaAttribution === 'function' ) {
			Object.assign( data, window.fairEventsMetaAttribution() );
		}

		return data;
	}

	/**
	 * Submit a purchase. Resolves once the request settled, whether it
	 * succeeded or failed. The submit button's processing presentation
	 * belongs to the form's state (see renderFormState), so no button is
	 * handed to the shared payment helper.
	 * @param {HTMLFormElement} form         The get-tickets form.
	 * @param {Object}          data         Request payload, including its idempotency key.
	 * @param {Object}          checkoutKeys The form's checkout key store.
	 * @return {Promise<string>} Settles with the request: 'redirecting' when the browser is leaving for checkout, 'completed' when the purchase is done, 'open' when the form stays for another attempt, 'rejected' when it stays after the server refused the purchase.
	 */
	function submitForm( form, data, checkoutKeys ) {
		const messageContainer = getMessageContainer(
			form.closest( '.fair-events-get-tickets' )
		);
		messageContainer.textContent = '';
		messageContainer.className = 'message-container';

		return initiatePayment( {
			apiPath: '/fair-events/v1/get-tickets',
			data,
			// A rejected nonce must not be re-sent behind the buyer's back:
			// the buyer refreshes and submits again on purpose.
			suppressNonceRetry: true,
			staleSessionMessage: __(
				'Your session changed since this page was opened. Please refresh the page and submit again.',
				'fair-events'
			),
			defaultErrorMessage: __(
				'Failed to submit. Please try again.',
				'fair-events'
			),
			onError: ( message, error ) => {
				// The purchase behind this key is over: submitting again
				// begins a new one. Any other failure keeps the key, so a
				// retry continues the same purchase.
				if ( error && error.code === 'checkout_closed' ) {
					checkoutKeys.reset();
				}
				getFormState( form ).sessionStale =
					!! error && error.code === 'rest_cookie_invalid_nonce';
				// Places ran out: remembered, and shown in the form once
				// this attempt has settled.
				if (
					error &&
					( error.code === 'event_full' ||
						error.code === 'ticket_type_sold_out' )
				) {
					getFormState( form ).shortage = {
						code: error.code,
						data: error.data || {},
					};
				}
				// The prices changed since the form was drawn: show the
				// current ones and let the buyer submit again (#2600).
				if ( error && error.code === 'quote_changed' ) {
					const quote = error.data?.quote;
					if ( quote && quote.ticket_type_id ) {
						const current = getFormState( form ).aLaCarta;
						current.quotes = {
							...current.quotes,
							...parseALaCartaQuotes( {
								[ quote.ticket_type_id ]: quote,
							} ),
						};
						refreshSignupState( form );
					}
				}
				showMessage( messageContainer, message, 'error', CSS_PREFIX );
			},
		} )
			.then( function ( response ) {
				if ( response.checkout_url ) {
					return 'redirecting';
				}

				// The email belongs to someone this browser is not known to
				// be: nothing was saved and a link went to that address. The
				// form stays, so a mistyped email can be corrected.
				if ( response.status === 'email_recognized' ) {
					showMessage(
						messageContainer,
						response.message ||
							__(
								'We recognise this email — check your inbox to continue.',
								'fair-events'
							),
						'success',
						CSS_PREFIX
					);
					return 'open';
				}

				showMessage(
					messageContainer,
					response.message ||
						__(
							'You have successfully registered! A confirmation email is on its way.',
							'fair-events'
						),
					'success',
					CSS_PREFIX
				);
				return 'completed';
			} )
			.catch( function () {
				// Error already surfaced via onError.
				return 'rejected';
			} );
	}
} )();
