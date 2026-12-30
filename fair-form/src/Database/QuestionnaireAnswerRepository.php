<?php
/**
 * Questionnaire Answer Repository
 *
 * @package FairForm
 */

namespace FairForm\Database;

use FairForm\Models\QuestionnaireAnswer;

defined( 'WPINC' ) || die;

/**
 * Repository for questionnaire answer data access.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 * phpcs:disable WordPress.DB.PreparedSQL.NotPrepared
 */
class QuestionnaireAnswerRepository {

	/**
	 * Get table name.
	 *
	 * @return string Table name.
	 */
	private function get_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_audience_questionnaire_answers';
	}

	/**
	 * Get answers for a submission.
	 *
	 * @param int $submission_id Submission ID.
	 * @return QuestionnaireAnswer[] Array of answers.
	 */
	public function get_by_submission( $submission_id ) {
		global $wpdb;

		$table_name = $this->get_table_name();

		$results = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE submission_id = %d ORDER BY display_order ASC',
				$table_name,
				$submission_id
			),
			ARRAY_A
		);

		return array_map(
			function ( $row ) {
				return new QuestionnaireAnswer( $row );
			},
			$results
		);
	}

	/**
	 * Save answers for a submission (atomic operation).
	 * Deletes existing answers and inserts new ones. On failure the previous
	 * answers are kept.
	 *
	 * @param int   $submission_id Submission ID.
	 * @param array $answers       Array of answer data arrays.
	 * @return bool Success.
	 */
	public function save_answers( $submission_id, $answers ) {
		global $wpdb;

		if ( false === $wpdb->query( 'START TRANSACTION' ) ) {
			return false;
		}

		if ( ! $this->replace_answers( $submission_id, $answers ) || false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		return true;
	}

	/**
	 * Replace the answers of a submission inside the caller's transaction.
	 *
	 * Never starts, commits or rolls back: on failure the caller must roll
	 * back, or the submission is left with part of its answers.
	 *
	 * @param int   $submission_id Submission ID.
	 * @param array $answers       Array of answer data arrays.
	 * @return bool Success.
	 */
	public function replace_answers( $submission_id, $answers ) {
		return $this->delete_by_submission( $submission_id )
			&& $this->insert_answers( $submission_id, $answers );
	}

	/**
	 * Insert the answers of a new submission inside the caller's transaction.
	 *
	 * A new submission has nothing to delete, and deleting anyway would lock
	 * the end of the index, where simultaneous submissions insert their own
	 * answers: they would deadlock.
	 *
	 * @param int   $submission_id Submission ID.
	 * @param array $answers       Array of answer data arrays.
	 * @return bool Success. On failure the caller must roll back.
	 */
	public function insert_answers( $submission_id, $answers ) {
		foreach ( $answers as $answer_data ) {
			$answer = new QuestionnaireAnswer();
			$answer->populate(
				array_merge(
					$answer_data,
					array( 'submission_id' => $submission_id )
				)
			);

			if ( ! $answer->save() ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Delete all answers for a submission.
	 *
	 * @param int $submission_id Submission ID.
	 * @return bool Success.
	 */
	public function delete_by_submission( $submission_id ) {
		global $wpdb;

		$table_name = $this->get_table_name();

		return $wpdb->delete(
			$table_name,
			array( 'submission_id' => $submission_id ),
			array( '%d' )
		) !== false;
	}

	/**
	 * Get answer counts grouped by question key and answer value.
	 *
	 * @param string   $question_key   Question key to aggregate.
	 * @param int|null $event_date_id  Optional event date ID filter.
	 * @param int|null $post_id        Optional post ID filter.
	 * @return array Array of ['answer_value' => count, ...].
	 */
	public function get_answer_counts_by_key( $question_key, $event_date_id = null, $post_id = null ) {
		global $wpdb;

		$answers_table     = $this->get_table_name();
		$submissions_table = $wpdb->prefix . 'fair_audience_questionnaire_submissions';

		$where  = array( 'a.question_key = %s' );
		$values = array( $answers_table, $submissions_table, $question_key );

		if ( null !== $event_date_id ) {
			$where[]  = 's.event_date_id = %d';
			$values[] = $event_date_id;
		}

		if ( null !== $post_id ) {
			$where[]  = 's.post_id = %d';
			$values[] = $post_id;
		}

		$sql = 'SELECT a.answer_value, COUNT(*) as count FROM %i a'
			. ' INNER JOIN %i s ON a.submission_id = s.id'
			. ' WHERE ' . implode( ' AND ', $where )
			. ' GROUP BY a.answer_value';

		$results = $wpdb->get_results(
			$wpdb->prepare( $sql, ...$values ),
			ARRAY_A
		);

		$counts = array();
		foreach ( $results as $row ) {
			$counts[ $row['answer_value'] ] = (int) $row['count'];
		}

		return $counts;
	}
}
