<?php
/**
 * Input Question Renderer
 *
 * @package FairForm
 */

namespace FairForm\Services;

defined( 'WPINC' ) || die;

/**
 * Public markup of the single-input questions: Date, Date & Time, Email and
 * Short Text (#2235).
 *
 * Each block's render.php passes its fixed configuration. The native input
 * type is kept apart from the question's data type, which the shared
 * frontend validation and the submission pipeline read: Date & Time renders
 * a `datetime-local` input for the `datetime` type, and Short Text a `text`
 * input for the `short_text` type. The shared question setup comes from
 * QuestionSetup (#2514).
 */
class InputQuestionRenderer {

	/**
	 * Render a single-input question.
	 *
	 * Must run inside a block render, since the wrapper comes from
	 * get_block_wrapper_attributes().
	 *
	 * @param array  $attributes    Block attributes.
	 * @param string $question_type Data type in `data-question-type`.
	 * @param string $input_type    Native type of the input element.
	 * @param string $class_name    Wrapper class naming the question type.
	 * @return string Escaped HTML, or '' when the question has no text.
	 */
	public static function render( array $attributes, $question_type, $input_type, $class_name ) {
		$setup = QuestionSetup::prepare( $attributes, $question_type, $class_name );
		if ( null === $setup ) {
			return '';
		}

		$placeholder = $attributes['placeholder'] ?? '';

		$input_attributes = sprintf(
			'type="%s" id="%s" name="%s"',
			esc_attr( $input_type ),
			esc_attr( $setup->field_id ),
			esc_attr( $setup->field_name )
		);
		if ( $setup->required ) {
			$input_attributes .= ' required';
		}
		if ( ! empty( $placeholder ) ) {
			$input_attributes .= sprintf( ' placeholder="%s"', esc_attr( $placeholder ) );
		}

		return $setup->wrap(
			sprintf(
				'<label for="%1$s">%2$s</label><input %3$s />',
				esc_attr( $setup->field_id ),
				$setup->label_content(),
				$input_attributes
			)
		);
	}
}
