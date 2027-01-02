# REST API Backend Standards for Fair Event Plugins

This document defines security standards and best practices for implementing WordPress REST API endpoints in Fair Event Plugins.

**Canonical live examples**: `fair-events/src/API/` and `fair-audience/src/API/`
— when this doc and real code disagree on style details, follow the code and
fix the doc.

## File Organization and Project Structure

### Standard Directory Structure

**ALL plugins MUST use this standardized structure:**

```
fair-plugin-name/
├── src/
│   └── API/                           # REST API directory (uppercase "API")
│       ├── PluginNameController.php   # Main resource controller
│       └── OtherController.php        # Additional controllers
```

### Registration Pattern

REST API routes are registered in the plugin's main initialization (typically in `Plugin.php` or similar):

```php
<?php
// fair-plugin-name/src/Core/Plugin.php

namespace FairPluginName\Core;

use FairPluginName\API\PluginNameController;

class Plugin {
    public function __construct() {
        add_action( 'rest_api_init', array( $this, 'register_api_endpoints' ) );
    }

    public function register_api_endpoints() {
        $controller = new PluginNameController();
        $controller->register_routes();
    }
}
```

### Controller Template

```php
<?php
// fair-plugin-name/src/API/PluginNameController.php

namespace FairPluginName\API;

use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

class PluginNameController extends WP_REST_Controller {

    protected $namespace = 'fair-plugin-name/v1';
    protected $rest_base = 'items';

    public function register_routes() {
        register_rest_route(
            $this->namespace,
            '/' . $this->rest_base,
            array(
                array(
                    'methods'             => WP_REST_Server::CREATABLE,
                    'callback'            => array( $this, 'create_item' ),
                    'permission_callback' => array( $this, 'create_item_permissions_check' ),
                    'args'                => $this->get_endpoint_args_for_item_schema( WP_REST_Server::CREATABLE ),
                ),
            )
        );
    }

    public function create_item_permissions_check( $request ) {
        return is_user_logged_in();
    }

    public function create_item( $request ) {
        // Implementation
    }
}
```

### Why `src/API/` (uppercase)?

1. **Case sensitivity**: Linux (production) is case-sensitive, macOS (development) is not. Uppercase "API" is a common acronym convention that avoids confusion
2. **Consistency**: Matches other namespace patterns in WordPress ecosystem
3. **PSR-4 Autoloading**: Clear mapping between namespace `PluginName\API` and directory `src/API/`

---

## Required Standards for All REST API Endpoints

### 1. MUST Verify WordPress REST API Nonce

WordPress REST API uses cookie authentication with nonce verification automatically **when using `apiFetch()`** from the frontend. However, you must ensure proper permission callbacks are in place.

**How WordPress REST API Nonce Works:**

When using `apiFetch()` from `@wordpress/api-fetch`:

```javascript
// Frontend automatically includes nonce in headers
await apiFetch({
    path: '/plugin-name/v1/endpoint',
    method: 'POST',
    data: { ... }
});
```

WordPress automatically:

1. Checks the `X-WP-Nonce` header
2. Validates the nonce matches the current user session
3. Rejects requests with invalid/missing nonces (returns 401)

**Your responsibility:** Set appropriate `permission_callback` to enforce authentication.

### 2. MUST Use Appropriate Permission Callbacks

**NEVER use `__return_true` for authenticated endpoints:**

```php
// ❌ WRONG - Anyone can access
'permission_callback' => '__return_true'

// ✅ CORRECT - Require logged-in user
'permission_callback' => 'is_user_logged_in'

// ✅ CORRECT - Require admin
'permission_callback' => function() {
    return current_user_can( 'manage_options' );
}

// ✅ CORRECT - Custom check
'permission_callback' => array( $this, 'check_permissions' )
```

### 3. Permission Callback Patterns

#### Pattern 1: Public Endpoint (Use Sparingly)

```php
// Only for truly public endpoints (webhooks from external services, public data)
'permission_callback' => '__return_true'

// MUST add additional validation inside the callback:
public function handle_webhook( $request ) {
    // Verify webhook signature/token
    if ( ! $this->verify_webhook_signature( $request ) ) {
        return new WP_Error( 'invalid_signature', 'Invalid webhook signature', array( 'status' => 403 ) );
    }
    // ... process webhook
}
```

#### Pattern 2: Logged-In Users Only

```php
'permission_callback' => function() {
    return is_user_logged_in();
}

// Or with custom method:
'permission_callback' => array( $this, 'require_logged_in' )

public function require_logged_in( $request ) {
    if ( ! is_user_logged_in() ) {
        return new WP_Error(
            'rest_forbidden',
            __( 'You must be logged in.', 'plugin-name' ),
            array( 'status' => 401 )
        );
    }
    return true;
}
```

#### Pattern 3: Admin/Editor Only

```php
'permission_callback' => function() {
    return current_user_can( 'manage_options' );
}

// Or for editors and above:
'permission_callback' => function() {
    return current_user_can( 'edit_posts' );
}
```

#### Pattern 4: Resource Owner Only

```php
'permission_callback' => array( $this, 'check_resource_owner' )

public function check_resource_owner( $request ) {
    if ( ! is_user_logged_in() ) {
        return new WP_Error( 'rest_forbidden', 'Not logged in', array( 'status' => 401 ) );
    }

    $resource_id = $request->get_param( 'id' );
    $resource = $this->get_resource( $resource_id );

    if ( ! $resource ) {
        return new WP_Error( 'not_found', 'Resource not found', array( 'status' => 404 ) );
    }

    // Check if current user owns this resource or is admin
    if ( $resource->user_id !== get_current_user_id() && ! current_user_can( 'manage_options' ) ) {
        return new WP_Error( 'rest_forbidden', 'You do not have permission', array( 'status' => 403 ) );
    }

    return true;
}
```

### 4. MUST Extend WP_REST_Controller

All REST API controllers extend `WP_REST_Controller`, declare protected
`$namespace` (`plugin-name/v1`) and `$rest_base` properties, and use
`WP_REST_Server` method constants (READABLE, CREATABLE, EDITABLE, DELETABLE).
See the [Standard Endpoint Implementation Template](#standard-endpoint-implementation-template)
below — that template is the single canonical one for this repo.

### 5. MUST Validate and Sanitize Inputs

```php
'args' => array(
    'email' => array(
        'required'          => true,
        'type'              => 'string',
        'format'            => 'email',
        'sanitize_callback' => 'sanitize_email',
        'validate_callback' => function( $param ) {
            return is_email( $param );
        },
    ),
    'amount' => array(
        'required'          => true,
        'type'              => 'number',
        'minimum'           => 0,
        'validate_callback' => function( $param ) {
            return is_numeric( $param ) && $param > 0;
        },
    ),
    'status' => array(
        'type'              => 'string',
        'enum'              => array( 'active', 'inactive', 'pending' ),
        'sanitize_callback' => 'sanitize_text_field',
    ),
),
```

### 6. MUST Return Proper Error Codes

```php
// 400 - Bad Request (validation error)
return new WP_Error(
    'invalid_param',
    __( 'Invalid parameter provided.', 'plugin-name' ),
    array( 'status' => 400 )
);

// 401 - Unauthorized (not logged in)
return new WP_Error(
    'rest_forbidden',
    __( 'You must be logged in.', 'plugin-name' ),
    array( 'status' => 401 )
);

// 403 - Forbidden (logged in but no permission)
return new WP_Error(
    'rest_forbidden',
    __( 'You do not have permission to perform this action.', 'plugin-name' ),
    array( 'status' => 403 )
);

// 404 - Not Found
return new WP_Error(
    'not_found',
    __( 'Resource not found.', 'plugin-name' ),
    array( 'status' => 404 )
);

// 500 - Internal Server Error
return new WP_Error(
    'internal_error',
    __( 'An internal error occurred.', 'plugin-name' ),
    array( 'status' => 500 )
);
```

---

## Standard Endpoint Implementation Template

```php
<?php
/**
 * REST API Controller for [Resource]
 *
 * @package PluginName
 */

namespace PluginName\API;

use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * [Resource] REST API controller
 */
class ResourceController extends WP_REST_Controller {

    /**
     * Namespace for the REST API
     *
     * @var string
     */
    protected $namespace = 'plugin-name/v1';

    /**
     * Resource name
     *
     * @var string
     */
    protected $rest_base = 'resources';

    /**
     * Register the routes
     *
     * @return void
     */
    public function register_routes() {
        // GET /plugin-name/v1/resources
        register_rest_route(
            $this->namespace,
            '/' . $this->rest_base,
            array(
                array(
                    'methods'             => WP_REST_Server::READABLE,
                    'callback'            => array( $this, 'get_items' ),
                    'permission_callback' => array( $this, 'get_items_permissions_check' ),
                    'args'                => $this->get_collection_params(),
                ),
                array(
                    'methods'             => WP_REST_Server::CREATABLE,
                    'callback'            => array( $this, 'create_item' ),
                    'permission_callback' => array( $this, 'create_item_permissions_check' ),
                    'args'                => $this->get_endpoint_args_for_item_schema( WP_REST_Server::CREATABLE ),
                ),
            )
        );

        // GET /plugin-name/v1/resources/{id}
        register_rest_route(
            $this->namespace,
            '/' . $this->rest_base . '/(?P<id>[\d]+)',
            array(
                array(
                    'methods'             => WP_REST_Server::READABLE,
                    'callback'            => array( $this, 'get_item' ),
                    'permission_callback' => array( $this, 'get_item_permissions_check' ),
                    'args'                => array(
                        'id' => array(
                            'description' => __( 'Unique identifier for the resource.', 'plugin-name' ),
                            'type'        => 'integer',
                        ),
                    ),
                ),
                array(
                    'methods'             => WP_REST_Server::EDITABLE,
                    'callback'            => array( $this, 'update_item' ),
                    'permission_callback' => array( $this, 'update_item_permissions_check' ),
                    'args'                => $this->get_endpoint_args_for_item_schema( WP_REST_Server::EDITABLE ),
                ),
                array(
                    'methods'             => WP_REST_Server::DELETABLE,
                    'callback'            => array( $this, 'delete_item' ),
                    'permission_callback' => array( $this, 'delete_item_permissions_check' ),
                ),
            )
        );
    }

    /**
     * Get items permissions check
     *
     * @param WP_REST_Request $request Request object.
     * @return bool|WP_Error
     */
    public function get_items_permissions_check( $request ) {
        // For listing: require logged in
        if ( ! is_user_logged_in() ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You must be logged in to view resources.', 'plugin-name' ),
                array( 'status' => 401 )
            );
        }
        return true;
    }

    /**
     * Create item permissions check
     *
     * @param WP_REST_Request $request Request object.
     * @return bool|WP_Error
     */
    public function create_item_permissions_check( $request ) {
        // For creation: require appropriate capability
        if ( ! current_user_can( 'edit_posts' ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to create resources.', 'plugin-name' ),
                array( 'status' => 403 )
            );
        }
        return true;
    }

    /**
     * Get item permissions check
     *
     * @param WP_REST_Request $request Request object.
     * @return bool|WP_Error
     */
    public function get_item_permissions_check( $request ) {
        if ( ! is_user_logged_in() ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You must be logged in.', 'plugin-name' ),
                array( 'status' => 401 )
            );
        }

        $item = $this->get_resource( $request->get_param( 'id' ) );

        if ( ! $item ) {
            return new WP_Error(
                'not_found',
                __( 'Resource not found.', 'plugin-name' ),
                array( 'status' => 404 )
            );
        }

        // Check ownership or admin
        if ( $item->user_id !== get_current_user_id() && ! current_user_can( 'manage_options' ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to view this resource.', 'plugin-name' ),
                array( 'status' => 403 )
            );
        }

        return true;
    }

    /**
     * Update item permissions check
     *
     * @param WP_REST_Request $request Request object.
     * @return bool|WP_Error
     */
    public function update_item_permissions_check( $request ) {
        // Same logic as get_item for updates
        return $this->get_item_permissions_check( $request );
    }

    /**
     * Delete item permissions check
     *
     * @param WP_REST_Request $request Request object.
     * @return bool|WP_Error
     */
    public function delete_item_permissions_check( $request ) {
        // More restrictive: require admin or ownership + delete capability
        if ( ! is_user_logged_in() ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You must be logged in.', 'plugin-name' ),
                array( 'status' => 401 )
            );
        }

        $item = $this->get_resource( $request->get_param( 'id' ) );

        if ( ! $item ) {
            return new WP_Error(
                'not_found',
                __( 'Resource not found.', 'plugin-name' ),
                array( 'status' => 404 )
            );
        }

        // Only owner or admin can delete
        if ( $item->user_id !== get_current_user_id() && ! current_user_can( 'manage_options' ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to delete this resource.', 'plugin-name' ),
                array( 'status' => 403 )
            );
        }

        return true;
    }

    // Implement callback methods: get_items(), create_item(), get_item(), update_item(), delete_item()
    // ...
}
```

---

## Testing REST API Security

### Manual Testing

```bash
# Test without authentication (should fail for protected endpoints)
curl -X POST http://localhost:8080/wp-json/fair-payments-connector/v1/payments \
  -H "Content-Type: application/json" \
  -d '{"amount":"10.00","currency":"EUR"}'

# Test with valid nonce (should succeed)
# Get nonce from browser console: wp.apiFetch.nonceMiddleware.nonce
curl -X POST http://localhost:8080/wp-json/fair-payments-connector/v1/payments \
  -H "Content-Type: application/json" \
  -H "X-WP-Nonce: YOUR_NONCE_HERE" \
  -H "Cookie: YOUR_COOKIES_HERE" \
  -d '{"amount":"10.00","currency":"EUR"}'
```

### Automated Testing

Every REST controller gets a Playwright API spec in `src/API/__tests__/`
(see [TESTING.md](./TESTING.md)) that verifies:

-   Permission callbacks work correctly
-   Unauthorized requests return 401/403
-   Valid requests succeed

---

## Cross-Plugin Extension Hooks

When a companion plugin (e.g. `fair-audience`) needs to enrich or react to a
base plugin's REST create path — instead of registering a competing route
that duplicates validation, pricing, and payment logic — expose the seam as a
filter (for shaping data before it's used) and/or an action (for reacting
after a write completes). This keeps the base route the single source of
truth and lets experimental features stay additive.

### Example: `fair-events` unified signup

`fair-events/src/blocks/event-signup/render.php` (base render — the
cache-safe baseline every viewer gets, see below),
`fair-events/src/Services/SignupFieldsetRenderer.php` (the ticket-type/
ticket-options fieldset markup, shared between the base render and the
viewer-context endpoint), and `fair-events/src/API/GetTicketsController.php`
(the `fair-events/v1/get-tickets` create route, plus its `viewer-context`
sub-route) expose:

-   **`fair_events_signup_render_context` filter** — the base render builds a
    context array (`event_date_id`, `pricing_event_date_id`, `ticket_types`,
    `price_by_type_id`, `active_sale_period`, `occurrences_for_picker`,
    `ticket_options`, `minimum_activities`,
    `callback_status`/`callback_tx_id`/`callback_token`, `prefill_name`,
    `prefill_email`, `submit_button_text`, `suppress_form`) and runs it
    through this filter before rendering. Since a full-page cache stores and
    replays this render for every viewer (#1300), `ticket_types` here already
    excludes any group-restricted tier, and `prefill_name`/`prefill_email`/
    `suppress_form`/every occurrence's `signed_up` are always their
    viewer-independent defaults (`''`/`''`/`false`/`false`) — **no consumer
    may set viewer-dependent state through this filter.** It exists only for
    a future genuinely viewer-independent extension; fair-audience does not
    hook it. Per-viewer personalization is resolved by the
    `fair_events_signup_viewer_context` filter below instead.
-   **`fair_events_signup_viewer_context` filter** — resolved at request time
    by `GetTicketsController::get_viewer_context()`
    (`GET fair-events/v1/get-tickets/viewer-context?event_date_id=…`, with an
    optional sanitized `participant_token`), never by the render a
    full-page cache stores. frontend.js calls this endpoint after load for
    every page view — cached or not — and patches the response into the DOM,
    so the visible result never depends on who the page happened to be
    rendered for. The endpoint rebuilds the same-shaped context as
    `fair_events_signup_render_context` above, but *unfiltered* (including
    group-restricted tiers — unless group membership can't be verified
    because Fair Audience or Fair Audience Experimental is inactive, in
    which case they fail closed and are left out, #1298), plus a
    `viewer_resolved` key (`false` by
    default), the optional request token, and
    `token_identity_validated` (`false` by default). A companion plugin
    validates the token server-side and sets `viewer_resolved = true` whenever it
    recognises the viewer (fair-audience's
    `SignupHookBridge::enrich_render_context()` — the same method, now
    hooked to this filter instead) and overrides `ticket_types`/
    `price_by_type_id` (participant-filtered/discounted), `prefill_name`/
    `prefill_email`, and each `occurrences_for_picker` row's `signed_up`.
    The context also carries `separate_surname` (`true`): the form has its
    own surname field (#2215), so a companion fills `prefill_name` and
    `prefill_surname` apart. Without the key — an older fair-events — it
    sends the whole name in `prefill_name`.
    The context also carries `existing_signup_slot` (`true`): fair-events
    renders what the viewer already holds in a slot of its own (below), so
    a viewer who holds a ticket keeps the form and `suppress_form` stays
    `false`. A companion that does not find the key — an older fair-events —
    falls back to `suppress_form = true` and its card in place of the form.
    Occurrences marked `signed_up` are labelled, never disabled: buying
    again for a date already held is a purchase of its own (#1526). When
    `viewer_resolved` is true the endpoint renders the personalized
    fragments below and returns them as HTML (reusing
    `SignupFieldsetRenderer` and the same render-slot actions the base
    render fires — no templating logic duplicated in JavaScript); an
    unrecognised viewer (the common case) gets an empty/no-op response, so
    no rendering work happens for the anonymous majority. Response shape:
    `viewer_resolved`, `suppress_form`, `ticket_type_fieldset_html` /
    `ticket_options_fieldset_html` (the two fieldsets, HTML or `null`),
    `existing_signup_html` (what the viewer already holds, HTML or `null`),
    `before_form_html` / `before_submit_html` / `after_form_html` (the three
    in-form render-slot actions' captured output, HTML or `null`),
    `occurrences_signed_up` (event_date_ids), `prefill_name`,
    `prefill_surname`, `prefill_email`, and the non-secret `token_identity_validated` boolean. The token itself and
    participant ID are never returned. Every response — anonymous and
    register-another-person ones included — also carries `series_coverage`
    (`SeriesCoverage::for_event_date()`, `null` outside a series): each
    upcoming date as `{ id, label, full, signed_up, remaining }`, with
    `label` formatted site-local and `remaining` the places left (`null` when
    unlimited), and `whole_series`, the dates a whole-series ticket bought now
    covers (TicketCapacity's rule). render.php embeds the same payload as the
    form's `data-series-coverage`; frontend.js reads that once into the
    form's state and replaces it from this response, since a cached page can
    show stale availability. Every response likewise carries
    `purchase_availability` (`PurchaseAvailability::for_form()`, embedded as
    `data-purchase-availability`): `max_tickets` (the per-purchase limit,
    10), `event_date` (places left on a date outside a series, `null` when
    unlimited), `ticket_types` (places left by ticket type ID, `null` when
    unlimited), `sold_out` (ticket type IDs that can't be bought) and
    `all_sold_out`. Sold-out types stay listed, labelled, and disabled. The
    form caps the quantity at the smallest of these limits. Checkout refuses
    more than `max_tickets` tickets or dates with a `400`
    (`too_many_tickets` / `too_many_dates`) before saving anything. It still
    rechecks places under its lock, and its `409` shortage errors carry
    `event_date_id` or `ticket_type_id` with `remaining`.
    frontend.js places `existing_signup_html` in a
    `fair-events-get-tickets-existing` wrapper just before the `<form>`,
    outside it, so none of its controls is validated or submitted with a new
    purchase. It swaps the `<form>` for a `fair-events-get-tickets-companion`
    wrapper client-side only when `suppress_form` is true, instead of
    patching the fieldsets.
-   **`fair_events_signup_render_existing_signup` action** — fired with the
    same context just before the `<form>` (a no-op on the base render) and
    by the viewer-context endpoint into `existing_signup_html`. fair-audience
    renders the signed-up card here: every confirmed ticket the participant
    holds for the date — a whole-series pass included — with its own type
    and activities, read from the ticket units (the relationship's ticket
    type and activities are the fallback for admissions without units only),
    followed by its "add activities" section. The card offers "Cancel
    signup" only for an admission without tickets (see
    `DELETE fair-audience/v1/event-signup` under "Canonical signup store").
    Inside the form, `fair_events_signup_render_before_form` then heads the
    purchase "Buy another ticket for yourself" with the recognised name and
    email, followed by "Not you? Start fresh" (the identity reset) and
    fair-audience's own `fair_audience_signup_identity_actions` action. The
    buyer of a recognised viewer's purchase is always that participant,
    whatever name or email the form is sent with. "Register another person"
    is a third, separate choice, offered at the bottom of the signed-up card
    — see "Registering another person" below.
-   **Three render-slot actions**, all passed the context from whichever
    filter above ran (so they no-op on the base render's un-enriched
    context, and produce fragments on the viewer-context endpoint's enriched
    one): `fair_events_signup_render_before_form` and
    `fair_events_signup_render_after_form` let a companion plugin contribute
    UI fragments (e.g. a resume/retry card, the signed-up/cancel card, or
    fair-audience's "add activities" section) either inside the `<form>` (or
    its client-side companion swap) or inside the base render's (now
    effectively unreachable, kept for future use) `suppress_form` wrapper
    div. A third action, `fair_events_signup_render_before_submit`, fires
    immediately before the submit button — fair-audience uses it to render a
    group discount note. `ticket_options` is a list of
    `[ id, name, short_name, price, is_full ]` resolved by fair-events'
    own `ActivitySelection::offered_options()` — the event's activities that
    have a price right now, with or without a companion plugin; fair-audience's
    `SignupHookBridge::enrich_render_context()` overrides each option's
    `price` with the viewer's group discount and, for a recognised viewer
    already signed up for this
    event date, adds `addable_options` (options they don't already have) and
    `current_activity_names`. `minimum_activities` is the event-date global
    requirement, capped at `count( $ticket_options )`; a ticket type can raise
    it further via its own `minimum_activities` property — see
    `frontend.js`' `getEffectiveActivityMinimum()`.
-   **Registering another person (#1528)** — a visitor the browser merely
    remembers (identity source `audience_session`, not signed in) who holds
    a ticket for the date gets a "Register another person" button on the
    signed-up card. fair-audience renders it only when the viewer context
    carries `register_another_person_slot` (`true` from a fair-events that
    can open the form), so an older fair-events never shows a dead action.
    It is never offered for a signed participant link or a signed-in
    account, with or without a participant of its own.

    frontend.js keeps the mode in memory, per block: it replaces the form
    with a copy of the untouched baseline form (no identity, selection,
    answers, consent or checkout key), headed "Registering another person"
    with "Back to your ticket", and hides the viewer's own tickets. The mode
    ends when the visitor goes back, completes a free registration, or
    reloads; the viewer's own context is then fetched again. Viewer-context
    responses are applied only while their request is the block's latest.

    Both routes take the boolean `register_another_person`:

    -   `GET …/get-tickets/viewer-context?register_another_person=1` passes
        `register_another_person: true` in the filtered context; fair-audience
        then resolves nobody. The response has `register_another_person:
        true`, `viewer_resolved: false`, empty prefill, no existing-signup or
        render-slot fragments, and — unlike the ordinary anonymous no-op —
        freshly rendered `ticket_type_fieldset_html` /
        `ticket_options_fieldset_html` for an anonymous visitor: no
        group-restricted tier, undiscounted prices. The form cannot be
        submitted before this response arrived.
    -   `POST …/get-tickets` with the flag is the ordinary new-participant
        purchase. Every hook that receives `$participant_token` also
        receives a trailing `$request_context` array
        (`[ 'register_another_person' => bool ]`); with the flag set,
        `GroupSignupPricing::resolve_viewer_identity()` returns no
        participant, so the audience cookie decides nothing: not the buyer,
        the ticket-type restriction, the ticket or activity prices, nor the
        transaction's participant. `link_participant()` does not set or
        replace the session cookie. An email that belongs to an existing
        participant — the remembered one's included — gets the usual
        `email_recognized` answer and emailed link.
    -   Either route answers 400 `register_another_person_unavailable` when
        the flag comes with a `participant_token` or from a signed-in
        account. The flag grants no access to any participant; validation,
        capacity and rate limits are those of any public signup.
    -   The flag is part of the idempotency fingerprint (only when set), so
        a key used for the visitor's own purchase answers 409
        `idempotency_key_reused` for one made for another person. A paid
        purchase stores `register_another_person` in its transaction
        metadata; `retry-payment` carries it to the new transaction and
        resolves the buyer from the signups and their email, never from the
        cookie. Payment return and polling are authorized by the
        transaction's own token or the `SignupPaymentSession` cookie, as for
        any purchase.
-   **Idempotency key** — `POST fair-events/v1/get-tickets` accepts an
    optional `idempotency_key` (16–128 characters of `A-Za-z0-9_-`; the
    public form sends a random one). `Services\CheckoutReservation` reserves
    the places and resolves a repeated key; the controller finishes the
    checkout it returns. `Services\CheckoutPayment` creates the transaction
    with its payment links (`prepare()`) and starts the payment (`start()`).
    Between the two, `Services\CheckoutCompletion` runs the signup
    hooks and saves the answers. `API\CheckoutResponse` builds the
    success payload, the same for a new and a repeated request.
    `Services\PaymentRetry` and `Services\PaymentCancellation` carry out
    `retry-payment` and `cancel-payment`. One key is one intended purchase:
    -   The first request with a key saves the key (hashed) with its signup
        row(s) in `fair_events_checkout_keys`, in the same transaction and
        under the same capacity locks, so concurrent requests with one key
        run one after the other and converge on the same purchase. A
        `multiple_instances` checkout has one key for all its signup rows.
    -   A repeated key is resolved **before** the rate limit and before any
        capacity, price or availability check, and never creates another
        signup, ticket unit, capacity reservation, transaction or provider
        payment. It returns the purchase's result: `confirmed` (free, or
        paid meanwhile), or `payment_required` with the same transaction and
        checkout link while that payment is open.
    -   A checkout interrupted part-way (e.g. the provider failed while the
        payment was being started) is continued from what was persisted by
        the next request with its key: the transaction is created only when
        the signups have none, the signup hooks run once, and the payment is
        started through `TransactionAPI::resume_payment()`, which returns an
        open payment as it is instead of creating a second one. When the
        answer to an earlier request was lost, its payment is looked up at
        Mollie and continued; while that can't be settled, nothing is
        created and the request answers 503 `payments_unavailable`
        ([TICKET_PAYMENT_LIFECYCLE.md § One payment for an attempt](./TICKET_PAYMENT_LIFECYCLE.md#one-payment-for-an-attempt)).
        During the provider call only a named lock on that one transaction
        is held, no rows or capacity; the request finishing a checkout holds
        a time-limited claim on its key record, and a repeat arriving
        meanwhile waits for it (409 `checkout_in_progress` if it takes too
        long).
    -   The same key with different purchase details is refused with 409
        `idempotency_key_reused`. A key whose purchase failed, was cancelled
        or expired stays used and answers 409 `checkout_closed`; a payment
        in flight at the bank answers 409 `payment_processing`. Buying again
        — after a completed, failed, cancelled or expired checkout alike —
        takes a new key. Retrying a failed payment stays on the
        `retry-payment` route and that checkout's own signups. Repeating
        `retry-payment`, or the checkout's key, after a retry continues the
        attempt that retry started; it answers `confirmed` when that payment
        turns out to be paid.
    -   Keys of confirmed purchases are kept for good. Others are deleted by
        the hourly cleanup once `CheckoutKey::RETENTION_SECONDS` (30 days)
        passed and none of their signups is confirmed or pending.
    -   A request without a key is not protected against being repeated.
-   **Rate limits** — `POST fair-events/v1/get-tickets` keeps two separate
    transient counters and answers 429 `rate_limited`, with one generic
    message, when either is reached:
    -   **Per email** (case-insensitive): 10 checkouts, counted once a
        checkout's signup rows are committed — one per checkout, whatever
        its quantity or number of occurrences, and also when starting its
        payment fails afterwards. A request rejected before that
        (validation, capacity, a rolled-back save, a deferred response)
        and a repeated idempotency key count nothing. The counter expires
        15 minutes after the last counted checkout; only a counted
        checkout refreshes it.
    -   **Per IP**: 20 attempts an hour, counted when a request reaches a
        checkout (before the reservation, so a capacity failure counts),
        enters the `multiple_instances` path, or gets a deferred response.

    Emails are typed by visitors and prove nothing about who is asking, so
    the email counter is not the only control. Neither counter is atomic
    under concurrent requests.
-   **`fair_events_signup_precheck_error` filter** — `GetTicketsController::create_signup()`
    runs this immediately after the event date is validated, before ticket-type
    or options validation, so it covers the single-, `multiple_instances`- and
    no-ticket-type paths alike:
    `apply_filters( 'fair_events_signup_precheck_error', null, $event_date_id, $email, $ticket_type_id, $participant_token, $request_context )`.
    Returning a `WP_Error` rejects the signup; `null` (the default) allows it
    to proceed. It is not run for a repeated idempotency key. **A participant
    already holding a ticket for the date is not a reason to reject** — each
    checkout is its own purchase (see "Canonical signup store" below), and
    accidental repeats are stopped by the idempotency key, not by the
    participant's relationship. fair-audience no longer hooks this filter
    (it used to return 409 `already_signed_up`).
-   **`fair_events_signup_deferred_response` filter** — `GetTicketsController::create_signup()`
    runs this right after the precheck, still before any signup, participant
    link or payment exists:
    `apply_filters( 'fair_events_signup_deferred_response', null, $submission, $participant_token, $request_context )`.
    `$submission` holds only sanitized values: `event_date_id`, `name`,
    `surname` (empty when none, #2215), `email`, `ticket_type_id`, `quantity`, `mailing_opt_in`,
    `ticket_option_ids`, `ticket_activities` (one list per ticket),
    `event_date_ids` and `questionnaire_answers`. Returning an array sends it
    as the response instead of saving anything, and counts as an attempt
    against the per-IP rate limit (nothing was created, so not against the
    email's); `null` (the default) lets the signup proceed. Like
    the precheck, it is not run for a repeated idempotency key.
    fair-audience uses it for a typed email that belongs to an existing
    participant the browser is not known to be (no valid participant token,
    no signed-in account with a participant, and no audience session for that
    participant): it stashes the submission, emails a single-use link and
    answers `{ status: 'email_recognized' }`, so a guessed email can neither
    sign someone up nor open a session as them. The link carries
    `participant_token` and `resume`; the unified frontend reads both from
    the URL and fetches the stash once from
    `GET fair-audience/v1/event-signup/resume`, a route fair-audience names
    in its `fair_events_signup_render_before_form` fragment.
-   **Ticket eligibility** — `Services\TicketEligibility` holds the rules for
    which tickets a buyer may purchase: the ticket type, its restrictions and
    A la carta quote, the chosen occurrences, the activities, and refusing a
    ticket without a price. `GetTicketsController` decides when each rule
    runs, since the other checks and filters listed here sit between them.
-   **`fair_events_signup_ticket_type_error` filter** — `TicketEligibility::ticket_type()`
    runs this right after a submitted ticket type is validated and confirmed
    not disabled: `apply_filters( 'fair_events_signup_ticket_type_error', null, $ticket_type_id, $event_date_id, $participant_token, $request_context )`.
    Returning a `WP_Error` rejects the signup with that error (fair-audience
    returns a 403 `ticket_type_restricted` when the ticket type is
    group-restricted and the viewer isn't a member); returning `null` (the
    default) allows the signup to proceed. Runs once before either the
    single- or `multiple_instances` path dispatches, so it covers both.
-   **`fair_events_signup_unit_price` filter** — runs immediately after
    `TicketPricing::resolve_unit_price()` in both `create_signup()` and
    `create_multi_instance_signup()`: `apply_filters( 'fair_events_signup_unit_price', $unit_price, $ticket_type_id, $event_date_id, $participant_token, $request_context )`.
    A companion plugin uses this to apply participant-specific discounts (e.g.
    a group pricing rule) on top of the base price; `$unit_price` is `null`
    when no active sale period configures one, which a filter callback should
    pass through unchanged. This is a dedicated seam rather than the
    pre-existing `fair_events_resolve_ticket_price` filter (which is also the
    base price inside `EventSignupPricing::resolve_price_for_ticket_type()` —
    hooking it here would double-discount that path).
-   **Activities for each ticket** — a purchase of several tickets sends
    `ticket_activities`, one list of option IDs per ticket in ticket order
    (up to 100 lists of up to 50 IDs). A single ticket may instead send the
    flat `ticket_option_ids`. A list count that does not match `quantity`, or
    `ticket_option_ids` with a quantity above 1, is refused with 400
    `activity_selection_mismatch`; sending both fields is 400
    `ambiguous_activity_selection`. One selection is never copied across the
    quantity, and the quantity is never reduced to fit it.
-   **Activity selection and pricing are owned by fair-events.**
    `TicketEligibility::unit_options()` validates each distinct selection
    among the purchase's tickets with
    `FairEvents\Services\ActivitySelection::validate()` — unconditionally
    (outside the `if ( $ticket_type_id )` block, so a global
    minimum-activities requirement still applies to a signup with no ticket
    type). It returns 400 `invalid_ticket_option` for an ID that doesn't
    belong to the event date, 409 `ticket_option_unavailable` naming an
    activity that has no price for the sale period on sale, 409
    `ticket_option_full` naming the activity when it has no capacity left,
    400 `activities_disabled` / `maximum_activities_exceeded` /
    `minimum_activities_not_met` when the selection breaks the ticket type's
    rule, and 409 `activity_minimum_unavailable` when too few activities can
    be selected at all. Capacity across all of the purchase's tickets is
    enforced afterwards by `TicketCapacity`, under its lock.
    `FairEvents\Services\ActivityOptionPriceResolver` resolves each
    activity's base price (a flat price, or the row for the active sale
    period); a missing price is unavailable, never free. The signup render
    and `GET /get-tickets/viewer-context` use the same resolver through
    `ActivitySelection::offered_options()`, so an unavailable activity is
    not offered in the first place.
-   **`fair_events_signup_options_error` filter** — runs right after that
    validation, once per distinct selection, so a companion plugin can add
    a restriction of its own:
    `apply_filters( 'fair_events_signup_options_error', $error, $ticket_option_ids, $config_event_date_id, $ticket_type_id, $participant_token, $event_date_id, $request_context )`,
    where `$error` is fair-events' own result (`null` when the selection is
    valid), `$ticket_option_ids` is one ticket's sanitized (deduped, capped
    at 50) selection, `$config_event_date_id` is the series-master-resolved
    event date and `$event_date_id` is the occurrence bought. Returning a
    `WP_Error` rejects the signup. No consumer in this repository.
-   **`fair_events_signup_option_prices` filter** — fair-events builds the
    activity line items itself: one line per activity, its quantity the
    number of tickets that selected it, never folded into the ticket line,
    so the finance ledger names what was bought. An activity priced at zero
    gets no line. Before building them it passes the base prices through
    `apply_filters( 'fair_events_signup_option_prices', $prices, $config_event_date_id, $participant_token, $request_context )`
    (`$prices` keyed by option ID), so a companion plugin can lower a price
    for a recognised participant. A callback returns the same keys and must
    not add charges of its own — it adjusts prices, fair-events charges
    them. This replaces the former `fair_events_signup_option_line_items`
    filter, which is no longer applied.
-   **Amounts (#1366).** Both create paths build the purchase's line items
    first and take everything from them through
    `FairEventsShared\LineItemTotals` (two decimals, half up — see
    [PHP_PATTERNS.md](./PHP_PATTERNS.md#monetary-totals-lineitemtotals)): the
    signup's stored `amount`, the free-versus-paid decision, the `amount` in
    the response and the transaction's line items. A `multiple_instances`
    purchase stores each occurrence's own rounded line total on its signup
    row, so the rows add up to the shared transaction. The total is passed
    to `TransactionAPI::create_transaction()` as `expected_amount`; a payment
    filter that changes the line items afterwards gets the checkout refused
    with 409 `transaction_amount_mismatch` instead of charged.
-   **`fair_events_signup_created` action** — fires
    `( $signup_id, $event_date_id, $name, $email, $ticket_selection, $transaction_id, $participant_token, $request_context )`
    after a signup row is persisted through the base create path (once per
    row for multi-occurrence signups; `$transaction_id` is `null` on the free
    path). `$ticket_selection` carries `'ticket_type_id'`, `'quantity'`,
    `'ticket_option_ids'` (every activity selected, deduped) and
    `'ticket_activities'` (one list per ticket), or `'event_date_ids'` for
    `'multiple_instances'` types, plus `'mailing_opt_in'` (bool) and
    `'activities_stored'` (true: fair-events already wrote the activities on
    the tickets, so a listener must not attach them again). `$name` is the
    stored name without the surname; `$request_context['surname']` carries
    the surname (empty when none, absent before #2215), so listeners written
    for one name keep working. A companion plugin hooks this to
    create/link its own participant record, set a session cookie, or send its
    own confirmation email — instead of owning a competing create route.
-   **`fair_events_signup_transaction_participant_id` filter** — runs just
    before a paid purchase's, shared series purchase's or base-route retry's
    transaction is created:
    `apply_filters( 'fair_events_signup_transaction_participant_id', null, $signup_ids, $email, $participant_token, $request_context )`
    (`$participant_token` is `''` on a retry; `$request_context` is then
    rebuilt from the transaction's metadata). A positive ID is passed to
    `TransactionAPI::create_transaction()` as `participant_id`, so the
    connector's general email/user lookup (`fair_payment_resolve_participant_id`)
    cannot pick a different participant; `null` (the default) leaves that
    lookup in place. fair-audience returns the participant the signups
    already carry (a retry, and only when they all name the same one), else
    the buyer `link_participant()` is about to resolve — the trusted viewer
    identity, then the participant with the submitted email. A first-time
    buyer has none yet.
-   **`fair_events_signup_transaction_created` action** — fires
    `( $transaction_id, $signup_ids )` once every signup row of a paid
    purchase, shared series purchase or base-route retry is attached to the
    transaction and has had its `fair_events_signup_created` listeners run,
    before payment is initiated. fair-audience
    (`FairAudience\Services\TransactionParticipantLink`) writes the
    transaction's `participant_id` when every signup names the same
    participant — with a conditional update that only fills an empty link,
    so a link set meanwhile is never replaced — and records the transaction
    in its ledger against that participant's registration on each signup's
    date, including one that was already `signed_up`. A transaction already
    linked, or recorded, to another participant is left unchanged. Repeated
    calls are no-ops. Without a listener the transaction stays as the
    connector created it.
-   **Payment confirmation** — `SignupPaymentState::resolve_for_transaction()`
    (the return-from-payment card and `GET …/get-tickets/payment-state`)
    includes `tickets`: one `{ ticket_type, activities }` entry per ticket of
    that transaction's own signups, so the card lists the purchase just paid
    for and never a ticket from an earlier one. The confirmed card links
    back to the signup form, where the tickets now held are listed and
    another purchase can begin; a free purchase offers the same link in
    place of the form.
-   **`fair_events_signup_confirmed` / `fair_events_signup_payment_failed`
    actions** — `fair-events/src/Hooks/PaymentHooks.php` fires one of these
    per resolved signup row (`$signup, $transaction`) after a
    `fair-payments-connector` webhook flips a base-route signup's `status` to
    `confirmed`/`failed`. `$signup` is the full `fair_events_signups` row
    (status already updated). A companion plugin hooks these to mirror the
    confirmation/failure onto its own operational record (e.g. flipping a
    `pending_payment` relationship to a confirmed label and recording the
    charge) instead of relying solely on its own webhook listener, which
    never sees transactions created through the base route — and, on
    confirmation, to send its own paid-signup confirmation email, since the
    free path's `fair_events_signup_created` listener never sees a paid
    signup's confirmation.
-   **`fair_events_capacity_legacy_admissions` filter** — `TicketCapacity`
    (`fair-events/src/Services/TicketCapacity.php`) counts event-date and
    ticket-type capacity from individual ticket units, and runs
    `apply_filters( 'fair_events_capacity_legacy_admissions', 0, $scope, $id )`
    (`$scope` is `'event_date'` or `'ticket_type'`) to add active admissions
    with no `fair_events_signups` row behind them. fair-audience reports its
    `signed_up` and unexpired `pending_payment` relationships whose
    participant has no signup for the same event date or ticket type, so
    older and hand-added admissions keep their places without being counted
    twice.
-   **`fair_events_capacity_legacy_activity_selections` filter** —
    `TicketCapacity::count_ticket_option()` runs
    `apply_filters( 'fair_events_capacity_legacy_activity_selections', 0, $ticket_option_id, $event_date_id, $series_ids )`
    to add active activity selections not stored on a ticket. fair-audience
    reports participant-level selections not attributed to a ticket, on an
    active relationship, counted on the relationship's date (on every date
    of the series for a whole-series pass).

-   **`fair_events_tickets_deleting` action** — `EventTicket` fires
    `do_action( 'fair_events_tickets_deleting', $ticket_ids )` just before it
    deletes ticket units: positions beyond a reduced quantity
    (`reconcile_signup()`) or every unit of a deleted signup
    (`delete_by_signup_id()`). It also fires right after an administrator
    deletes one cancelled ticket (`mark_deleted()`), whose row stays but is
    hidden for good. It runs inside the caller's transaction, where there is
    one. A listener that writes also adds its tables to the
    `fair_events_ticket_deletion_tables` filter, so a ticket is only deleted
    when they can be rolled back too. fair-form detaches the Fair Form answers linked to those tickets
    (see "Fair Form answers per ticket" below).

-   **`fair_events_signup_moved` / `fair_events_signup_ticket_type_changed`
    actions** — `GetTicketsController::update_item()` fires one of these
    after an administrator moved a confirmed signup to another occurrence of
    its series (`$signup, $from_event_date_id`) or gave it another ticket type
    (`$signup, $from_ticket_type_id`). The signup and its units not cancelled
    or refunded on their own have already changed; `$signup` is the updated
    `fair_events_signups` row. fair-audience moves or retypes the
    participant's relationship, unless another active signup of theirs on the
    source date still backs it; a relationship already on the target date is
    kept and the source one removed rather than duplicated.

-   **`fair_events_ticket_refunded` action** — `TicketRefunds` fires it once,
    after Mollie reported an organizer's refund of one ticket as completed
    (`$ticket, $refund`: the `fair_events_tickets` row and its
    `fair_events_ticket_refunds` row, #2469). Only money was returned: the
    ticket keeps its status and places (#2929). A completed session refund fires
    `fair_events_ticket_session_refunded` (`$ticket, $activity, $refund`)
    instead. fair-audience reconciles the purchaser's relationship on the
    former, which changes nothing while the ticket is active, and still follows
    a Fair Events version that released the ticket.

-   **`fair_events_ticket_revoked` / `fair_events_ticket_session_revoked`
    actions** — `TicketRevocation` fires one after an administrator cancelled a
    ticket (`$ticket`) or one of its sessions (`$ticket, $activity`) through
    `POST fair-events/v1/tickets/{id}/revoke` or
    `POST fair-events/v1/ticket-sessions/{id}/revoke` (#2929). They may fire
    again for the same row. The former also fires, once, after **Cancel ticket**
    on fair-audience's Audience tab was saved together with its relationships
    (`TicketRevocation::revoke_ticket_on_date()`, #2953). Admission has ended
    and the places are free; no money moved. fair-audience reconciles the
    purchaser's and holder's relationships with the tickets left on the date.
    Nothing consumes the session action. See
    [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md).

-   **`fair_events_registration_removed` action** — `RegistrationRemoval` fires
    it after an administrator's deletion of a registration committed
    (`$signup_id, $outcome`: `deleted` when the row is gone,
    `attendance_removed` when the purchase was kept, #2927). It may fire again
    for the same registration. fair-audience settles the participations stored
    in `fair_events_registration_removals`; the whole contract is in
    [REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md).

**`accepted_args` contract.** Register each hook with `accepted_args` matching
what the call site above actually passes — not the callback's own parameter
count, and never a value the callback can't accept. A callback that requires
more arguments than the hook is registered with makes WordPress call it with
too few, throwing `ArgumentCountError` on every dispatch (#1310: two of
`SignupHookBridge`'s filters were registered one argument short, so every
unified-signup submission fatal'd):

| Hook                                  | args passed | `add_filter`/`add_action` call            |
| -------------------------------------- | :---------: | ------------------------------------------ |
| `fair_events_signup_viewer_context`    | 1           | `add_filter( ..., 10, 1 )`                 |
| `fair_events_signup_precheck_error`    | 6           | `add_filter( ..., 10, 6 )` (no consumer)   |
| `fair_events_signup_deferred_response` | 4           | `add_filter( ..., 10, 4 )`                 |
| `fair_events_signup_render_existing_signup` | 1      | `add_action( ..., 10, 1 )`                 |
| `fair_events_signup_render_before_form` | 1          | `add_action( ..., 10, 1 )`                 |
| `fair_events_signup_render_before_submit` | 1        | `add_action( ..., 10, 1 )`                 |
| `fair_events_signup_render_after_form` | 1           | `add_action( ..., 10, 1 )`                 |
| `fair_events_signup_ticket_type_error` | 5           | `add_filter( ..., 10, 5 )`                 |
| `fair_events_signup_unit_price`        | 5           | `add_filter( ..., 10, 5 )`                 |
| `fair_events_signup_options_error`     | 7           | `add_filter( ..., 10, 7 )` (no consumer)   |
| `fair_events_signup_option_prices`     | 4           | `add_filter( ..., 10, 4 )`                 |
| `fair_events_signup_transaction_participant_id` | 5  | `add_filter( ..., 10, 5 )`                 |
| `fair_events_signup_created`           | 8           | `add_action( ..., 10, 8 )`                 |
| `fair_events_signup_transaction_created` | 2         | `add_action( ..., 10, 2 )`                 |
| `fair_events_signup_confirmed`         | 2           | `add_action( ..., 10, 2 )`                 |
| `fair_events_signup_payment_failed`    | 2           | `add_action( ..., 10, 2 )`                 |
| `fair_events_capacity_legacy_admissions` | 3          | `add_filter( ..., 10, 3 )`                 |
| `fair_events_capacity_legacy_activity_selections` | 4 | `add_filter( ..., 10, 4 )`                 |
| `fair_events_tickets_deleting`         | 1           | `add_action( ..., 10, 1 )`                 |
| `fair_events_signup_moved`             | 2           | `add_action( ..., 10, 2 )`                 |
| `fair_events_signup_ticket_type_changed` | 2         | `add_action( ..., 10, 1 )` or `2`          |
| `fair_events_ticket_refunded`          | 2           | `add_action( ..., 10, 1 )`                 |
| `fair_events_ticket_session_refunded`  | 3           | `add_action( ..., 10, 3 )` (no consumer)   |
| `fair_events_ticket_revoked`           | 1           | `add_action( ..., 10, 1 )`                 |
| `fair_events_ticket_session_revoked`   | 2           | `add_action( ..., 10, 2 )` (no consumer)   |
| `fair_events_registration_removed`     | 2           | `add_action( ..., 10, 1 )`                 |

A registered `accepted_args` may be lower than "args passed" — the callback
just won't receive the trailing ones — but never lower than the callback's own
required-parameter count. `fair-audience/__tests__/Hooks/SignupHookBridgeRegistrationTest.php`
locks this table against `SignupHookBridge::init()` with a reflection check,
so a future hook/registration mismatch fails CI instead of only surfacing as a
500 on the live signup form.

`fair-audience/src/Hooks/SignupHookBridge.php` is the reference consumer:
it hooks `fair_events_signup_created` to link a `Participant`/`EventParticipant`
for the anonymous/linked signup case, and `fair_events_signup_confirmed` /
`fair_events_signup_payment_failed` to flip that `EventParticipant`'s label
and (on confirmation) record the charge in its transaction ledger. It also
hooks `fair_events_signup_option_prices` to apply the viewer's group
discounts to the base activity prices fair-events resolved (the discount
math lives in `fair-audience/src/Services/SignupActivities.php`, mirroring
`GroupSignupPricing.php` from #1242). The selected activities themselves are
written on the purchase's tickets by fair-events (see "Activities and
attendance per ticket" below). The unified block reads a
`participant_token` from the page URL and sends it only through uncached REST
requests. fair-audience validates it before making that identity authoritative
for hydration, restriction checks, pricing, and linkage, and refreshes the
audience session. Invalid supplied tokens resolve anonymously rather than
falling back to another browser identity. A visitor who types the email of
an existing participant without being recognised as them gets a link by
email instead of a signup (`fair_events_signup_deferred_response`, above).
Identity pre-fill, cancel/resignup, per-occurrence signup status and
whole-series passes are all bridged through this contract, no parallel
template.

### Canonical signup store — participant write-back and multiplicity

`fair_events_signups.participant_id` links each purchase record back to the
companion plugin's participant, written by the `fair_events_signup_created`
hook consumer (see `SignupHookBridge::link_participant()`) while the purchase
is created. Existing rows are never linked afterwards: an email match doesn't
prove who registered. The contract is in
[REGISTRATION_PROFILE_LINKING.md](./REGISTRATION_PROFILE_LINKING.md).

A get-tickets transaction gets its participant while it is created. A repeated
callback (`TransactionParticipantLink`) fills it only when the transaction is
marked `never_linked`, from the signups its metadata names and never from an
email match. Older transactions without a participant stay as they are
([why a link is empty](./BUSINESS_DATA_OWNERSHIP.md#removing-a-person-from-other-records)).

**Signups are many-per-participant-per-event, never one-to-one.** Because
recurring series save "all series" tickets on the master event date, one
participant can legitimately hold multiple signup rows for the same
`event_date_id` (a series pass bought twice, a companion ticket under the
same email, ...). No code may treat "a relationship row already exists" as
"duplicate signup" — always write a fresh `fair_events_signups` row and let
the companion plugin's own operational record (kept unique per
event-date/participant) union the labels instead. The same holds for a
deliberate repeat purchase: every checkout with a new idempotency key creates
its own signup, ticket units, activity selections, answers and — when paid —
transaction, each recorded in the participant's ledger; the relationship
stays one per event date and is never duplicated per ticket. For the same
reason `DELETE fair-audience/v1/event-signup`, which removes that
relationship, answers 409 `signup_has_tickets` while the participant holds
or bought a ticket there that still admits someone or awaits its payment
(`TicketActivities::backs_admission()`): it would invalidate every purchase
at once. It keeps working for an admission without tickets; one ticket is
cancelled through the per-ticket routes (#1699). `EventSignup::has_confirmed_signup()`
exists specifically to guard capacity-release cleanups (e.g. an expiry cron)
against dropping a still-valid relationship because of this multiplicity.

### Activities and attendance per ticket

Each individual ticket (`fair_events_tickets`) records its own check-in
(`attended_at`) and activities (`fair_events_ticket_activities`, one row per
ticket option with a name snapshot, a `confirmed`/`pending_payment` status
and an add-on hold expiry). fair-events owns the tables and models
(`EventTicket`, `EventTicketActivity`). They are written by:

-   **Purchase.** Activities chosen with a get-tickets purchase are confirmed
    on the ticket they were chosen for, in the same transaction that creates
    the tickets and checks capacity. The ticket's own status decides whether
    they count, so a failed or lapsed payment releases them with the ticket.
-   **Add-ons.** `POST fair-audience/v1/event-signup/add-activities` takes an
    optional `ticket_id`. With one confirmed ticket on the date it is used
    automatically; with several, the request must name one (400
    `ticket_required` otherwise). A paid add-on holds the activity on that
    ticket and carries `ticket_id` in the transaction metadata through
    retries and confirmation; the expiry cron releases lapsed holds.
    Participants without tickets (fair-audience's own signup routes) keep
    activities on their relationship, as before.
-   **Admin (#1709).** `GET fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}`
    (`manage_options`) returns what the shared ticket editor
    (`fair-events-shared`'s `TicketEditModal`, opened from both the List and
    Audience tabs) needs: the `ticket` (with `position` within its purchase,
    `participant_name` and `editable`), the `ticket_types` it can take — its
    current type first, then the other enabled types of the event or its
    series master with the same recurrence scope
    (`FairEvents\Services\TicketEditRules`) — each with places left and
    activity rules, and the event's `activities` with places left.
    `PUT` on the same route sets any of the ticket's `ticket_type_id`,
    `activity_ids` and `attended` together, returning 404 for a ticket on
    another event date and 409 `ticket_awaiting_payment` for a ticket that
    is not confirmed. The ticket's type and activity count must keep the
    type's rules (`ticket_type_activities_disabled` / `_exceeded` /
    `_missing`), checked only when the edit changes either. A new type needs
    one place of that type, and only activities the ticket does not already
    hold need a place; every limit the edit would go past is refused at once
    with 409 `capacity_exceeded` carrying `projection` and `projections`,
    unless `override_reason` is given — then the edit is saved, flagged
    (`over_capacity_activity_ids` on the ticket for an activity, the signup's
    `over_capacity`) and recorded in the override audit with the ticket's ID
    and action `change_type` or `activity`. The checks and all writes run in
    one transaction under `TicketCapacity`'s lock, so a refused or failed
    edit changes nothing. Kept activities keep their status (a pending add-on
    hold stays pending) and name; the purchase, its payment and sibling
    tickets are never touched.

    With `activity_ids`, the whole edit is decided and saved by fair-events'
    `TicketActivityChange` service (#2957). `activity_ids` is the complete
    selection: `[]` removes every activity, and leaving it out keeps them.
    `request_id` works as for a move, below: repeating a saved edit returns
    the ticket as it is now and writes nothing, and the same ID for another
    edit answers 409 `request_id_reused`. A ticket deleted since answers with
    only its `id`. Nothing is saved with 409 `session_refund_pending` (a
    removed activity is being refunded), `ticket_holder_not_listed` (the
    holder has no relationship on the date) or `change_conflict`, 500
    `change_failed` or `relationship_update_failed`, 503
    `fair_events_unavailable` or `atomic_save_unavailable`. 503
    `capacity_commit_uncertain` may have been saved: repeat it with the same
    ID. An edit without `activity_ids` ignores `request_id`; repeating it sets
    the same type and check-in again. Checking in again keeps the first time; `attended: false`
    clears it. From then on each ticket's own type is authoritative: the
    signup's `ticket_type_id` stays as purchase history, the List's
    `get-tickets` rows carry each ticket's own type in `tickets`, and the
    signup-wide type change refuses with 409 `ticket_types_individually_edited`
    once a ticket has its own type. The participants list returns each
    participant's `tickets`, and `participant_ticket_option_ids` /
    `attended_at` hold only what is not tied to a ticket.
-   **Assignment (#1535).** Every ticket payload (the single-ticket
    response and each participant's `tickets`) carries `purchaser` and
    `assignee`, each `{ participant_id, name, email }`. The purchaser is the
    ticket's `purchaser_participant_id`, else its signup's participant, else
    the name and email the signup was made with (`participant_id` null); the
    assignee is the holder, or the purchaser while nobody else holds it.
    `POST fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}/assign`
    (`manage_options`) takes either `participant_id` or
    `participant: { name, surname, email }` (400 `invalid_assignee` for
    neither or both) and a required `request_id`. It changes only the ticket's
    `holder_participant_id`: purchaser, signup, transaction, type, activities,
    answers and sibling tickets stay. It returns the ticket payload plus
    `assignment: { event_date_id, from_participant_id, to_participant_id,
    changed, assigned_at, replayed }` (UTC); only `id` and `assignment` when
    the ticket was deleted since. Confirmed tickets and tickets awaiting
    payment can be assigned; it refuses 409 `ticket_inactive` (failed,
    expired, cancelled, refunded), 409 `ticket_payment_expired` (hold lapsed)
    and 409 `ticket_checked_in` (clear the check-in first). The ticket payload
    carries that reason, or a missing or outdated Fair Events, in
    `assign_unavailable`. A new participant needs a name
    (400 `participant_name_required`) and a valid email
    (400 `participant_email_required`, `invalid_email`) nobody uses —
    409 `email_exists` carries the existing one in `data.participant` and
    creates nothing. It starts on the `minimal` email profile. An anonymized
    profile is refused with 409 `participant_anonymized`.

    Fair Events saves it (`TicketAssignment`, #2956) with the new participant
    and both holders' relationships in one transaction, or saves nothing:
    500 `assignment_failed` or `relationship_update_failed`,
    503 `fair_events_unavailable` or `atomic_save_unavailable`. After
    503 `capacity_commit_uncertain`, or no answer, repeat the request with the
    same `request_id`: a saved change is returned with `replayed: true` and
    not repeated. The ID refuses any other input with 409 `request_id_reused`.
    The contract is in
    [BUSINESS_DATA_OWNERSHIP.md § Giving a ticket to someone else](./BUSINESS_DATA_OWNERSHIP.md#giving-a-ticket-to-someone-else).

    **Admission follows the ticket held, not the relationship.** A holder
    without a relationship on the date gets one labelled `interested`; the
    purchaser getting a confirmed ticket back is signed up again. A former
    holder whose signed-up role came from a registration and whom no ticket or
    pass admits any more becomes `interested`, or gets back the independent
    role the registration had raised; other roles are never changed. The
    participants list then reports the label that applies: `signed_up` for an
    `interested` relationship holding a confirmed ticket someone else bought,
    and `interested` for a `signed_up` purchaser holding none of the active
    tickets they bought there (`assigned_away_ticket_count` says how many
    others hold).
    Whole-series passes surfaced on occurrences follow the same rule, and a
    signup moved to another date gives its assigned holders a relationship
    there. `count_admissions_without_signup()` skips a relationship whose
    participant holds an active ticket on the date, so a hand-added
    participant given a ticket takes one place. Label-based consumers outside
    the Audience tab (label counts, mailing audiences) still read the stored
    label.

    **An unfinished purchase is not a registration (#1754).** A paid
    get-tickets purchase sets the buyer's relationship to `pending_payment`
    until `fair_events_signup_confirmed` makes it `signed_up` — unless the
    buyer already has a role that stands without it: `signed_up`, a
    `collaborator`, or an `interested` holder of a confirmed ticket keeps
    that label, so a failed or abandoned payment cannot take it away. The
    participants list reports `signed_up` for a `pending_payment`
    relationship holding a confirmed ticket someone else bought, and adds
    `payment_in_progress`: true while the hold runs and the purchase behind
    it has not failed or expired (a purchase without tickets is judged by its
    hold alone). The Audience tab names the two cases "Payment in progress"
    and "Payment not completed", never a registered role, and its edit
    dialog sends `label` only when the administrator picks one. The expiry
    cleanup (`delete_expired_pending_payments()`) keeps a relationship whose
    participant has a confirmed signup, and turns one whose participant
    holds a confirmed ticket into `interested` instead of deleting it. The
    List tab shows confirmed tickets of confirmed signups only; the
    `get-tickets` admin list still returns every signup and ticket status.
-   **Sign a participant up (#2955).** `POST …/participants` and
    `POST …/participants/batch` with `label: signed_up`, and
    `PUT …/participants/{participant_id}` changing the label to it, create the
    ticket that admits them. Fair Events' `TicketCreation` service saves it
    together with the relationship and, for `PUT`, the request's other
    details, or saves nothing. Other labels, and edits of someone already
    signed up, need no ticket and work as before.

    -   `override_reason` and `request_id` work as for a move, below: 409
        `capacity_exceeded` with `projections`, 400
        `override_reason_required`, and 409 `request_id_reused` for the same
        ID with another organizer, date, participant, reason or details. The
        override audit's action is `add`.
    -   The response has its usual fields plus `admission` (`signup_id`,
        `ticket_id`, `replayed`). Both IDs are 0 when another purchase or
        ticket already admits the participant.
    -   A batch saves each participant on their own and answers 200 with
        `added`, `skipped`, `failed` and `errors`, plus `failures`
        (`participant_id`, `code`, `message`, `projections`). Repeating it
        with the same `request_id` counts those already saved as `added`.
    -   Nothing is saved with 400 `invalid_ticket_type` or
        `invalid_ticket_option`, 500 `relationship_update_failed` or
        `ticket_creation_failed`, 409 `creation_conflict`, 503
        `fair_events_unavailable` or `atomic_save_unavailable`. 503
        `capacity_commit_uncertain` may have been saved: repeat it with the
        same ID.
-   **Move, cancel, delete (#1699).** Three `manage_options` routes act on
    one ticket and nothing else: its signup, purchaser, transaction and
    amounts, and the purchase's other tickets, are never written, and none of
    them refunds anything or removes a participant. All return 404
    `ticket_not_found` for a ticket on another event date, and moving or
    cancelling does for a deleted one.
    Each runs in one transaction with the ticket row locked, so a refused or
    failed operation changes nothing. A move is decided and saved by
    fair-events' `TicketMove` service (#2952), a cancellation by its
    `TicketRevocation` (#2953), and a deletion by its `TicketDeletion`
    (#2954). fair-audience's `TicketOperations` adds the relationships.

    -   `POST …/tickets/{ticket_id}/move` takes `target_event_date_id`: another
        active date of the same recurring event (400 `invalid_target`
        otherwise). Confirmed tickets move, checked in or not, and so do
        tickets awaiting payment while their hold runs (409
        `ticket_payment_expired` after it); a ticket that no longer admits
        anyone is refused with 409 `ticket_inactive`, a whole-series pass
        with 400 `ticket_not_movable`. Only the ticket's `event_date_id`
        changes: type, activities, answers, check-in, purchaser and holder
        stay. The target date needs one place and each activity the ticket
        holds one place there, checked under `TicketCapacity`'s lock; going
        past a limit returns 409 `capacity_exceeded` with `projection` /
        `projections` unless `override_reason` is given, which saves the
        move, flags it and records it in the override audit (action `move`,
        with the ticket's ID).
        A move that can't be saved with its relationships is undone and
        answers 500 `relationship_update_failed` or `move_failed`; 409
        `move_conflict` means the ticket changed meanwhile. All three can be
        retried, and so can 503 `capacity_lock_failed` and 503
        `capacity_commit_uncertain`, where the move may have been saved.
        `request_id` (optional, 16–128 letters, digits, `-` or `_`) makes
        that safe: repeating a saved move with the same ID, organizer, dates
        and reason returns it again without writing, even after the ticket
        moved on. The same ID for anything else is refused with 409
        `request_id_reused`. Without an ID, a repeated request is a new one:
        once the ticket has left the date it answers 404.
        The response is the ticket as it is now, plus `move`
        (`from_event_date_id`, `to_event_date_id`, `moved_at` in UTC,
        `replayed`); for a ticket deleted since, only `id` and `move`.
        503 `fair_events_unavailable` (Fair Events is missing or too old)
        and 503 `atomic_save_unavailable` (a table without rollback) save
        nothing. Ticket payloads carry the former's message as
        `move_unavailable`, else null.
    -   `POST …/tickets/{ticket_id}/cancel` sets a confirmed ticket to
        `cancelled` and returns it. Repeating it for a cancelled ticket
        answers 200 and changes nothing. Any other status, including awaiting
        payment, is refused with 409 `ticket_inactive`, and a refund in
        progress with 409 `ticket_refund_pending`. It releases the ticket's
        places and activities at once, together with the relationships; 500
        `relationship_update_failed` or `revocation_failed` and 503
        `capacity_lock_failed` or `capacity_commit_uncertain` can be retried.
        503 `fair_events_unavailable` and 503 `atomic_save_unavailable` save
        nothing. The contract is in
        [TICKET_PAYMENT_LIFECYCLE.md](./TICKET_PAYMENT_LIFECYCLE.md#from-the-audience-tab).
        The status is final: signup
        transitions, including a payment completed later, never revive it.
    -   `DELETE …/tickets/{ticket_id}` needs a cancelled ticket (409
        `ticket_not_cancelled`) and sets its `deleted_at`. The row stays with
        its position, purchaser and signup, so `reconcile_signup()` never
        fills the position again and the capacity fallback for signups
        without units never counts the signup's quantity. Deleted tickets are
        left out of every admin ticket response. Its activity reservations
        become `cancelled`. Deleting it again answers the same
        `{ deleted: true, id }` without writing. 500 `delete_failed` and
        `relationship_update_failed`, and 503 `capacity_lock_failed`, changed
        nothing and can be retried; so can 503 `capacity_commit_uncertain`,
        where the deletion may have been saved. 503
        `fair_events_unavailable` and `atomic_save_unavailable` change
        nothing.

    **A ticket's date is its own.** It starts on its signup's date and
    follows the signup when that is moved, until it is moved individually:
    from then on a signup move takes along only the tickets still on the
    signup's date. Capacity already counts each ticket on its own date;
    `TicketCapacity::demands_for_signup()` describes a signup's tickets per
    date and type for late confirmations and retries, leaving out tickets
    cancelled on their own.

    **Relationships follow the tickets.** The holder of a moved ticket gets a
    relationship on the target date (`ensure_ticket_admission()`): `signed_up`
    for a purchaser holding their own confirmed ticket — an `interested` one
    is raised to it — and the assigned-ticket rule otherwise. A purchaser left
    with no active ticket they hold or bought on a date goes from `signed_up`
    or `pending_payment` to `interested` (`reconcile_ticket_admission()`), so
    they stay listed with their identity, consent, comment and history but
    are no longer admitted; a collaborator keeps that role. The same two
    steps run after a late payment confirmation
    (`TicketOperations::follow_signup_confirmation()`), for tickets moved or
    cancelled while the purchase was awaiting payment.

    The participants list returns the cancelled, not deleted tickets each
    participant holds as `cancelled_tickets`, apart from `tickets`, which
    stay the tickets that admit them. Every ticket payload carries its
    `event_date_id` and `whole_series`.
-   **History.** Participant-level activities and check-ins recorded before
    this change are copied onto a ticket by `TicketHistoryBackfill` only when
    the participant held exactly one ticket on that date; the originals are
    kept and marked (`ticket_id` on the option row, `attended_ticket_id` on
    the relationship). Anything else stays at participant scope.
-   **Capacity (#1697).** `TicketCapacity::count_ticket_option( $option_id, $event_date_id )`
    counts one place per active ticket selecting the activity on that
    occurrence — sibling tickets of one purchase take one each — plus
    unresolved participant-level selections (see
    `fair_events_capacity_legacy_activity_selections`). A selection is active
    while its ticket holds its places and the selection is confirmed or an
    unexpired add-on hold. An activity's limit, configured on the series
    master, applies to each occurrence separately; a whole-series ticket's
    selection takes a place on every occurrence it covers.
    `count_signups_for_ticket_option( $option_id, $event_date_id )` delegates
    to it. Purchases, add-ons (free and paid, including retries), admin
    ticket edits, admin moves and late confirmations all check activity
    places under `TicketCapacity`'s lock, which takes event-date, ticket-type
    and activity rows in that order. A move to a date where an activity is
    full returns 409 `capacity_exceeded` with the activity's projection and
    accepts `override_reason`; a ticket-type change is refused (409
    `ticket_type_activities_disabled` / `_exceeded` / `_missing`) when a
    ticket's activities break the new type's rules. A late paid purchase or
    add-on is honored and flagged over capacity when its places were taken.
    A failed add-on payment releases that ticket's hold at once.

### Fair Form answers per ticket

A Fair Form submission collected during a get-tickets signup records the
ticket it belongs to (`ticket_id` and `ticket_link` on
`fair_audience_questionnaire_submissions`, #1609). fair-form owns the columns
and `FairForm\Services\TicketAnswers` (the read side); fair-events and
fair-audience call it behind `class_exists()` guards.

-   **Write.** A signup still collects one answer set. `CheckoutCompletion`
    passes the purchase's first ticket (lowest `unit_position`, looked up from
    the signup it just saved — never from the request) to
    `QuestionnaireService::save_answers()`, which reuses a submission by
    ticket, so a later purchase by the same participant never replaces an
    earlier one's answers. `ticket_link` is `direct`. Submissions with no
    ticket (standalone Fair Form blocks, fair-audience's own signup routes)
    keep `ticket_id` and `ticket_link` NULL.
-   **Read.** The admin `get-tickets` list with `include_answers` puts
    `answers` on each ticket and repeats the first ticket's on the signup
    (`answers_ticket_id`, `answers_need_review`). fair-audience's participant
    list and ticket endpoint return each ticket's `answers`; the participant's
    `questionnaire_answers` hold only answers not attached to a ticket.
    `fair-form/v1/questionnaire-responses` returns `ticket_id`, `ticket_link`
    and `needs_review`.
-   **Legacy.** `SubmissionTicketBackfill` attaches submissions that predate
    the link, once fair-events' ticket units are complete: the earliest
    signup of the same participant on the same event date, its first ticket,
    marked `inferred`. With no match — or when that ticket already has a
    submission — it is marked `unresolved` and stays at participant scope.
    Standalone submissions (a `form_id`, or titled "Fair Form" / "Audience
    Signup") are left alone.
-   **Removal.** When a linked ticket is deleted (`fair_events_tickets_deleting`),
    the submission keeps its answers, loses its `ticket_id` and is marked
    `ticket_removed`; it is never moved to another ticket.

`inferred`, `unresolved` and `ticket_removed` links are flagged for review in
the admin views.

### Event timing — optional start and end times (#1819)

An event date's timing is site-local dates with independently optional
times, held by `FairEvents\Helpers\EventTiming` and stored in the
`start_date`, `end_date`, `start_time` and `end_time` columns of
`fair_event_dates` (DB 3.45.0). No timezone conversion applies anywhere.
This replaced the `start_datetime` / `end_datetime` contract, which is
retired (DB 3.47.0).

-   **Fields.** `start_date` / `end_date` are `Y-m-d`; a dated event always
    has both, the same date for a single day. `start_time` / `end_time` are
    `H:i:s` (requests may send `H:i`), each `null` when not specified.
    `00:00:00` is genuine midnight, never "unknown". `all_day` is explicit:
    an all-day event has no times, and a missing time does not make an event
    all-day. Undated rows have all four `null`.
-   **Responses.** `event-dates` single, list, search, `batch`, `all`
    (summaries and their `children`), `generated_occurrences`, `master` and
    `siblings` carry the canonical fields and `all_day`, never
    `start_datetime` / `end_datetime`. `all` sorts by `orderby=start_date`
    (the default; start time breaks ties); `orderby=start_datetime` is 400.
    Companion responses built from an event date use the same fields:
    fair-audience's event header and participant detail, the payment
    event summary (`fair_payment_prepare_event`) and the tickets
    configuration (`end_date`).
-   **Requests.** `POST` / `PUT …/event-dates` take the canonical fields.
    On `PUT`, an omitted field is unchanged and `null` clears a time. A
    create without `end_date` gets the start date. Sending a time with
    `all_day: true` is 400; `all_day: true` alone drops the times, and
    `all_day: false` never invents any. Invalid dates or times, an end date
    before the start date, and an end time before the start time on the
    same day are 400 `rest_invalid_event_timing` with `data.reason`
    (`invalid_date`, `invalid_time`, `start_date_required`,
    `all_day_times`, `end_date_before_start`, `end_time_before_start`). A
    missing time never takes part in the ordering check. Only `all_day`
    values the client sent count; a route default never changes timing.
-   **Retired fields.** A request sending `start_datetime` or
    `end_datetime` — even `null`, even with canonical fields — is 400
    `rest_retired_timing_fields` with `data.fields`, and changes nothing.
-   **Migration.** 3.45.0 filled the canonical columns from the datetimes;
    3.47.0 reruns that backfill for any row it missed and, once every row is
    converted, drops `start_datetime`, `end_datetime` and the
    `timing_migrated` marker. Until then the columns stay and the next
    upgrade retries. Code from 3.47.0 on writes only the canonical columns;
    the backfill marks a row that already has a start date without
    converting it, so a date written during the upgrade is never overwritten
    from its stale datetimes. PHP callers may still pass naive datetimes to
    `EventDates::save()`, `save_or_update_master()` and `save_occurrence()`;
    they are converted with `EventTiming::from_datetimes()`.

Creating a weekly evening class whose end time is not known yet:

```text
POST /wp-json/fair-events/v1/event-dates
{ "title": "Salsa class", "start_date": "2026-11-04", "start_time": "19:30",
  "rrule": "FREQ=WEEKLY;COUNT=8" }
```

```json
{ "id": 812, "title": "Salsa class", "start_date": "2026-11-04",
  "end_date": "2026-11-04", "start_time": "19:30:00", "end_time": null,
  "all_day": false, "calendar_export_eligible": false,
  "occurrence_type": "master", "timing_overrides": null, "…": "…" }
```

Setting the end time later, and clearing one date's start time on its own:

```text
PUT /wp-json/fair-events/v1/event-dates/812   { "end_time": "21:00" }
PUT /wp-json/fair-events/v1/event-dates/815   { "start_time": null }
```

The second request sets `timing_overrides.times` on that date, so later
series edits leave its times alone until
`PUT …/event-dates/815 { "inherit_timing": ["times"] }` gives them back.
-   **Series.** Rules and hand-picked dates generate calendar dates: every
    occurrence keeps the series' calendar-day span, its times (each still
    optional) and its all-day flag. No duration is derived from times, so a
    missing time stays missing on every date. An `UNTIL` with a time is
    compared with each date's start time, or the start of that day when
    there is none. Copying shifts dates by whole days and keeps missing
    times missing; ticket deadlines move by the change of start time only
    when both the source and the copy have one.

-   **Calendar export.** An event date is exportable to calendars only when
    it is explicitly all-day or has both a start and an end time
    (`EventTiming::is_calendar_exportable()`). Nothing substitutes midnight,
    a guessed duration or an all-day entry for a missing time. Responses
    that carry the canonical fields (`event-dates` single, list, `all`,
    `generated_occurrences`, `master`) and the public `GET /events` feed
    report it as `calendar_export_eligible`; the public feed also carries
    the canonical `start_date`, `end_date`, `start_time` and `end_time`.
    Its `start` / `end` are ISO 8601 timestamps with the site offset only
    for a supplied time, or the day boundary of an all-day date, and `null`
    otherwise: a missing time is never sent as midnight. Fair Events sites
    importing such a feed read the dates and times; an event without
    `start` is imported when it has a `start_date`. The JSON feeds keep
    events that are not exportable. `calendar.ics` leaves them out, deciding per occurrence
    after overrides, and exports every date of a series as its own event
    with a stable `UID`, never with a recurrence rule.
-   **Calendar buttons.** The Fair Events calendar button exports a
    series with its `RRULE` only when every active date of the series is
    exportable. A series that mixes both exports the next exportable date
    that has not ended, on its own and linked to that date with
    `?event_date=`. A selected date exports only itself. When nothing is
    exportable the link gets `data-calendar-available="false"` and
    `aria-disabled="true"`, no event data, and clicking it does nothing.
    Fair Calendar Button applies the same rule to its own attributes.

#### Occurrence timing overrides (DB 3.46.0)

A generated occurrence owns its timing in two groups, each with a marker
column on `fair_event_dates`: `dates_override` (`start_date`, `end_date`)
and `times_override` (`start_time`, `end_time` and `all_day` together, so
an occurrence never mixes its own time with an inherited one).

-   **Setting.** `PUT …/event-dates/{id}` on a date of a series sets the
    marker of each group whose values it changes. Clearing a time with
    `null` counts: the time stays cleared and is not inherited. Sending
    unchanged values sets nothing.
-   **Series edits** (series timing, rule, excluded dates, hand-picked
    dates) rewrite only the groups without a marker. `recurrence_impact`
    reports a date whose own timing survives as `unchanged`, and its
    entries carry `start_date` / `start_time` (and `new_start_date` /
    `new_start_time`). A shifted or removed date is `is_past` once it is
    no longer upcoming (`SessionStatus::is_upcoming()`).
-   **Reset.** `inherit_timing: ["dates"]`, `["times"]` or both drops the
    marker and copies the series values for the occurrence's anchor date.
    Sending a field of a group in the same request is 400
    `rest_inherit_timing_conflict`; on a row that is not a date of a series
    it is 400 `rest_inherit_timing_not_supported`.
-   **Conflicts.** A series change that an overridden date cannot follow —
    e.g. overnight times (22:00 to 02:00) on a date moved to a single day —
    is 409 `rest_occurrence_override_conflict` with `data.conflicts`
    (`id`, `start_date`, `reason`) and writes nothing.
-   **Responses.** `timing_overrides: { dates, times }` on a date of a
    series (`null` otherwise) and on each `generated_occurrences` entry,
    with its `recurrence_anchor`. Cancel/restore and hand-picked dates
    address the anchor, which stays put when an occurrence's dates move.
-   **Migration.** 3.46.0 compares every existing occurrence with what its
    series generates for its anchor and sets the marker of each group that
    differs. A past edit that left a value equal to the series value cannot
    be detected and stays inherited.

### Event schedule and booking status

`GET` / `PUT fair-events/v1/event-dates/{id}/schedule` (`edit_posts`) read and
replace the program of an event (#1767). fair-events owns the table
(`fair_events_schedule_items`), the model (`ScheduleItem`) and the service
(`FairEvents\Services\EventSchedule`); the organizer's editor is the Schedule
tab fair-events-experimental registers on Manage Event.

-   **Entries.** Every entry has its own `title`, start and end; the ticket
    option is an optional association (#2700). An entry with a
    `ticket_option_id` is a workshop; one option has at most one entry. An
    older workshop row has no stored title and shows the option's name
    (`EventSchedule::effective_title()`); a submitted title equal to the
    option's name, or empty, is stored empty and keeps following Prices,
    anything else is stored and leaves the Prices name alone. An entry
    without an option is a schedule item of its own (a break); it is never
    bookable. `start_datetime` / `end_datetime` are naive
    site-local strings; the end must be after the start and may be on a later
    day. Overlapping entries are accepted, also in the same room.
-   **Enablement.** `schedule_enabled` is an `EventDateSetting` owned by the
    Schedule tab: `PUT` takes `schedule_enabled` (boolean) and/or `items`.
    `false` changes only the switch and ignores `items`; `true` with `items`
    saves both. `items` alone answers 409 `schedule_disabled` while it is
    off. The Prices tab no longer sends the setting, but the tickets
    endpoints still accept it; `GET` still returns what is stored. `GET …/event-dates/{id}`
    carries `schedule_enabled` (the list routes do not).
-   **Save.** `PUT` takes `items`, the whole schedule in display order (up to
    `EventSchedule::MAX_ITEMS`); entries left out are removed. `bookable`,
    `location` and `description` may be omitted: a stored entry keeps its
    values, a new workshop is bookable, a new item is not and has none. Everything is
    validated before anything is written, in one transaction: 400
    `schedule_invalid` or 409 `schedule_booking_locked`, with
    `data.errors` — one `{ index, key, id, field, code, message }` per
    problem, `key` being the client's own key for the entry.
-   **Event window.** Every entry must fit the event's window
    (`EventSchedule::event_window()`, naive site-local times): the opening
    time limits the first day and the closing time the last day; a side
    without a time, or an all-day event, allows its whole day (up to
    23:59:59 on the last). An undated event has no window. A save with an
    entry that starts or ends outside it, or ends at or before its start,
    is rejected with `schedule_invalid` and per-field errors
    (`start_before_event`, `start_after_event`, `end_before_event`,
    `end_after_event`, `end_before_start`), naming the boundary to respect.
    Entries already stored outside a window that later narrowed stay in
    `GET`, with an entry in `warnings` (`{ id, message }`) built from the
    same check, so the organizer can correct them; the next save must fit.
    For a generated occurrence the shifted schedule is checked against the
    occurrence's own window.
-   **Booking status.** A workshop's `bookable` flag is the booking status of
    its ticket option. `ActivitySelection::offered_options()` leaves a
    not-bookable option out of the signup form, `ActivitySelection::validate()`
    refuses it with 409 `ticket_option_not_bookable`, and
    `TicketCapacity::find_shortages()` reports it as a shortage under the
    capacity lock, so every path through `TicketCapacity::reserve()`
    (purchases, payment retries, fair-audience add-ons) refuses it too. The
    status applies while the schedule is disabled and while the experimental
    plugin is inactive. Removing a workshop's entry removes the restriction.
-   **Marking a workshop not bookable** is refused (`booking_has_dependents`)
    while a confirmed ticket or an unexpired hold includes the option on any
    date of the event or series. The save locks the event's ticket option
    rows first — the rows `TicketCapacity::with_capacity_lock()` takes — so
    the check and a concurrent purchase run one after the other. No purchase,
    payment or reservation record is changed.
-   **Ticket configuration.** `PUT …/tickets` and `POST …/tickets/import`
    (which replaces every option) no longer refuse to delete an option the
    schedule links to. `EventSchedule::detach_removed_options()` first
    clears the entry's `ticket_option_id` and stores its effective title, in
    one transaction; the entry keeps its ID, times and description links,
    and is no longer a workshop. Removing an entry leaves its option and
    bookings alone.
-   **Series.** A series keeps one schedule on its master. `GET` for a
    generated occurrence returns it with every date shifted to the
    occurrence on the wall clock, `read_only: true`; `PUT` there answers 409
    `schedule_managed_on_series`.
-   **Lifecycle.** Entries are deleted with their event date, and copied by
    `EventTicketConfigurationCopier` with shifted dates and remapped options.
    An entry removed by a save fires `fair_events_schedule_item_deleted`
    (`$schedule_item_id, $config_event_date_id`) inside the save's
    transaction; fair-events-experimental's marketing assets clear their
    link to it.
    `EventSchedule::copy()` returns the old-to-new item ID map, which the
    copy passes to companions as the fourth argument of
    `fair_events_event_copy_extensions`. A save that removes an entry runs
    the `fair_events_schedule_item_removed` filter (`true`, item ID, event
    date ID) inside its transaction; anything but `true` fails the save.
    Fair Events Experimental keeps programme contributors per item this way
    (#2422).

### Campaign facts

The integrator-facing contract of the three campaign-facts routes is
[`fair-events/docs/campaign-facts/openapi.v1.json`](./fair-events/docs/campaign-facts/openapi.v1.json),
with a [quickstart](./fair-events/docs/campaign-facts/quickstart.md) (#2760).
Change it together with the serializers below: CI lints it
(`npm run lint:openapi`), `scripts/__tests__/campaign-facts-contract.test.mjs`
checks its examples, and the `CampaignFacts` and `CampaignFactsComplete` API
specs validate every response they read against it
(`e2e/support/campaign-facts-contract.js`). Bump `info.version` for a
contract change integrators must notice.

`GET fair-events/v1/event-dates/{id}/campaign-facts` (`edit_posts`; 401
anonymous, 403 without the capability) returns the occurrence and venue
facts of an Event Content Studio campaign-facts v1 snapshot (#2420). The
reader is `FairEvents\Services\CampaignFacts::read()`, reused by the
complete read below. Field names and meanings follow the
[v1 mapping](https://github.com/marcin-wosinek/event-content-studio/blob/main/docs/campaign-facts.md):

```json
{
	"eventDateId": 140,
	"event": {
		"title": "Rock & Roll",
		"contentLanguage": null,
		"status": "active",
		"publicationStatus": "publish",
		"attendanceMode": "in_person",
		"timing": {
			"timezone": "Europe/Madrid",
			"allDay": false,
			"startDate": "2026-12-20",
			"endDate": "2026-12-20",
			"startTime": "14:30:00",
			"endTime": null
		},
		"venueId": "venue:7",
		"urls": {
			"event": "https://example.org/minifesti/?event_date=2026-12-20",
			"booking": null
		}
	},
	"venues": [
		{
			"id": "venue:7",
			"sourceId": 7,
			"name": "Example venue",
			"address": null,
			"coordinates": { "latitude": 39.4699, "longitude": -0.3763 },
			"websiteUrl": null,
			"instagramHandle": "example.venue",
			"facebookPageUrl": null
		}
	],
	"linkedSections": []
}
```

-   **Sources.** The selected occurrence's status and timing; title, venue,
    attendance mode and publication status resolved through the series
    master. The title is `get_display_title()` decoded to plain text. A
    stored null attendance mode reads as `in_person`. `timezone` is
    `wp_timezone_string()` (an IANA name or a `±HH:MM` offset).
    `urls.event` is `get_event_page_url()`: the linked page, with
    `?event_date=` for a generated occurrence, or null without one.
-   **Always null for now.** `contentLanguage` and `urls.booking` have no
    authoritative source and are never inferred.
-   **Never exported.** The joining link, the external display URL and the
    occurrence's free-text address.
-   **Venues.** Zero or one entry, the one `venueId` references. Blank
    optional fields are null, a leading `@` is removed from the Instagram
    handle, and `coordinates` is null unless both stored values are numbers
    in range (zero is valid).
-   **Linked sections** (#2552). `linkedSections` lists the Groups of the
    event's articles that editors linked to a schedule item or team member
    (Fair Events Experimental's Group event link, #2507), `[]` when none
    qualify. See [Linked article sections](#linked-article-sections) below.
-   **Errors, never unknown values.** 404 `rest_event_date_not_found` for a
    missing occurrence; 500 `fair_events_source_unavailable` for a failed
    query, `fair_events_series_master_missing`, `fair_events_venue_missing`
    or `fair_events_linked_page_missing` for a broken reference; 422 for a
    required fact held in an unusable form (an empty title or venue name, an
    unknown status or attendance mode, inconsistent timing, or a missing or
    unresolvable timezone). The `*_checked` reads on `EventDates` and
    `Venue` tell a missing row apart from a failed query.

**Public facts.** `GET fair-events/v1/event-dates/{id}/public-campaign-facts`
(public) is `CampaignFacts::read_public()`: the public subset of a
**published** occurrence, with a field list that doesn't depend on the
caller.

```json
{
	"eventDateId": 140,
	"event": {
		"title": "Rock & Roll",
		"status": "cancelled",
		"attendanceMode": "in_person",
		"timing": {
			"timezone": "Europe/Madrid",
			"allDay": false,
			"startDate": "2026-12-20",
			"endDate": "2026-12-20",
			"startTime": "14:30:00",
			"endTime": null
		},
		"urls": {
			"event": "https://example.org/minifesti/?event_date=2026-12-20"
		}
	},
	"venue": {
		"name": "Example venue",
		"address": null,
		"coordinates": { "latitude": 39.4699, "longitude": -0.3763 }
	},
	"linkedSections": []
}
```

-   **Published only.** The resolved publication status (inherited from the
    series master) must be `publish`. A draft answers exactly like a missing
    ID (404 `rest_event_date_not_found`) and is rejected before its page or
    venue is read. Published cancellations are answered, with
    `status: "cancelled"`.
-   **Fields.** Title, status, attendance mode and timing as above.
    `urls.event` is the linked page only when it is publicly viewable and
    has no password, else null. `venue` is the venue's name, address and
    coordinates, or null without one. Publication status, content language,
    booking URL, venue IDs, website and socials are left out, as are the
    fields neither route exports.
-   **Linked sections.** `linkedSections` holds only the publicly
    readable sections described below, `[]` when none qualify.
-   **Errors** for broken references and unusable required facts are the
    same as on the authenticated route.

#### Linked article sections

`FairEvents\Services\CampaignLinkedSections` reads `linkedSections` for all
three routes (#2552). Each entry names its source article and its typed
target, which together identify the section; two articles linking the same
target give two entries, and `schedule-item:5` and `team-member:5` stay
distinct:

```json
"linkedSections": [
	{ "sourcePostId": 31, "targetId": "schedule-item:5", "text": "Acro & balance\n\nBring water." },
	{ "sourcePostId": 31, "targetId": "team-member:5", "text": "Ana teaches the morning class." },
	{ "sourcePostId": 44, "targetId": "schedule-item:5", "text": "A second article's copy." }
]
```

-   **Articles.** The series' primary post (`event_id`), then the posts
    linked in `fair_event_date_posts`, by ID, each once
    (`EventDates::get_article_ids_checked()`); a generated occurrence reads
    its series' articles. A post also linked to another event is never read.
-   **Groups.** Saved `core/group` blocks, nested ones included, in document
    order, whose `fairEventsExperimentalEventLink` names the series
    (`eventId`), `type` `schedule` or `team`, and a positive `id`. Malformed
    and cross-event links are ignored. Per article, the first eligible Group
    linking a target is its section.
-   **Text.** Plain text from the saved HTML of paragraphs, headings, list
    items, quotes, pull quotes, preformatted and verse blocks, read through
    groups, columns, lists and quotes. Other blocks contribute nothing,
    including what they contain: nothing is rendered, and no block,
    shortcode or synced pattern runs. Tags are removed, entities decoded and
    spaces collapsed; blocks are separated by a blank line and list items by
    a line break. A section without text is left out.
-   **Freshness.** Content is parsed on every read, so edits, relinks,
    cleared links, removed schedule entries and team changes show on the
    next read.
-   **Targets.** A schedule item must be saved on the series' schedule; the
    public route also needs the schedule enabled. A team member must be
    assigned to the event while Team Members is on, through the optional
    `fair_events_campaign_linked_section_team_members` provider (null,
    `$owner_id`) → member IDs, null when unavailable (no team sections), or
    a `WP_Error`. Fair Events Experimental supplies it.
-   **Access.** The route permissions are unchanged, and each article is
    checked on its own. Authenticated routes read published, publicly
    viewable articles without a password, plus drafts, scheduled, private
    and password-protected articles the caller can `edit_post`. The public
    route reads only published, publicly viewable articles without a
    password, whoever asks, and names a team member only when the Group
    carries `"publicAssociation": true`, set from the Group's **Show this
    link in public campaign facts** toggle.
-   **Errors.** A failed article, schedule or team query is a 500
    `fair_events_source_unavailable`.

### Complete campaign facts

`GET fair-events/v1/event-dates/{id}/campaign-facts/complete` (#2424) returns
every source fact of an Event Content Studio campaign-facts v1 snapshot in one
coherent read. The importer adds only the metadata it owns. The reader is
`FairEvents\Services\CompleteCampaignFacts::read()`; contributors, profiles and
media come from Fair Events Experimental.

**Access.** Logged in (401 otherwise), `edit_posts` and, for a linked event,
`edit_post` on the linked page, which for a generated occurrence is the series'
page (403 `rest_forbidden` otherwise; the same model as the event-images read).
A missing occurrence is 404 `rest_event_date_not_found`. Responses carry
`Cache-Control: no-store`; WordPress adds its own no-cache headers for
authenticated requests.

```json
{
	"eventDateId": 815,
	"scheduleEventDateId": 812,
	"event": {
		"title": "Rock & Roll",
		"contentLanguage": null,
		"status": "active",
		"publicationStatus": "publish",
		"attendanceMode": "in_person",
		"timing": { "timezone": "Europe/Madrid", "allDay": false, "startDate": "2037-03-11", "endDate": "2037-03-11", "startTime": "18:00:00", "endTime": "22:00:00" },
		"venueId": null,
		"urls": { "event": "https://example.org/rock/?event_date=2037-03-11", "booking": null },
		"mediaIds": ["media:60", "media:52"],
		"focalRegions": { "media:52": { "centerX": 0.3, "centerY": 0.3, "radius": 0.2 } },
		"imageBrief": "Every poster says “Solsticio de Invierno”.\nNo photos of children."
	},
	"venues": [],
	"schedule": {
		"enabled": true,
		"items": [
			{
				"id": "schedule-item:41",
				"sourceId": 41,
				"ticketOptionId": 7,
				"title": "Acro workshop",
				"description": null,
				"startsAtLocal": "2037-03-11T18:00:00",
				"endsAtLocal": "2037-03-11T19:30:00",
				"location": null,
				"languages": null,
				"bookable": true,
				"contributors": [{ "memberId": "team-member:9", "role": "teacher" }],
				"mediaIds": ["media:52"],
				"focalRegions": { "media:52": { "centerX": 0.6, "centerY": 0.6, "radius": 0.3 } }
			}
		]
	},
	"team": {
		"members": [
			{ "id": "team-member:9", "sourceId": 9, "displayName": "Ana Ruiz", "instagramHandle": "ana.dances", "websiteUrl": null, "bio": null, "portraitMediaId": "media:52" }
		],
		"eventContributors": [{ "memberId": "team-member:9", "role": "organizer" }]
	},
	"media": [
		{ "id": "media:52", "sourceId": 52, "sourceUrl": "https://example.org/wp-content/uploads/ana.jpg", "altText": null, "credit": null, "width": 1200, "height": 1200 },
		{ "id": "media:60", "sourceId": 60, "sourceUrl": "https://example.org/wp-content/uploads/poster.jpg", "altText": "Dancers on stage", "credit": null, "width": 2400, "height": 1600 }
	]
}
```

-   **Mapping to v1.** `event`, `venues`, `team` and `media` are the v1 fields.
    `eventDateId` and `scheduleEventDateId` are `source.eventDateId` and
    `source.scheduleEventDateId`. `schedule.items[]` are the v1 items, except
    that `startsAtLocal` and `endsAtLocal` replace `startsAt` and `endsAt`.
    The importer owns `schemaVersion`, `source.provider`, `source.siteUrl` and
    `source.importedAt`, and no transport metadata goes into `facts.json`.
-   **Event and venue facts** are `CampaignFacts::read()`'s (see Campaign facts
    above), with `event.mediaIds`, `event.focalRegions` and `event.imageBrief`
    added.
-   **Linked sections.** `linkedSections`, as on the authenticated route
    ([Linked article sections](#linked-article-sections)), read in the same
    snapshot against the programme already read, so a disabled schedule's
    items still qualify. It is resolved after the feature checks, so an
    unavailable feature is still a 409.
-   **Image brief** (#2524). `event.imageBrief` is the selected date's own
    private instructions for its campaign images, entered on the Marketing tab
    of Manage Event: a string, line breaks kept, or `null` when the date has
    none (never set, or cleared). A generated occurrence has its own brief and
    never inherits the series'. It is stored on the event-date row
    (`EventDates::get_image_brief_checked()`, kept out of hydration), read in
    the same snapshot, and returned whenever complete facts are available,
    even while the `marketing-assets` bundle that edits it is off. Base and
    public campaign facts and public marketing assets never include it.
-   **Programme.** The owner's schedule (`EventSchedule::config_event_date_id()`),
    resolved for the selected occurrence as `EventSchedule::get_payload()`
    does. Items come in programme order: start time, then sort order, then
    ID. `title` is the item's own title (trimmed, and required); only a
    workshop without one takes its ticket option's current name. The
    program-first upgrade (#2703) stored each workshop's effective title on
    its item, so renaming a ticket option no longer renames migrated
    workshops. `bookable` is the organizer's setting for a workshop,
    independent of remaining places, and always `false` for a standalone item
    (`ticketOptionId: null`). `description` and `location` were retired with
    #2703 and are always `null`. `schedule.enabled` is the owner's
    configuration value; a disabled schedule still lists its items.
-   **Times.** `startsAtLocal` and `endsAtLocal` are naive site-local times
    (`YYYY-MM-DDTHH:MM:SS`), shifted from the series master to a generated
    occurrence. The importer resolves them in `event.timing.timezone` into
    the offset-bearing `startsAt` and `endsAt`. A local time that is
    ambiguous or doesn't exist because of a daylight-saving change has no
    single instant, so the importer must fail rather than pick an offset.
-   **Teaching languages.** Programme teaching-language entry was dropped
    with #2423. `languages` is always `null`, and a read without
    authoritative teaching-language data is a complete v1 read.
-   **Contributors, profiles and media** follow the provider contracts in
    `CompleteCampaignFacts` and the Fair Events Experimental docs
    (`team-members.md`, `event-images.md`). Contributor lists keep assignment
    order and inherit the series' assignments. The #2703 upgrade removed the
    programme-item assignments that existed before it, so migrated items read
    `contributors: []` until new ones are added. `mediaIds` keep attachment
    order, and each association has its own `focalRegions`. `team.members`
    and `media` hold each referenced entry once, sorted by `sourceId`.
-   **Booking** (#2593). `booking` is the configured ticket catalogue that
    applies to the selected occurrence, read by `CampaignBookingFacts` in the
    same snapshot. It is configuration, not a checkout quote. There is no
    live availability (remaining places, whether a period is on sale now),
    no participant or group discount, and no sales data.

    ```json
    "booking": {
    	"configEventDateId": 812,
    	"currency": "EUR",
    	"salesTimezone": "Europe/Madrid",
    	"salePeriods": [
    		{ "id": 3, "name": "Early", "startsAtLocal": "2036-11-02T00:00:00", "endsAtLocal": "2037-01-01T00:00:00", "startInferred": true, "endInferred": false },
    		{ "id": 4, "name": "Late", "startsAtLocal": "2037-01-01T00:00:00", "endsAtLocal": "2037-03-19T00:00:00", "startInferred": false, "endInferred": true }
    	],
    	"ticketTypes": [
    		{ "id": 5, "name": "Regular", "disabled": false, "stopsSellingAtLocal": null, "recurrenceScope": "single_instance", "minimumOccurrences": 1, "groupRestricted": false, "extraSelection": { "enabled": true, "minimum": 1, "maximum": 2 }, "prices": [ { "salePeriodId": 3, "price": 0 }, { "salePeriodId": 4, "price": 15.5 } ] }
    	],
    	"extras": [
    		{ "id": 7, "name": "Acro workshop", "shortName": null, "pricingMode": "fixed", "price": 0, "prices": [], "bookable": true },
    		{ "id": 8, "name": "Dinner", "shortName": "Food", "pricingMode": "salePeriod", "price": null, "prices": [ { "salePeriodId": 3, "price": 12 }, { "salePeriodId": 4, "price": null } ], "bookable": true }
    	],
    	"extraSelectionWithoutTicketType": { "enabled": true, "minimum": 0, "maximum": null }
    }
    ```

    -   **Owner.** `configEventDateId` is the configuration owner, as at
        checkout: the series master for a generated occurrence
        (`EventSchedule::config_event_date_id()`, the same owner as
        `scheduleEventDateId`), the date itself otherwise. The event facts
        stay the selected occurrence's.
    -   **Sale windows** are naive site-local times (`YYYY-MM-DDTHH:MM:SS`)
        in `salesTimezone`, the site timezone, which can differ from the
        programme's `event.timing.timezone`. Each window is half-open:
        `endsAtLocal` is the first moment off sale. A first period without
        a start and a last period without an end get `TicketAvailability`'s
        defaults, anchored to the owner: the owner's creation day capped at
        today, and the day after its final active occurrence. Those are
        marked `startInferred` / `endInferred`. A boundary that cannot be
        resolved is `null`. Every period is exported, including past and
        future ones, in sort order.
    -   **Prices** are base prices in `currency`, one entry per sale period
        in period order. `0` is explicitly free; `null` means no price is
        configured for that period. A `null` price is not on sale, never
        free.
    -   **Ticket types** keep the configured order and include disabled and
        restricted types. `disabled` is the manual switch;
        `stopsSellingAtLocal` is the scheduled stop (`disable_at`), or
        `null`. `groupRestricted` means only members of some groups can
        book the type. The group IDs are never exported. `recurrenceScope`
        (`single_instance`, `whole_series`, `multiple_instances`) and
        `minimumOccurrences` describe series bookings. `extraSelection` is
        `ActivitySelection::selection_rule()` for the type, and
        `extraSelectionWithoutTicketType` is the rule for a booking without
        a ticket type.
        An A la carta ticket (#2600) also has `"kind": "a_la_carta"` and
        `offeredExtras`: the extras it offers, each `{ id, prices }` with
        its price per sale period (`null` is unavailable, `0` is free).
        Its `extras` prices above do not apply to it; other types carry
        neither key.
    -   **Extras** are the owner's ticket options in display order. Their
        `id` joins `schedule.items[].ticketOptionId`, read from the same
        rows. `pricingMode` is `fixed` (`price` set, `prices` empty) or
        `salePeriod` (`price` `null`, `prices` per period). Both follow
        `ActivityOptionPriceResolver::price_for_period()`. `bookable` is
        `false` when the programme marks the extra as not bookable
        (`EventSchedule::non_bookable_option_ids()`), regardless of
        remaining places.
    -   **Empty** collections are `[]`. Ticket configuration lives in Fair
        Events, so Fair Audience is not required.
-   **Never exported.** Contacts (email, phone), grammatical gender,
    credentials, attendee data, joining links and the other fields
    `CampaignFacts` leaves out. Marketing work (#2733: Production items and
    Ready to publish revisions, with their texts and attachments) is a
    separate API (`fair-events-experimental/docs/marketing-assets.md`); no
    campaign-facts route reads it. Only the Event images lists and the
    date's image brief reach the complete read.

**Consistency.** `CampaignSnapshot` runs the whole read inside one
`REPEATABLE READ` transaction started `READ ONLY, WITH CONSISTENT SNAPSHOT` on
WordPress's connection, so every source reflects the same committed state even
if edits are committed during the read. While it runs, `$wp_object_cache` is
replaced by a private `SnapshotObjectCache`. Posts, post meta and options then
come from the snapshot rather than from values cached earlier or kept by a
persistent cache, and nothing read is written back. The original cache is
restored afterwards. Before starting, the read checks that every existing
participating table is InnoDB; companions add their tables with
`fair_events_campaign_snapshot_tables`. The sources' multi-row writers
(schedule saves, image-list saves, team assignments, profile deletion) commit
in one transaction, so a snapshot never sees half an edit. Event-date fields
are written in a single `UPDATE`.

**Errors, never empty values.** On top of `CampaignFacts::read()`'s errors:

| Status | Code | When |
| --- | --- | --- |
| 409 | `fair_events_campaign_facts_features_unavailable` | `data.features` lists each unavailable feature, `{ feature: "team-members" \| "event-images", reason: "disabled" \| "not_provided" }`. `disabled`: the bundle is off. `not_provided`: no provider answered, because Fair Events Experimental is inactive. Enabled empty collections are a 200 instead. |
| 409 | `fair_events_campaign_facts_inconsistent` | Providers disagree about the programme they read. `data.retryable: true`. |
| 503 | `fair_events_campaign_facts_snapshot_unavailable` | No coherent read possible. `data.reason` is `non_transactional_tables` (with `data.tables`, not retryable), `audit_failed`, `transaction` (retryable) or `object_cache` (not retryable). |
| 500 | `fair_events_series_master_missing`, `fair_events_schedule_ticket_option_missing`, `fair_events_team_member_missing`, `fair_events_event_image_missing` | A broken reference. |
| 500 | `fair_events_source_unavailable` | A failed query. |
| 422 | `fair_events_campaign_facts_item_title_missing`, `fair_events_campaign_facts_invalid_schedule_time`, `fair_events_campaign_facts_media_url_invalid`, `fair_events_campaign_facts_member_name_missing` | A required fact in an unusable form. |

## Related Documentation

-   [REST_API_USAGE.md](./REST_API_USAGE.md) - Frontend implementation guide

## External Resources

-   [WordPress REST API Handbook](https://developer.wordpress.org/rest-api/)
-   [WP_REST_Controller Reference](https://developer.wordpress.org/reference/classes/wp_rest_controller/)
-   [REST API Authentication](https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/)
-   [Security Best Practices](https://developer.wordpress.org/plugins/security/)
