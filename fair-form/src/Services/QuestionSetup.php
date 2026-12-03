<?php
/**
 * Question Setup
 *
 * @package FairForm
 */

namespace FairForm\Services;

defined( 'WPINC' ) || die;

/**
 * Values every rendered question shares: its text, key, required state,
 * unique field ID and wrapper attributes (#2514).
 *
 * Used by InputQuestionRenderer and ChoiceQuestionRenderer, which each keep
 * their own controls. Values are raw; renderers escape them at output.
 */
class QuestionSetup {

	/**
	 * Question text shown in the label.
	 *
	 * @var string
	 */
	public $text;

	/**
	 * Question key naming the answer.
	 *
	 * @var string
	 */
	public $key;

	/**
	 * Whether the question must be answered.
	 *
	 * @var bool
	 */
	public $required;

	/**
	 * Unique ID of the question's control.
	 *
	 * @var string
	 */
	public $field_id;

	/**
	 * Submitted field name, without any `[]` suffix.
	 *
	 * @var string
	 */
	public $field_name;

	/**
	 * Wrapper attributes from get_block_wrapper_attributes().
	 *
	 * @var string
	 */
	public $wrapper_attributes;

	/**
	 * Prepare a question for rendering.
	 *
	 * Must run inside a block render, since the wrapper comes from
	 * get_block_wrapper_attributes().
	 *
	 * @param array  $attributes    Block attributes.
	 * @param string $question_type Data type in `data-question-type`.
	 * @param string $class_name    Wrapper class naming the question type.
	 * @return self|null Null when the question has no text, so it is not rendered.
	 */
	public static function prepare( array $attributes, $question_type, $class_name ) {
		$question_text = $attributes['questionText'] ?? '';
		if ( empty( $question_text ) ) {
			return null;
		}

		$setup             = new self();
		$setup->text       = $question_text;
		$setup->key        = $attributes['questionKey'] ?? '';
		$setup->required   = ! empty( $attributes['required'] );
		$setup->field_id   = 'fair-form-q-' . sanitize_title( $setup->key ) . '-' . wp_unique_id();
		$setup->field_name = 'fair_form_q_' . $setup->key;

		$setup->wrapper_attributes = get_block_wrapper_attributes(
			array(
				'class'                   => 'fair-form-question ' . $class_name,
				'data-fair-form-question' => '',
				'data-question-key'       => esc_attr( $setup->key ),
				'data-question-text'      => esc_attr( $setup->text ),
				'data-question-type'      => $question_type,
				'data-required'           => $setup->required ? '1' : '0',
			)
		);

		return $setup;
	}

	/**
	 * Escaped wrapper `<div>` around the question's inner markup.
	 *
	 * @param string $inner_html Escaped inner markup.
	 * @return string
	 */
	public function wrap( $inner_html ) {
		return sprintf( '<div %1$s>%2$s</div>', wp_kses_data( $this->wrapper_attributes ), $inner_html );
	}

	/**
	 * Escaped label content: the question text and the required marker.
	 *
	 * @return string
	 */
	public function label_content() {
		return esc_html( $this->text ) . ( $this->required ? ' <span class="required">*</span>' : '' );
	}
}
