<?php
/**
 * Site-wide blocks shown in every Event Signup form (#2577).
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use WP_Error;

/**
 * Stores, validates and renders the blocks an administrator configures once
 * per site for every Event Signup form.
 *
 * The blocks are kept as serialized block markup in one per-site option,
 * empty by default. With Polylang, each configured language may have its own
 * variant in an option of its own (#2635): an absent option means the
 * language uses the site-wide blocks, a saved empty string means it has no
 * shared blocks, and saved markup is its own set. A page's language picks
 * the variant; a page without one, or a site without Polylang, gets the
 * site-wide blocks. They render before each form's own blocks. Shared
 * questions answer under an effective key prefixed with KEY_PREFIX, so a
 * shared and an event-specific question with the same key never overwrite
 * each other's answer; any remaining clash is reported by render() so the
 * form can refuse to submit.
 */
class SharedSignupBlocks {

	/**
	 * Option holding the serialized blocks. Not autoloaded: it is read only
	 * where a signup form renders and on the Settings screen.
	 *
	 * @var string
	 */
	const OPTION = 'fair_events_shared_signup_blocks';

	/**
	 * Prefix of the option holding one language's variant, followed by the
	 * Polylang language slug. Not autoloaded, like OPTION.
	 *
	 * @var string
	 */
	const LANGUAGE_OPTION_PREFIX = 'fair_events_shared_signup_blocks_lang_';

	/**
	 * Data type each shared question answers with, as its render callback
	 * reports it in data-question-type.
	 *
	 * @var array<string, string>
	 */
	const QUESTION_TYPES = array(
		'fair-form/fair-form-short-text'  => 'short_text',
		'fair-form/fair-form-long-text'   => 'long_text',
		'fair-form/fair-form-email'       => 'email',
		'fair-form/fair-form-phone'       => 'phone',
		'fair-form/fair-form-url'         => 'url',
		'fair-form/fair-form-date'        => 'date',
		'fair-form/fair-form-datetime'    => 'datetime',
		'fair-form/fair-form-select-one'  => 'select',
		'fair-form/fair-form-radio'       => 'radio',
		'fair-form/fair-form-multiselect' => 'multiselect',
		'fair-form/fair-form-consent'     => 'checkbox',
	);

	/**
	 * Prefix of a shared question's effective key.
	 *
	 * @var string
	 */
	const KEY_PREFIX = 'shared_';

	/**
	 * Largest accepted serialized markup, in bytes.
	 *
	 * @var int
	 */
	const MAX_LENGTH = 100000;

	/**
	 * Most blocks accepted, counting nested ones.
	 *
	 * @var int
	 */
	const MAX_BLOCKS = 200;

	/**
	 * Text blocks allowed at the top level and inside a conditional section.
	 *
	 * @var string[]
	 */
	const TEXT_BLOCKS = array( 'core/heading', 'core/paragraph', 'core/list' );

	/**
	 * Fair Form question blocks allowed in shared content: Event Signup's own
	 * set, without uploads and mailing signup (see the event-signup editor).
	 *
	 * @var string[]
	 */
	const QUESTION_BLOCKS = array(
		'fair-form/fair-form-short-text',
		'fair-form/fair-form-long-text',
		'fair-form/fair-form-email',
		'fair-form/fair-form-phone',
		'fair-form/fair-form-url',
		'fair-form/fair-form-date',
		'fair-form/fair-form-datetime',
		'fair-form/fair-form-select-one',
		'fair-form/fair-form-radio',
		'fair-form/fair-form-multiselect',
		'fair-form/fair-form-consent',
	);

	/**
	 * Question blocks whose children are options.
	 *
	 * @var string[]
	 */
	const CHOICE_BLOCKS = array(
		'fair-form/fair-form-select-one',
		'fair-form/fair-form-radio',
		'fair-form/fair-form-multiselect',
	);

	/**
	 * Conditional section block.
	 *
	 * @var string
	 */
	const CONDITIONAL_BLOCK = 'fair-form/fair-form-conditional';

	/**
	 * Option block inside a choice question.
	 *
	 * @var string
	 */
	const OPTION_BLOCK = 'fair-form/fair-form-option';

	/**
	 * Saved serialized markup ('' when nothing is configured).
	 *
	 * @return string
	 */
	public static function get_content() {
		$content = get_option( self::OPTION, '' );
		return is_string( $content ) ? $content : '';
	}

	/**
	 * Polylang languages configured on this site, in Polylang's order.
	 * Empty without Polylang.
	 *
	 * @return array<int, array{slug: string, name: string}>
	 */
	public static function languages() {
		if ( ! function_exists( 'pll_languages_list' ) ) {
			return array();
		}
		$slugs = pll_languages_list( array( 'fields' => 'slug' ) );
		$names = pll_languages_list( array( 'fields' => 'name' ) );
		if ( ! is_array( $slugs ) ) {
			return array();
		}

		$languages = array();
		foreach ( array_values( $slugs ) as $index => $slug ) {
			$slug = sanitize_key( (string) $slug );
			if ( '' === $slug ) {
				continue;
			}
			$name        = is_array( $names ) && isset( $names[ $index ] ) ? (string) $names[ $index ] : '';
			$languages[] = array(
				'slug' => $slug,
				'name' => '' !== $name ? $name : $slug,
			);
		}
		return $languages;
	}

	/**
	 * Whether a slug names a language configured in Polylang right now.
	 *
	 * @param mixed $slug Language slug.
	 * @return bool
	 */
	public static function is_configured_language( $slug ) {
		if ( ! is_string( $slug ) || '' === $slug ) {
			return false;
		}
		foreach ( self::languages() as $language ) {
			if ( $language['slug'] === $slug ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Saved variant of one language: null when the language has none (it
	 * uses the site-wide blocks), '' for a saved empty variant.
	 *
	 * @param string $slug Language slug.
	 * @return string|null
	 */
	public static function get_language_content( $slug ) {
		$content = get_option( self::language_option( $slug ), null );
		if ( null === $content || false === $content ) {
			return null;
		}
		return is_string( $content ) ? $content : '';
	}

	/**
	 * Validate, normalize and save one language's variant. Unlike the
	 * site-wide blocks, an empty value is kept: the language then has no
	 * shared blocks instead of falling back.
	 *
	 * @param string $slug    Language slug, already checked to be configured.
	 * @param mixed  $content Serialized block markup.
	 * @return string|WP_Error The stored markup, or why it was refused.
	 */
	public static function save_language( $slug, $content ) {
		$normalized = self::normalize( $content );
		if ( is_wp_error( $normalized ) ) {
			return $normalized;
		}

		if ( self::get_language_content( $slug ) !== $normalized
			&& ! update_option( self::language_option( $slug ), $normalized, false )
		) {
			return new WP_Error(
				'shared_signup_blocks_not_saved',
				__( 'The shared signup blocks could not be saved. Please try again.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return $normalized;
	}

	/**
	 * Remove one language's variant, so it uses the site-wide blocks again.
	 *
	 * @param string $slug Language slug.
	 * @return true|WP_Error
	 */
	public static function clear_language( $slug ) {
		if ( null === self::get_language_content( $slug ) || delete_option( self::language_option( $slug ) ) ) {
			return true;
		}
		return new WP_Error(
			'shared_signup_blocks_not_saved',
			__( 'The shared signup blocks could not be saved. Please try again.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Polylang language of the post hosting a signup form, when it is one
	 * of the configured languages; '' otherwise (no post, no language
	 * assigned, or Polylang inactive).
	 *
	 * @param int $post_id Host post ID.
	 * @return string
	 */
	public static function language_for_post( $post_id ) {
		$post_id = (int) $post_id;
		if ( ! $post_id || ! function_exists( 'pll_get_post_language' ) ) {
			return '';
		}
		$language = pll_get_post_language( $post_id, 'slug' );
		return is_string( $language ) && self::is_configured_language( $language ) ? $language : '';
	}

	/**
	 * Shared content that applies to the signup form on a post: its
	 * language's saved variant (possibly empty), otherwise the site-wide
	 * blocks.
	 *
	 * @param int $post_id Host post ID; 0 for none.
	 * @return string
	 */
	public static function content_for_post( $post_id ) {
		$language = self::language_for_post( $post_id );
		if ( '' !== $language ) {
			$variant = self::get_language_content( $language );
			if ( null !== $variant ) {
				return $variant;
			}
		}
		return self::get_content();
	}

	/**
	 * Validate, normalize and save shared content. An empty value clears the
	 * option.
	 *
	 * @param mixed $content Serialized block markup.
	 * @return string|WP_Error The stored markup, or why it was refused.
	 */
	public static function save( $content ) {
		$normalized = self::normalize( $content );
		if ( is_wp_error( $normalized ) ) {
			return $normalized;
		}

		if ( '' === $normalized ) {
			delete_option( self::OPTION );
			return '';
		}

		if ( self::get_content() !== $normalized && ! update_option( self::OPTION, $normalized, false ) ) {
			return new WP_Error(
				'shared_signup_blocks_not_saved',
				__( 'The shared signup blocks could not be saved. Please try again.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return $normalized;
	}

	/**
	 * Validate and normalize serialized markup without saving it.
	 *
	 * Rejects any block outside the allowed set (including pasted classic
	 * content), checks nesting, limits conditions to other shared questions,
	 * sanitizes rich text and attributes, and requires unique question keys
	 * after normalization.
	 *
	 * @param mixed $content Serialized block markup.
	 * @return string|WP_Error Normalized markup, or why it was refused.
	 */
	public static function normalize( $content ) {
		if ( ! is_string( $content ) ) {
			return self::invalid( __( 'The shared signup blocks must be sent as block markup.', 'fair-events' ) );
		}
		if ( strlen( $content ) > self::MAX_LENGTH ) {
			return self::invalid( __( 'The shared signup blocks are too long. Remove some blocks and try again.', 'fair-events' ) );
		}
		if ( '' === trim( $content ) ) {
			return '';
		}

		$state  = array(
			'count' => 0,
			'keys'  => array(),
		);
		$blocks = self::normalize_list( parse_blocks( $content ), 'root', $state );
		if ( is_wp_error( $blocks ) ) {
			return $blocks;
		}

		// Conditions may point only at a shared question, which is known
		// once the whole tree has been read.
		$condition_error = self::check_conditions( $blocks, $state['keys'] );
		if ( is_wp_error( $condition_error ) ) {
			return $condition_error;
		}

		return empty( $blocks ) ? '' : serialize_blocks( $blocks );
	}

	/**
	 * Render the shared blocks for one signup form.
	 *
	 * Question and condition keys are prefixed with KEY_PREFIX. Without Fair
	 * Form, questions and conditional sections are left out (and kept in the
	 * option) while text still renders.
	 *
	 * @param array[]     $form_blocks The form's own parsed inner blocks, to look for key clashes.
	 * @param string|null $content     Shared content to render (see content_for_post()); null for the site-wide blocks.
	 * @return array{html: string, conflicts: string[]} Markup, and every effective key used more than once in the form.
	 */
	public static function render( array $form_blocks = array(), $content = null ) {
		$content = null === $content ? self::get_content() : (string) $content;
		if ( '' === $content ) {
			return array(
				'html'      => '',
				'conflicts' => array(),
			);
		}

		$questions_available = self::questions_available();
		$blocks              = self::prepare_for_render( parse_blocks( $content ), $questions_available );

		$shared_keys = array();
		self::collect_keys( $blocks, $shared_keys );
		$form_keys = array();
		self::collect_keys( $form_blocks, $form_keys );

		$counts = array_count_values( array_merge( $shared_keys, array_unique( $form_keys ) ) );
		$shared = array_flip( $shared_keys );

		$conflicts = array();
		foreach ( $counts as $key => $count ) {
			if ( $count > 1 && isset( $shared[ $key ] ) ) {
				$conflicts[] = (string) $key;
			}
		}

		$html = '';
		foreach ( $blocks as $block ) {
			$html .= render_block( $block );
		}

		return array(
			'html'      => $html,
			'conflicts' => $conflicts,
		);
	}

	/**
	 * Whether Fair Form's question blocks can render.
	 *
	 * @return bool
	 */
	public static function questions_available() {
		return class_exists( \FairForm\Services\QuestionnaireService::class )
			&& \WP_Block_Type_Registry::get_instance()->is_registered( 'fair-form/fair-form-short-text' );
	}

	/**
	 * Effective key of a shared question.
	 *
	 * @param string $key Question key as configured.
	 * @return string
	 */
	public static function effective_key( $key ) {
		return self::KEY_PREFIX . sanitize_key( (string) $key );
	}

	/**
	 * Find a question key that a submission answers more than once among
	 * the shared questions' effective keys, compared after normalization.
	 *
	 * @param array[] $answers Answers, each with a `question_key`.
	 * @return string|null The repeated key, or null when there is none.
	 */
	public static function find_duplicate_shared_answer_key( array $answers ) {
		$seen = array();
		foreach ( $answers as $answer ) {
			if ( ! is_array( $answer ) ) {
				continue;
			}
			$key = sanitize_key( (string) ( $answer['question_key'] ?? '' ) );
			if ( 0 !== strpos( $key, self::KEY_PREFIX ) ) {
				continue;
			}
			if ( isset( $seen[ $key ] ) ) {
				return $key;
			}
			$seen[ $key ] = true;
		}
		return null;
	}

	/**
	 * Check a submission's shared answers against the shared questions its
	 * form showed (#2635), before anything is saved.
	 *
	 * Every required shared question that the answers make visible must be
	 * answered, following the same conditional rules as the form. Shared
	 * answers keep only questions that are defined and visible, and take
	 * their stored label and type from the definition, so an answer to a
	 * question of another variant is dropped rather than stored or required.
	 * Answers to the form's own questions pass through unchanged.
	 *
	 * @param array[] $answers Parsed answers, each with a `question_key`.
	 * @param string  $content Shared content the form rendered.
	 * @return array[]|WP_Error Answers to keep, in their submitted order, or why they were refused.
	 */
	public static function validate_answers( array $answers, $content ) {
		$definitions = self::questions_available() ? self::question_definitions( (string) $content ) : array();

		$values = array();
		foreach ( $answers as $answer ) {
			if ( ! is_array( $answer ) ) {
				continue;
			}
			$key = sanitize_key( (string) ( $answer['question_key'] ?? '' ) );
			if ( isset( $definitions[ $key ] ) ) {
				$values[ $key ] = self::answer_string( $answer['answer_value'] ?? '' );
			}
		}

		$visible = array();
		foreach ( array_keys( $definitions ) as $key ) {
			$visible[ $key ] = self::is_question_visible( $key, $definitions, $values, array() );
		}

		foreach ( $definitions as $key => $definition ) {
			if ( $visible[ $key ] && $definition['required'] && ! self::has_answer( $definition['type'], $values[ $key ] ?? '' ) ) {
				return new WP_Error(
					'required_question_missing',
					sprintf(
						/* translators: %s: question text */
						__( 'Please answer the required question: %s', 'fair-events' ),
						$definition['text']
					),
					array( 'status' => 400 )
				);
			}
		}

		$kept = array();
		foreach ( $answers as $answer ) {
			if ( ! is_array( $answer ) ) {
				continue;
			}
			$key = sanitize_key( (string) ( $answer['question_key'] ?? '' ) );
			if ( 0 !== strpos( $key, self::KEY_PREFIX ) ) {
				$kept[] = $answer;
				continue;
			}
			if ( ! isset( $definitions[ $key ] ) || ! $visible[ $key ] ) {
				continue;
			}
			$answer['question_key']  = $key;
			$answer['question_text'] = $definitions[ $key ]['text'];
			$answer['question_type'] = $definitions[ $key ]['type'];
			$kept[]                  = $answer;
		}

		return $kept;
	}

	/**
	 * Shared questions a form renders from some shared content, keyed by
	 * effective key: label, answer type, whether it is required, and the
	 * conditions (outermost first) that must hold for it to show. A question
	 * without text is left out, as its block does not render.
	 *
	 * @param string $content Shared content.
	 * @return array<string, array{text: string, type: string, required: bool, conditions: array[]}>
	 */
	public static function question_definitions( $content ) {
		if ( '' === trim( (string) $content ) ) {
			return array();
		}
		$definitions = array();
		self::collect_definitions( parse_blocks( (string) $content ), array(), $definitions );
		return $definitions;
	}

	/**
	 * Walk parsed shared blocks, collecting question definitions.
	 *
	 * @param array[] $blocks      Parsed blocks.
	 * @param array[] $conditions  Conditions of the enclosing sections.
	 * @param array   $definitions Collected definitions, by effective key.
	 * @return void
	 */
	private static function collect_definitions( array $blocks, array $conditions, array &$definitions ) {
		foreach ( $blocks as $block ) {
			$name  = self::canonical_name( $block['blockName'] ?? null );
			$attrs = isset( $block['attrs'] ) && is_array( $block['attrs'] ) ? $block['attrs'] : array();
			$inner = isset( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ? $block['innerBlocks'] : array();

			if ( isset( self::QUESTION_TYPES[ $name ] ) ) {
				$key  = sanitize_key( (string) ( $attrs['questionKey'] ?? '' ) );
				$text = sanitize_text_field( (string) ( $attrs['questionText'] ?? '' ) );
				if ( '' !== $key && '' !== $text ) {
					$definitions[ self::effective_key( $key ) ] = array(
						'text'       => $text,
						'type'       => self::QUESTION_TYPES[ $name ],
						// The consent block is required unless unticked.
						'required'   => (bool) ( $attrs['required'] ?? ( 'fair-form/fair-form-consent' === $name ) ),
						'conditions' => $conditions,
					);
				}
				continue;
			}

			if ( self::CONDITIONAL_BLOCK === $name ) {
				$key          = sanitize_key( (string) ( $attrs['conditionQuestionKey'] ?? '' ) );
				$conditions[] = array(
					// A section without a controlling question never shows.
					'key'      => '' !== $key ? self::effective_key( $key ) : '',
					'operator' => (string) ( $attrs['conditionOperator'] ?? 'equals' ),
					'value'    => (string) ( $attrs['conditionValue'] ?? '' ),
				);
				self::collect_definitions( $inner, $conditions, $definitions );
				array_pop( $conditions );
				continue;
			}

			self::collect_definitions( $inner, $conditions, $definitions );
		}
	}

	/**
	 * Whether a shared question shows, given the submitted answers: every
	 * enclosing section's controlling question shows and meets its
	 * condition. Mirrors evaluateConditionals() in fair-events-shared.
	 *
	 * @param string $key         Effective key.
	 * @param array  $definitions Question definitions.
	 * @param array  $values      Submitted answer values, by effective key.
	 * @param array  $visiting    Keys being resolved, to stop a circular condition.
	 * @return bool
	 */
	private static function is_question_visible( $key, array $definitions, array $values, array $visiting ) {
		if ( ! isset( $definitions[ $key ] ) || isset( $visiting[ $key ] ) ) {
			return false;
		}
		$visiting[ $key ] = true;

		foreach ( $definitions[ $key ]['conditions'] as $condition ) {
			$source = $condition['key'];
			if ( ! isset( $definitions[ $source ] ) || ! self::is_question_visible( $source, $definitions, $values, $visiting ) ) {
				return false;
			}
			if ( ! self::condition_met( $values[ $source ] ?? '', $condition['operator'], $condition['value'] ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Evaluate one conditional rule, as evaluateCondition() does in the form.
	 *
	 * @param string $current  Current answer value.
	 * @param string $operator Comparison operator.
	 * @param string $expected Value compared against.
	 * @return bool
	 */
	private static function condition_met( $current, $operator, $expected ) {
		switch ( $operator ) {
			case 'equals':
				return $current === $expected;
			case 'not_equals':
				return $current !== $expected;
			case 'contains':
				return '' === $expected || false !== strpos( $current, $expected );
			case 'not_empty':
				return '' !== trim( $current );
			default:
				return false;
		}
	}

	/**
	 * Whether a value answers a question of some type.
	 *
	 * @param string $type  Question type.
	 * @param string $value Submitted value.
	 * @return bool
	 */
	private static function has_answer( $type, $value ) {
		if ( 'multiselect' === $type ) {
			$decoded = json_decode( $value, true );
			return is_array( $decoded ) && ! empty( $decoded );
		}
		if ( 'checkbox' === $type ) {
			return '1' === $value;
		}
		return '' !== trim( $value );
	}

	/**
	 * A submitted answer value as a string ('' for anything not scalar).
	 *
	 * @param mixed $value Submitted value.
	 * @return string
	 */
	private static function answer_string( $value ) {
		return is_scalar( $value ) ? (string) $value : '';
	}

	/**
	 * Option holding one language's variant.
	 *
	 * @param string $slug Language slug.
	 * @return string
	 */
	private static function language_option( $slug ) {
		return self::LANGUAGE_OPTION_PREFIX . sanitize_key( (string) $slug );
	}

	/**
	 * Normalize a list of parsed sibling blocks.
	 *
	 * @param array[] $blocks  Parsed blocks.
	 * @param string  $context Parent kind: root, conditional, list, list-item, choice or leaf.
	 * @param array   $state   Running block count and question keys.
	 * @return array[]|WP_Error
	 */
	private static function normalize_list( array $blocks, $context, array &$state ) {
		$normalized = array();

		foreach ( $blocks as $block ) {
			$name = self::canonical_name( $block['blockName'] ?? null );

			// Whitespace between blocks; any other freeform content is
			// pasted classic HTML, which is not a supported block.
			if ( null === $name ) {
				if ( '' !== trim( (string) ( $block['innerHTML'] ?? '' ) ) ) {
					return self::invalid( __( 'The shared signup blocks contain content that is not a supported block. Remove it and try again.', 'fair-events' ) );
				}
				continue;
			}

			if ( ! in_array( $name, self::allowed_children( $context ), true ) ) {
				return self::invalid(
					sprintf(
						/* translators: %s: block name, e.g. core/image */
						__( 'The "%s" block can\'t be used in shared signup blocks. Use text blocks and Fair Form questions only.', 'fair-events' ),
						$name
					)
				);
			}

			++$state['count'];
			if ( $state['count'] > self::MAX_BLOCKS ) {
				return self::invalid( __( 'The shared signup blocks contain too many blocks. Remove some blocks and try again.', 'fair-events' ) );
			}

			$attrs = self::sanitize_attributes( isset( $block['attrs'] ) && is_array( $block['attrs'] ) ? $block['attrs'] : array() );

			if ( in_array( $name, self::QUESTION_BLOCKS, true ) ) {
				$key = sanitize_key( (string) ( $attrs['questionKey'] ?? '' ) );
				if ( '' === $key ) {
					return self::invalid( __( 'Every shared question needs a question key.', 'fair-events' ) );
				}
				if ( isset( $state['keys'][ $key ] ) ) {
					return self::invalid(
						sprintf(
							/* translators: %s: question key */
							__( 'Two shared questions use the key "%s". Give each question its own key.', 'fair-events' ),
							$key
						)
					);
				}
				$state['keys'][ $key ] = true;
				$attrs['questionKey']  = $key;
			}

			if ( self::CONDITIONAL_BLOCK === $name ) {
				$source = $attrs['conditionSource'] ?? 'question';
				if ( 'question' !== $source ) {
					return self::invalid( __( 'Shared conditional sections can only depend on another shared question.', 'fair-events' ) );
				}
				unset( $attrs['conditionOptionShortName'], $attrs['conditionTicketTypeIds'] );
				$attrs['conditionQuestionKey'] = sanitize_key( (string) ( $attrs['conditionQuestionKey'] ?? '' ) );
			}

			$inner = self::normalize_list(
				isset( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ? $block['innerBlocks'] : array(),
				self::child_context( $name ),
				$state
			);
			if ( is_wp_error( $inner ) ) {
				return $inner;
			}

			$normalized[] = self::rebuild_block( $block, $name, $attrs, $inner );
		}

		return $normalized;
	}

	/**
	 * Rebuild a parsed block from sanitized parts, keeping the positions of
	 * its inner blocks in innerContent.
	 *
	 * @param array   $block Original parsed block.
	 * @param string  $name  Canonical block name.
	 * @param array   $attrs Sanitized attributes.
	 * @param array[] $inner Normalized inner blocks.
	 * @return array
	 */
	private static function rebuild_block( array $block, $name, array $attrs, array $inner ) {
		$inner_content = array();
		$inner_index   = 0;
		$inner_count   = count( $inner );
		foreach ( (array) ( $block['innerContent'] ?? array() ) as $chunk ) {
			if ( null === $chunk ) {
				// A removed whitespace-only freeform child has no slot.
				if ( $inner_index < $inner_count ) {
					$inner_content[] = null;
					++$inner_index;
				}
				continue;
			}
			$inner_content[] = wp_kses_post( (string) $chunk );
		}
		// Children without a slot (hand-written markup) go at the end.
		for ( ; $inner_index < $inner_count; $inner_index++ ) {
			$inner_content[] = null;
		}

		$inner_html = '';
		foreach ( $inner_content as $chunk ) {
			if ( null !== $chunk ) {
				$inner_html .= $chunk;
			}
		}

		return array(
			'blockName'    => $name,
			'attrs'        => $attrs,
			'innerBlocks'  => $inner,
			'innerHTML'    => $inner_html,
			'innerContent' => $inner_content,
		);
	}

	/**
	 * Check that every conditional section depends on a shared question.
	 *
	 * @param array[] $blocks Normalized blocks.
	 * @param array   $keys   Shared question keys, as array keys.
	 * @return true|WP_Error
	 */
	private static function check_conditions( array $blocks, array $keys ) {
		foreach ( $blocks as $block ) {
			if ( self::CONDITIONAL_BLOCK === $block['blockName'] ) {
				$key = $block['attrs']['conditionQuestionKey'] ?? '';
				if ( '' !== $key && ! isset( $keys[ $key ] ) ) {
					return self::invalid(
						sprintf(
							/* translators: %s: question key */
							__( 'A shared conditional section depends on "%s", which is not a shared question. Choose a shared question for it.', 'fair-events' ),
							$key
						)
					);
				}
			}
			$inner = self::check_conditions( $block['innerBlocks'], $keys );
			if ( is_wp_error( $inner ) ) {
				return $inner;
			}
		}
		return true;
	}

	/**
	 * Blocks allowed directly inside a parent kind.
	 *
	 * @param string $context Parent kind.
	 * @return string[]
	 */
	private static function allowed_children( $context ) {
		switch ( $context ) {
			case 'root':
			case 'conditional':
				return array_merge( self::TEXT_BLOCKS, self::QUESTION_BLOCKS, array( self::CONDITIONAL_BLOCK ) );
			case 'list':
				return array( 'core/list-item' );
			case 'list-item':
				return array( 'core/list' );
			case 'choice':
				return array( self::OPTION_BLOCK );
			default:
				return array();
		}
	}

	/**
	 * Parent kind a block gives its children.
	 *
	 * @param string $name Canonical block name.
	 * @return string
	 */
	private static function child_context( $name ) {
		if ( self::CONDITIONAL_BLOCK === $name ) {
			return 'conditional';
		}
		if ( 'core/list' === $name ) {
			return 'list';
		}
		if ( 'core/list-item' === $name ) {
			return 'list-item';
		}
		if ( in_array( $name, self::CHOICE_BLOCKS, true ) ) {
			return 'choice';
		}
		return 'leaf';
	}

	/**
	 * Canonical name of a parsed block, mapping Fair Form's legacy
	 * fair-audience/fair-form-* names (#1161).
	 *
	 * @param mixed $name Parsed block name.
	 * @return string|null
	 */
	private static function canonical_name( $name ) {
		if ( ! is_string( $name ) ) {
			return null;
		}
		if ( 0 === strpos( $name, 'fair-audience/fair-form-' ) ) {
			return 'fair-form/' . substr( $name, strlen( 'fair-audience/' ) );
		}
		return $name;
	}

	/**
	 * Sanitize block attributes: scalars and arrays of them only, with
	 * strings reduced to plain text.
	 *
	 * @param array $attrs Attributes.
	 * @param int   $depth Current nesting depth.
	 * @return array
	 */
	private static function sanitize_attributes( array $attrs, $depth = 0 ) {
		$clean = array();
		foreach ( $attrs as $name => $value ) {
			$name = is_string( $name ) ? preg_replace( '/[^A-Za-z0-9_-]/', '', $name ) : (int) $name;
			if ( '' === $name ) {
				continue;
			}
			if ( is_string( $value ) ) {
				$clean[ $name ] = sanitize_text_field( $value );
			} elseif ( is_bool( $value ) || is_int( $value ) || is_float( $value ) ) {
				$clean[ $name ] = $value;
			} elseif ( is_array( $value ) && $depth < 4 ) {
				$clean[ $name ] = self::sanitize_attributes( $value, $depth + 1 );
			}
		}
		return $clean;
	}

	/**
	 * Prefix keys for rendering and leave out what cannot render without
	 * Fair Form.
	 *
	 * @param array[] $blocks              Parsed blocks.
	 * @param bool    $questions_available Whether Fair Form questions can render.
	 * @return array[]
	 */
	private static function prepare_for_render( array $blocks, $questions_available ) {
		$prepared = array();
		foreach ( $blocks as $block ) {
			$name = self::canonical_name( $block['blockName'] ?? null );
			if ( null === $name ) {
				continue;
			}
			$is_form_block = 0 === strpos( $name, 'fair-form/' );
			if ( $is_form_block && ! $questions_available ) {
				continue;
			}

			$block['blockName'] = $name;
			if ( in_array( $name, self::QUESTION_BLOCKS, true ) ) {
				$block['attrs']['questionKey'] = self::effective_key( $block['attrs']['questionKey'] ?? '' );
			}
			if ( self::CONDITIONAL_BLOCK === $name ) {
				$block['attrs']['conditionQuestionKey'] = self::effective_key( $block['attrs']['conditionQuestionKey'] ?? '' );
			}

			$inner                = self::prepare_for_render( isset( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ? $block['innerBlocks'] : array(), $questions_available );
			$block['innerBlocks'] = $inner;
			$prepared[]           = $block;
		}
		return $prepared;
	}

	/**
	 * Collect the normalized question keys of a parsed block tree.
	 *
	 * @param array[]  $blocks Parsed blocks.
	 * @param string[] $keys   Collected keys, appended to.
	 * @return void
	 */
	private static function collect_keys( array $blocks, array &$keys ) {
		foreach ( $blocks as $block ) {
			$name = self::canonical_name( $block['blockName'] ?? null );
			// Any Fair Form question, including types shared content leaves
			// out (an event's own file upload still answers under its key).
			if ( null !== $name && 0 === strpos( $name, 'fair-form/' ) && isset( $block['attrs']['questionKey'] ) ) {
				$key = sanitize_key( (string) $block['attrs']['questionKey'] );
				if ( '' !== $key ) {
					$keys[] = $key;
				}
			}
			if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
				self::collect_keys( $block['innerBlocks'], $keys );
			}
		}
	}

	/**
	 * Validation error for refused content.
	 *
	 * @param string $message Translated message.
	 * @return WP_Error
	 */
	private static function invalid( $message ) {
		return new WP_Error( 'invalid_shared_signup_blocks', $message, array( 'status' => 400 ) );
	}
}
