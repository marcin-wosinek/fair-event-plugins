# Fair Form Question Blocks

Checklist for adding a new question type to Fair Form (e.g. the phone, email,
and url questions). A question block is a small block (`fair-form/fair-form-{type}`)
that can be nested inside three different parent blocks, and whose answers
flow through one shared validation/storage pipeline. Missing any one of the
steps below leaves the block registered but unusable somewhere.

## 1. The block itself

Mirror the closest existing sibling under `fair-form/src/blocks/fair-form-{type}/`:

-   `block.json` — same `questionText`/`questionKey`/`required`/`placeholder`
    attributes as the other question blocks. Set `ancestor` to name every
    parent context the question should be available in:
    -   `fair-form/fair-form`
    -   `fair-events/event-signup`
    -   `fair-audience/event-signup` — not a block anyone can insert: the
        name survives only for content saved before the block was removed,
        which a render-only alias shows as `fair-events/event-signup`
    -   `fair-events/shared-signup-blocks` — the Settings-only parent of
        the site-wide signup blocks (Fair Events → Settings → Event
        Signup, #2577); never saved in a post

    Omit a context only when the question type genuinely shouldn't appear
    there (e.g. file-upload is left out of Event Signup because there's no
    vetted anonymous-upload path).
-   `editor.js` — the block's own editor UI (question text, key, required
    toggle, placeholder, disabled preview input).
-   `render.php` — frontend markup, via `get_block_wrapper_attributes()` with
    a `data-question-type` attribute so the shared frontend JS (step 3) can
    find it.

## 2. Block registration (`fair-form/src/Hooks/BlockHooks.php`)

-   Add `'fair-form-{type}'` to `BlockHooks::BLOCK_SLUGS`. `register_blocks()`
    registers `build/blocks/fair-form-{type}` and sets the script
    translations for each of its script handles — WordPress derives them
    from the block name (`fair-form-fair-form-{type}-editor-script`), and
    the domain is Fair Form's own (see [I18N_SETUP.md](./I18N_SETUP.md)).
-   In `editor.js`, register the block with
    `registerFormBlockType( 'fair-form-{type}', settings )` from
    `../shared/register-form-block.js`.
-   A new type has no legacy name: leave `BlockHooks::LEGACY_NAMES` and
    `LEGACY_FAIR_FORM_BLOCK_SLUGS` alone.

### Legacy names (#1161)

Until #1161 the blocks were registered as `fair-audience/fair-form*`, a
leftover from when the form feature lived in Fair Audience. The old names
stay registered permanently as hidden aliases, because imports and restored
revisions or backups can bring them back at any time:

-   **Rendering** — the PHP alias reuses the canonical block's attributes,
    template and frontend assets (`BlockHooks::register_legacy_alias()`).
    Compare block names through `BlockHooks::canonical_name()` (PHP) or
    `canonicalFairFormBlockName()` (JS) whenever saved content is inspected.
-   **Editing** — `registerFormBlockType()`
    (`fair-form/src/blocks/shared/register-form-block.js`) registers both
    names in the editor; a legacy block replaces itself and its nested legacy
    blocks with the canonical ones, unless the canonical block is not allowed
    where it sits.
-   **Stored content** — `FairForm\Services\BlockNameMigration` rewrites
    the posts table once, a batch per request, skipping posts that contain
    the removed `fair-audience/event-signup` block.
-   **Older Fair Events** — the Event Signup editor offers the namespace that
    is registered (`fair-form` first, then `fair-audience`), so a current
    Fair Events works with a Fair Form from before the rename.

## 3. The step that's easy to miss: parent `ALLOWED_BLOCKS`

`ancestor` in `block.json` is necessary but **not sufficient** — each parent
block also keeps its own hardcoded allow-list passed to
`useInnerBlocksProps`/`InnerBlocks`, and the inserter only offers a question
block where it appears in **both** places. There are three such gates:

-   `fair-form/src/blocks/fair-form/editor.js` — `ALLOWED_BLOCKS`
-   `fair-form/src/blocks/fair-form-conditional/editor.js` — `ALLOWED_BLOCKS`
-   `fair-events/src/blocks/event-signup/editor.js` — `FAIR_FORM_ALLOWED_BLOCK_SLUGS`
    (slugs; the namespace is chosen at runtime, see "Legacy names" above)

The first two source from `FAIR_FORM_QUESTION_BLOCK_NAMES`
(`fair-events-shared/src/question-utils.js`), since a fair-form and a
conditional section inside it are supposed to accept the exact same set of
question types — add the new block's name there and both arrays pick it up.
The `event-signup` array is a genuine, deliberately smaller subset (e.g.
file-upload and mailing-signup are excluded) and stays hardcoded — add
`'fair-form-{type}'` to it directly, if the new type belongs
there.

The site-wide signup blocks (#2577) repeat that subset twice more —
`QUESTION_BLOCKS` in `fair-events/src/Admin/shared-signup-blocks/parent-block.js`
(the Settings editor) and `SharedSignupBlocks::QUESTION_BLOCKS` in
`fair-events/src/Services/SharedSignupBlocks.php` (checked on save) — so a
type added to Event Signup goes into both as well. A type whose children are
options also goes into `CHOICE_BLOCKS` in `markup.js` next to that editor
(checks typed and pasted markup) and in the PHP service.

A block with a correct `ancestor` array and no entry in these arrays will
register cleanly, pass review, and simply never show up in the inserter.

## 4. Answer validation (shared across every submission path)

-   `fair-events-shared/src/questionnaire.js` — `validateQuestions()`: add a
    block keyed on `[data-question-type="{type}"]`, mirroring the existing
    phone/email/url blocks. Used by fair-form and the Event Signup
    frontend.js, so one change covers both.
-   `fair-form/src/Services/QuestionnaireService.php`:
    -   add `'{type}'` to `VALID_TYPES`
    -   add a `'{type}' === $question_type` branch in `sanitize_answers()`
        that normalizes and validates the value, rejecting with a
        `WP_Error` naming the question (matching the `invalid_email`/
        `invalid_phone`/`invalid_url` shape)
-   `FairForm\Models\QuestionnaireAnswer::VALID_QUESTION_TYPES` — mirror the
    same addition; the model's own `save()` guard re-checks this list
    independently of the service.

## 5. Schema

`question_type` is a MySQL `ENUM` (`fair-form/src/Database/Schema.php`).
`dbDelta()` for this table only runs on activation, so it won't reach
already-active installs:

-   Bump the ENUM literal in `Schema::get_questionnaire_answers_table_sql()`
    so fresh installs get the new type via `dbDelta()`.
-   Add a versioned step in `fair_form_maybe_upgrade_db()`
    (`fair-form.php`, hooked on `plugins_loaded`, versioned via the
    `fair_form_db_version` option) running a guarded
    `ALTER TABLE ... MODIFY question_type ENUM(...)` for already-active
    installs.

## 6. Admin rendering

-   `fair-form/src/Admin/submission-detail/SubmissionDetail.js` —
    `AnswerDisplay()`: add a branch for the new type if it needs special
    rendering (e.g. url renders as a link).
-   `fair-form/src/Admin/questionnaire-responses/QuestionnaireResponses.js` —
    the dynamic per-question `dynamicFields` (built from `questionColumns`):
    extend `questionColumns` to carry the question's `type`, and add a
    `render` for types that need it.

## 7. Tests

-   Component: `src/blocks/fair-form-{type}/__tests__/editor.test.jsx`.
-   API: `src/API/__tests__/FairForm{Type}Answers.api.spec.js` — accept/reject
    cases through `QuestionnaireService`.
-   E2E: `e2e/user-flows/`, modeled on the existing phone/url signup specs,
    with a matching seed block variant in the e2e fixtures.

## 8. Block documentation

Add `src/blocks/fair-form-{type}/docs/` (`doc.json`, `guide.md`, and
`examples/minimal.html` with the question inside a Fair Form), mirroring a
sibling question, and an Event Signup example if the type is allowed there.
The build fails without it; see
[BLOCK_CREATION.md § Block documentation](./BLOCK_CREATION.md#block-documentation).

## Verifying step 3 didn't get skipped

After wiring everything else, insert the new question block from all three
parent contexts (a Fair Form block, a fair-audience Event Signup block, and a
fair-events Event Signup block) and confirm it appears in the inserter in
each. This is the one step that produces no error and no test failure when
skipped — the block just doesn't show up.
