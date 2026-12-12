/**
 * Review pages - verdict control (#2744)
 *
 * Approve and Reject toggle buttons with a visible Clear verdict action,
 * shared by the design feedback and production review pages. Renders only
 * from one feedback unit of the page model: the confirmed verdict, the
 * pending one while a save runs, and the save phase and error. A failed
 * save keeps the last confirmed verdict.
 *
 * @package FairEventsExperimental
 */

import { __, sprintf } from '@wordpress/i18n';
import { FAILED, SAVED, SAVING } from './model.js';

/**
 * @param {Object}   props           Props.
 * @param {string}   props.prefix    CSS block class, e.g. `fair-marketing-review`.
 * @param {string}   props.target    What the verdict is about, for the group label.
 * @param {Object}   props.feedback  Feedback unit from the page model.
 * @param {Object}   props.values    Stored value of each verdict: `{ approve, reject }`.
 * @param {Function} props.onSet     Called with the clicked stored value, or null to clear.
 * @return {JSX.Element} Verdict control.
 */
export default function Verdict( { prefix, target, feedback, values, onSet } ) {
	const saving = SAVING === feedback.reactionPhase;
	const shown = saving ? feedback.pendingReaction : feedback.reaction;
	const labels = {
		[ values.approve ]: __( 'Approve', 'fair-events-experimental' ),
		[ values.reject ]: __( 'Reject', 'fair-events-experimental' ),
	};

	return (
		<>
			<div
				className={ `${ prefix }__reactions` }
				role="group"
				aria-label={ sprintf(
					/* translators: %s: what is reviewed, e.g. "Poster" or "Revision 2" */
					__( 'Your verdict on %s', 'fair-events-experimental' ),
					target
				) }
			>
				{ [ values.approve, values.reject ].map( ( value ) => (
					<button
						key={ value }
						type="button"
						className={ `${ prefix }__reaction` }
						aria-pressed={ shown === value }
						disabled={ saving }
						onClick={ () => onSet( value ) }
					>
						{ labels[ value ] }
					</button>
				) ) }
				{ feedback.reaction && (
					<button
						type="button"
						className={ `${ prefix }__clear` }
						disabled={ saving }
						onClick={ () => onSet( null ) }
					>
						{ __( 'Clear verdict', 'fair-events-experimental' ) }
					</button>
				) }
			</div>
			{ SAVED === feedback.reactionPhase && (
				<p className={ `${ prefix }__status` } role="status">
					{ feedback.reaction
						? sprintf(
								/* translators: %s: verdict, "Approve" or "Reject" */
								__(
									'Verdict saved: %s.',
									'fair-events-experimental'
								),
								labels[ feedback.reaction ]
							)
						: __( 'Verdict cleared.', 'fair-events-experimental' ) }
				</p>
			) }
			{ FAILED === feedback.reactionPhase && (
				<p
					className={ `${ prefix }__status ${ prefix }__status--error` }
					role="alert"
				>
					{ feedback.reactionError }
				</p>
			) }
		</>
	);
}
