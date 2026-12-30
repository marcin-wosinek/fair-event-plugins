import { __, sprintf } from '@wordpress/i18n';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import { useState, useEffect } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	Card,
	CardBody,
	CardHeader,
	Spinner,
	Notice,
	Button,
	SelectControl,
} from '@wordpress/components';
import { submissionToMarkdown } from '../utils/submission-markdown.js';
import { formatDate } from '../utils/format-date.js';
import { respondentName } from '../utils/respondent-name.js';
import { sourceFormLabel } from '../utils/source-form.js';
import {
	formatSiteLocalDatetime,
	formatDateOnly,
} from 'fair-events-shared/src/dateTime.js';

/**
 * Which ticket a signup submission belongs to, and whether that link should
 * be checked.
 *
 * @param {Object} submission Submission from the REST response.
 * @return {string} Description
 */
export function ticketLinkDescription( submission ) {
	const { ticket, ticket_link: link } = submission;
	const label = ticket
		? sprintf(
				/* translators: 1: number of the ticket within its purchase, 2: short ticket reference */
				__( 'Ticket %1$d (%2$s)', 'fair-form' ),
				ticket.position,
				ticket.reference
			)
		: '';
	if ( link === 'inferred' ) {
		return sprintf(
			/* translators: %s: ticket label, e.g. "Ticket 1 (AE2671B5)" */
			__(
				'%s — attached automatically because the answers predate per-ticket answers. Check that they belong to this ticket.',
				'fair-form'
			),
			label
		);
	}
	if ( link === 'unresolved' ) {
		return __(
			'No ticket — these answers predate per-ticket answers and no matching ticket was found. Check which ticket they belong to.',
			'fair-form'
		);
	}
	if ( link === 'ticket_removed' ) {
		return __(
			'No ticket — the ticket these answers belonged to was removed. Check whether they still apply.',
			'fair-form'
		);
	}
	return label;
}

function SourcePage( { page } ) {
	if ( ! page ) {
		return __( 'No page', 'fair-form' );
	}
	if ( ! page.url ) {
		return page.label;
	}
	return (
		<a href={ page.url } target="_blank" rel="noopener noreferrer">
			{ page.label }
		</a>
	);
}

function AnswerDisplay( { answer } ) {
	const { question_type, answer_value, file_url } = answer;

	if ( question_type === 'file_upload' && file_url ) {
		return (
			<div>
				<a href={ file_url } target="_blank" rel="noopener noreferrer">
					{ answer.is_image ? (
						<img
							src={ file_url }
							alt={ answer.question_text }
							style={ {
								maxWidth: '100%',
								maxHeight: '200px',
								display: 'block',
								marginTop: '4px',
							} }
						/>
					) : (
						__( 'View file', 'fair-form' )
					) }
				</a>
			</div>
		);
	}

	if (
		question_type === 'url' &&
		answer_value &&
		/^https?:\/\//.test( answer_value )
	) {
		return (
			<div>
				<a
					href={ answer_value }
					target="_blank"
					rel="noopener noreferrer"
				>
					{ answer_value }
				</a>
			</div>
		);
	}

	if ( question_type === 'multiselect' && answer_value ) {
		try {
			const values = JSON.parse( answer_value );
			if ( Array.isArray( values ) ) {
				return <span>{ values.join( ', ' ) }</span>;
			}
		} catch {
			// Fall through to default.
		}
	}

	if ( question_type === 'checkbox' ) {
		return (
			<span>
				{ answer_value === '1'
					? __( 'Yes', 'fair-form' )
					: __( 'No', 'fair-form' ) }
			</span>
		);
	}

	if ( question_type === 'date' && answer_value ) {
		return <span>{ formatDateOnly( answer_value ) }</span>;
	}

	if ( question_type === 'datetime' && answer_value ) {
		return <span>{ formatSiteLocalDatetime( answer_value ) }</span>;
	}

	return <span>{ answer_value || '—' }</span>;
}

function EventField( { submission, onUpdate } ) {
	const [ isEditing, setIsEditing ] = useState( false );
	const [ eventDates, setEventDates ] = useState( [] );
	const [ selectedEventDateId, setSelectedEventDateId ] = useState(
		submission.event_date_id ? String( submission.event_date_id ) : ''
	);
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );

	const loadEventDates = () => {
		if ( eventDates.length > 0 ) {
			return;
		}
		apiFetch( {
			path: '/fair-form/v1/questionnaire-responses/grouped?by=event',
		} )
			.then( ( data ) => {
				setEventDates( data );
			} )
			.catch( ( err ) => {
				// eslint-disable-next-line no-console
				console.error( 'Error loading event dates:', err );
			} );
	};

	const handleEdit = () => {
		setSaveError( null );
		setIsEditing( true );
		loadEventDates();
	};

	const handleCancel = () => {
		setSaveError( null );
		setSelectedEventDateId(
			submission.event_date_id ? String( submission.event_date_id ) : ''
		);
		setIsEditing( false );
	};

	const handleSave = () => {
		if ( isSaving ) {
			return;
		}
		setSaveError( null );
		setIsSaving( true );
		apiFetch( {
			path: `/fair-form/v1/questionnaire-responses/${ submission.id }`,
			method: 'PUT',
			data: {
				event_date_id: selectedEventDateId
					? Number.parseInt( selectedEventDateId, 10 )
					: 0,
			},
		} )
			.then( ( updated ) => {
				onUpdate( updated );
				setIsEditing( false );
			} )
			.catch( ( err ) => {
				// Keep the editor open with the chosen value so the
				// organizer can retry or cancel.
				setSaveError(
					err?.message ||
						__(
							'The event could not be changed. Try again.',
							'fair-form'
						)
				);
			} )
			.finally( () => {
				setIsSaving( false );
			} );
	};

	const eventDateOptions = [
		{ label: __( '— None —', 'fair-form' ), value: '' },
		...eventDates
			.filter( ( ed ) => ed.event_date_id )
			.map( ( ed ) => ( {
				label: `${ decodeEntityText( ed.label ) } (${ ed.count })`,
				value: String( ed.event_date_id ),
			} ) ),
	];

	if ( ! isEditing ) {
		return (
			<td>
				{ decodeEntityText( submission.event_name ) || '—' }
				<Button
					variant="link"
					onClick={ handleEdit }
					style={ { marginLeft: '8px' } }
				>
					{ __( 'Edit', 'fair-form' ) }
				</Button>
			</td>
		);
	}

	return (
		<td>
			<div className="fair-form-submission-detail__event-edit">
				<SelectControl
					value={ selectedEventDateId }
					options={ eventDateOptions }
					onChange={ setSelectedEventDateId }
					__nextHasNoMarginBottom
				/>
				<Button
					variant="primary"
					onClick={ handleSave }
					isBusy={ isSaving }
					disabled={ isSaving }
				>
					{ __( 'Save', 'fair-form' ) }
				</Button>
				<Button
					variant="tertiary"
					onClick={ handleCancel }
					disabled={ isSaving }
				>
					{ __( 'Cancel', 'fair-form' ) }
				</Button>
			</div>
			{ saveError && (
				<Notice status="error" isDismissible={ false }>
					{ saveError }
				</Notice>
			) }
		</td>
	);
}

export default function SubmissionDetail() {
	const urlParams = new URLSearchParams( window.location.search );
	const submissionId = urlParams.get( 'submission_id' );

	const [ submission, setSubmission ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ error, setError ] = useState( null );
	const [ copyFeedback, setCopyFeedback ] = useState( null );

	const copyMarkdown = () => {
		if ( ! navigator.clipboard ) {
			setCopyFeedback( {
				status: 'error',
				message: __( 'Clipboard not available.', 'fair-form' ),
			} );
			return;
		}
		navigator.clipboard
			.writeText( submissionToMarkdown( submission ) )
			.then( () => {
				setCopyFeedback( {
					status: 'success',
					message: __(
						'Markdown copied to clipboard. Paste into Google Docs.',
						'fair-form'
					),
				} );
			} )
			.catch( () => {
				setCopyFeedback( {
					status: 'error',
					message: __( 'Failed to copy.', 'fair-form' ),
				} );
			} );
	};

	useEffect( () => {
		if ( ! submissionId ) {
			setIsLoading( false );
			setError( __( 'No submission ID provided.', 'fair-form' ) );
			return;
		}

		apiFetch( {
			path: `/fair-form/v1/questionnaire-responses/${ submissionId }`,
		} )
			.then( ( data ) => {
				setSubmission( data );
			} )
			.catch( () => {
				setError( __( 'Submission not found.', 'fair-form' ) );
			} )
			.finally( () => {
				setIsLoading( false );
			} );
	}, [ submissionId ] );

	if ( isLoading ) {
		return (
			<div
				className="wrap fair-form-submission-detail"
				style={ { textAlign: 'center' } }
			>
				<Spinner />
			</div>
		);
	}

	if ( error ) {
		return (
			<div className="wrap fair-form-submission-detail">
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			</div>
		);
	}

	if ( ! submission ) {
		return null;
	}

	return (
		<div className="wrap fair-form-submission-detail">
			<div className="fair-form-submission-detail__header">
				<h1>
					{ submission.source_form_title ||
						submission.title ||
						__( 'Form Submission', 'fair-form' ) }
				</h1>
				<Button variant="secondary" onClick={ copyMarkdown }>
					{ __( 'Copy markdown', 'fair-form' ) }
				</Button>
			</div>

			{ copyFeedback && (
				<Notice
					status={ copyFeedback.status }
					onRemove={ () => setCopyFeedback( null ) }
				>
					{ copyFeedback.message }
				</Notice>
			) }

			<Card style={ { marginBottom: '16px' } }>
				<CardHeader>
					<h2 style={ { margin: 0 } }>
						{ __( 'Submission Info', 'fair-form' ) }
					</h2>
				</CardHeader>
				<CardBody>
					<table
						className="widefat striped fair-form-submission-detail__info-table"
						style={ { border: 'none' } }
					>
						<tbody>
							<tr>
								<th>{ __( 'Form', 'fair-form' ) }</th>
								<td>{ sourceFormLabel( submission ) }</td>
							</tr>
							<tr>
								<th>{ __( 'Page', 'fair-form' ) }</th>
								<td>
									<SourcePage
										page={ submission.source_page }
									/>
								</td>
							</tr>
							<tr>
								<th>{ __( 'Submitted by', 'fair-form' ) }</th>
								<td>
									{ submission.participant_id ? (
										// TODO(phase-3): retarget to fair-form participant detail once it exists.
										<a
											href={ `admin.php?page=fair-audience-participant-detail&participant_id=${ submission.participant_id }` }
										>
											{ respondentName( submission ) }
										</a>
									) : (
										respondentName( submission )
									) }
								</td>
							</tr>
							<tr>
								<th>{ __( 'Email', 'fair-form' ) }</th>
								<td>{ submission.participant_email }</td>
							</tr>
							<tr>
								<th>{ __( 'Date', 'fair-form' ) }</th>
								<td>{ formatDate( submission.created_at ) }</td>
							</tr>
							<tr>
								<th>{ __( 'Event', 'fair-form' ) }</th>
								<EventField
									submission={ submission }
									onUpdate={ setSubmission }
								/>
							</tr>
							{ submission.ticket_link && (
								<tr>
									<th>{ __( 'Ticket', 'fair-form' ) }</th>
									<td>
										{ ticketLinkDescription( submission ) }
									</td>
								</tr>
							) }
						</tbody>
					</table>
				</CardBody>
			</Card>

			<Card>
				<CardHeader>
					<h2 style={ { margin: 0 } }>
						{ __( 'Answers', 'fair-form' ) }
					</h2>
				</CardHeader>
				<CardBody>
					{ submission.answers.length === 0 ? (
						<p>{ __( 'No answers recorded.', 'fair-form' ) }</p>
					) : (
						<table
							className="widefat striped fair-form-submission-detail__answers-table"
							style={ { border: 'none' } }
						>
							<thead>
								<tr>
									<th>{ __( 'Question', 'fair-form' ) }</th>
									<th>{ __( 'Answer', 'fair-form' ) }</th>
								</tr>
							</thead>
							<tbody>
								{ submission.answers.map( ( answer, index ) => (
									<tr key={ index }>
										<td>
											<strong>
												{ answer.question_text }
											</strong>
										</td>
										<td>
											<AnswerDisplay answer={ answer } />
										</td>
									</tr>
								) ) }
							</tbody>
						</table>
					) }
				</CardBody>
			</Card>
		</div>
	);
}
