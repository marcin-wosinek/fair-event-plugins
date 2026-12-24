import { __, _n, sprintf } from '@wordpress/i18n';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import { useState, useEffect, useRef } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	TextControl,
	TextareaControl,
	SelectControl,
	Spinner,
	Notice,
} from '@wordpress/components';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import EmailSendResultNotice from '../components/EmailSendResultNotice.js';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const LIST_URL = 'admin.php?page=fair-audience-polls';

export default function EditPoll() {
	// Known from the start, so a poll that fails to load is never mistaken
	// for a new one.
	const [ pollId ] = useState( () =>
		new URLSearchParams( window.location.search ).get( 'poll_id' )
	);
	const [ isLoading, setIsLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ isSaving, setIsSaving ] = useState( false );
	const sendInvitations = useConfirmAction();
	const [ isGeneratingPDF, setIsGeneratingPDF ] = useState( false );
	const [ pdfError, setPdfError ] = useState( null );
	const [ statsWarning, setStatsWarning ] = useState( null );
	// Why the form could not be saved: a missing field or a failed request.
	const [ saveError, setSaveError ] = useState( null );
	const [ sendResult, setSendResult ] = useState( null );
	const [ events, setEvents ] = useState( [] );
	const [ pollStats, setPollStats ] = useState( null );
	const [ formData, setFormData ] = useState( {
		event_id: '',
		title: '',
		question: '',
		status: 'draft',
		options: [ { text: '', order: 0 } ],
	} );
	const headingRef = useRef( null );

	useEffect( () => {
		loadData();
	}, [] );

	const loadData = async () => {
		try {
			// Load events
			const eventsResponse = await apiFetch( {
				path: '/fair-audience/v1/events',
			} );
			setEvents( eventsResponse );

			// Load poll if editing
			if ( pollId ) {
				const pollResponse = await apiFetch( {
					path: `/fair-audience/v1/polls/${ pollId }`,
				} );
				setPollStats( pollResponse.stats );
				setFormData( {
					event_id: pollResponse.event_id.toString(),
					title: pollResponse.title,
					question: pollResponse.question,
					status: pollResponse.status,
					options: pollResponse.options.map( ( opt ) => ( {
						text: opt.text,
						order: opt.order,
					} ) ),
				} );
			}

			setIsLoading( false );
		} catch ( err ) {
			setLoadError(
				err?.message ||
					( pollId
						? __(
								'The poll could not be loaded.',
								'fair-audience-experimental'
							)
						: __(
								'The events could not be loaded.',
								'fair-audience-experimental'
							) )
			);
			setIsLoading( false );
		}
	};

	const handleRetryLoad = () => {
		// The retry button goes away with the error it belongs to.
		headingRef.current?.focus();
		setLoadError( null );
		setIsLoading( true );
		void loadData();
	};

	const handleAddOption = () => {
		setFormData( {
			...formData,
			options: [
				...formData.options,
				{ text: '', order: formData.options.length },
			],
		} );
	};

	const handleRemoveOption = ( index ) => {
		const newOptions = formData.options.filter( ( _, i ) => i !== index );
		// Re-index order
		newOptions.forEach( ( opt, i ) => {
			opt.order = i;
		} );
		setFormData( { ...formData, options: newOptions } );
	};

	const handleOptionChange = ( index, value ) => {
		const newOptions = [ ...formData.options ];
		newOptions[ index ].text = value;
		setFormData( { ...formData, options: newOptions } );
	};

	const handleMoveUp = ( index ) => {
		if ( index === 0 ) return;
		const newOptions = [ ...formData.options ];
		[ newOptions[ index - 1 ], newOptions[ index ] ] = [
			newOptions[ index ],
			newOptions[ index - 1 ],
		];
		// Re-index order
		newOptions.forEach( ( opt, i ) => {
			opt.order = i;
		} );
		setFormData( { ...formData, options: newOptions } );
	};

	const handleMoveDown = ( index ) => {
		if ( index === formData.options.length - 1 ) return;
		const newOptions = [ ...formData.options ];
		[ newOptions[ index ], newOptions[ index + 1 ] ] = [
			newOptions[ index + 1 ],
			newOptions[ index ],
		];
		// Re-index order
		newOptions.forEach( ( opt, i ) => {
			opt.order = i;
		} );
		setFormData( { ...formData, options: newOptions } );
	};

	const handleSubmit = async () => {
		setSaveError( null );
		// Validate
		if ( ! formData.event_id ) {
			setSaveError(
				__( 'Please select an event.', 'fair-audience-experimental' )
			);
			return;
		}
		if ( ! formData.title ) {
			setSaveError(
				__( 'Please enter a title.', 'fair-audience-experimental' )
			);
			return;
		}
		if ( ! formData.question ) {
			setSaveError(
				__( 'Please enter a question.', 'fair-audience-experimental' )
			);
			return;
		}
		if ( formData.options.length === 0 ) {
			setSaveError(
				__(
					'Please add at least one option.',
					'fair-audience-experimental'
				)
			);
			return;
		}
		// Check all options have text
		const emptyOptions = formData.options.some(
			( opt ) => ! opt.text.trim()
		);
		if ( emptyOptions ) {
			setSaveError(
				__(
					'Please fill in all option texts or remove empty options.',
					'fair-audience-experimental'
				)
			);
			return;
		}

		setIsSaving( true );

		try {
			const method = pollId ? 'PUT' : 'POST';
			const path = pollId
				? `/fair-audience/v1/polls/${ pollId }`
				: '/fair-audience/v1/polls';

			await apiFetch( {
				path,
				method,
				data: {
					event_id: Number.parseInt( formData.event_id ),
					title: formData.title,
					question: formData.question,
					status: formData.status,
					options: formData.options,
				},
			} );

			// Redirect back to polls list
			window.location.href = LIST_URL;
		} catch ( err ) {
			setSaveError(
				err?.message ||
					__(
						'The poll could not be saved. Your changes are still here: try again.',
						'fair-audience-experimental'
					)
			);
			setIsSaving( false );
		}
	};

	const handleSendInvitations = () =>
		sendInvitations.run(
			async () => {
				setStatsWarning( null );
				setSendResult( null );
				const response = await apiFetch( {
					path: `/fair-audience/v1/polls/${ pollId }/send-invitations`,
					method: 'POST',
				} );

				setSendResult( {
					sent_count: response.sent_count,
					failed: response.failed,
				} );

				// Refresh the statistics without reporting a failed refresh as
				// a failed send: the invitations already went out.
				apiFetch( { path: `/fair-audience/v1/polls/${ pollId }` } )
					.then( ( pollResponse ) =>
						setPollStats( pollResponse.stats )
					)
					.catch( () =>
						setStatsWarning(
							__(
								'Invitations were sent, but the statistics could not be refreshed. Reload the page to see them.',
								'fair-audience-experimental'
							)
						)
					);
			},
			__(
				'The invitations could not be sent. Some may already have gone out; check the statistics before trying again.',
				'fair-audience-experimental'
			)
		);

	const eventTitle = decodeEntityText(
		events.find(
			( event ) => event.event_id.toString() === formData.event_id
		)?.title
	);

	const handleGeneratePDF = async () => {
		setIsGeneratingPDF( true );
		setPdfError( null );

		try {
			// Fetch poll results
			const resultsData = await apiFetch( {
				path: `/fair-audience/v1/polls/${ pollId }/results`,
			} );

			// Create PDF
			const doc = new jsPDF( 'landscape' );

			// Add title
			doc.setFontSize( 16 );
			doc.text( resultsData.poll.title, 14, 15 );
			doc.setFontSize( 12 );
			doc.text( resultsData.poll.question, 14, 22 );

			// Prepare table headers
			const headers = [
				__( 'Name', 'fair-audience-experimental' ),
				__( 'Surname', 'fair-audience-experimental' ),
			];

			// Add option names as columns
			resultsData.options.forEach( ( option ) => {
				headers.push( option.text );
			} );

			// Add Comments column at the end
			headers.push( __( 'Comments', 'fair-audience-experimental' ) );

			// Prepare table data
			const rows = resultsData.participants.map( ( participant ) => {
				const row = [ participant.name, participant.surname ];

				// Add checkmarks for selected options
				resultsData.options.forEach( ( option ) => {
					const isSelected = participant.selected_options.includes(
						option.id
					);
					row.push(
						isSelected
							? __( 'Yes', 'fair-audience-experimental' )
							: ''
					);
				} );

				// Add empty Comments column
				row.push( '' );

				return row;
			} );

			// Build columnStyles with auto width for all columns except Comments
			const columnStyles = {};
			const totalColumns = headers.length;
			const commentsColumnIndex = totalColumns - 1;

			// Set all columns (except Comments) to auto width
			for ( let i = 0; i < commentsColumnIndex; i++ ) {
				columnStyles[ i ] = { cellWidth: 'auto' };
			}

			// Generate table
			autoTable( doc, {
				head: [ headers ],
				body: rows,
				startY: 30,
				theme: 'grid',
				styles: {
					fontSize: 10,
					cellPadding: 3,
				},
				headStyles: {
					fillColor: [ 0, 115, 170 ],
					fontStyle: 'bold',
				},
				columnStyles: columnStyles,
			} );

			// Save PDF
			const filename = `poll-results-${
				resultsData.poll.id
			}-${ Date.now() }.pdf`;
			doc.save( filename );
		} catch ( err ) {
			setPdfError(
				err?.message ||
					__(
						'The results PDF could not be created. Try again.',
						'fair-audience-experimental'
					)
			);
		} finally {
			setIsGeneratingPDF( false );
		}
	};

	const heading = (
		<h1 ref={ headingRef } tabIndex={ -1 }>
			{ pollId
				? __( 'Edit Poll', 'fair-audience-experimental' )
				: __( 'Add New Poll', 'fair-audience-experimental' ) }
		</h1>
	);

	if ( isLoading || loadError ) {
		return (
			<div className="wrap">
				{ heading }
				{ loadError ? (
					<Notice
						status="error"
						isDismissible={ false }
						actions={ [
							{
								label: __(
									'Try again',
									'fair-audience-experimental'
								),
								onClick: handleRetryLoad,
							},
							{
								label: __(
									'Back to polls',
									'fair-audience-experimental'
								),
								url: LIST_URL,
							},
						] }
					>
						{ loadError }
					</Notice>
				) : (
					<Spinner />
				) }
			</div>
		);
	}

	return (
		<div className="wrap">
			{ heading }

			<EmailSendResultNotice
				result={ sendResult }
				onDismiss={ () => setSendResult( null ) }
			/>

			{ statsWarning && (
				<Notice
					status="warning"
					onRemove={ () => setStatsWarning( null ) }
				>
					{ statsWarning }
				</Notice>
			) }

			{ sendInvitations.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: poll title */
						__(
							'Send poll invitations — %s',
							'fair-audience-experimental'
						),
						formData.title
					) }
					confirmLabel={ __(
						'Send invitations',
						'fair-audience-experimental'
					) }
					busyLabel={ __( 'Sending…', 'fair-audience-experimental' ) }
					isBusy={ sendInvitations.isBusy }
					error={ sendInvitations.error }
					onConfirm={ handleSendInvitations }
					onCancel={ sendInvitations.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: event title */
							__(
								'An invitation email goes to every participant of %s who has not answered this poll yet, including those who already received one.',
								'fair-audience-experimental'
							),
							eventTitle
						) }
					</p>
					{ pollStats && (
						<p>
							{ sprintf(
								/* translators: %d: number of participants who answered */
								_n(
									'%d participant has already answered and is skipped.',
									'%d participants have already answered and are skipped.',
									pollStats.responded,
									'fair-audience-experimental'
								),
								pollStats.responded
							) }
						</p>
					) }
					<p>
						{ __(
							'Sent emails cannot be recalled. Unsaved changes on this page are not saved and not used in the email.',
							'fair-audience-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ pollId && pollStats && (
				<div
					style={ {
						marginTop: '20px',
						backgroundColor: '#ffffff',
						border: '1px solid #ddd',
						borderRadius: '4px',
						padding: '20px',
						boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
					} }
				>
					<h3 style={ { marginTop: 0 } }>
						{ __(
							'Poll Statistics',
							'fair-audience-experimental'
						) }
					</h3>
					<div
						style={ {
							display: 'grid',
							gridTemplateColumns: 'repeat(3, 1fr)',
							gap: '20px',
						} }
					>
						<div
							style={ {
								padding: '15px',
								backgroundColor: '#f0f0f0',
								borderRadius: '4px',
								textAlign: 'center',
							} }
						>
							<div
								style={ {
									fontSize: '32px',
									fontWeight: 'bold',
									color: '#0073aa',
								} }
							>
								{ pollStats.responded }
							</div>
							<div style={ { fontSize: '14px', color: '#666' } }>
								{ __(
									'Answered',
									'fair-audience-experimental'
								) }
							</div>
						</div>
						<div
							style={ {
								padding: '15px',
								backgroundColor: '#f0f0f0',
								borderRadius: '4px',
								textAlign: 'center',
							} }
						>
							<div
								style={ {
									fontSize: '32px',
									fontWeight: 'bold',
									color: '#46b450',
								} }
							>
								{ pollStats.sent }
							</div>
							<div style={ { fontSize: '14px', color: '#666' } }>
								{ __(
									'Received Email',
									'fair-audience-experimental'
								) }
							</div>
						</div>
						<div
							style={ {
								padding: '15px',
								backgroundColor: '#f0f0f0',
								borderRadius: '4px',
								textAlign: 'center',
							} }
						>
							<div
								style={ {
									fontSize: '32px',
									fontWeight: 'bold',
									color: '#dc3232',
								} }
							>
								{ pollStats.not_sent }
							</div>
							<div style={ { fontSize: '14px', color: '#666' } }>
								{ __(
									'Did Not Receive Email',
									'fair-audience-experimental'
								) }
							</div>
						</div>
					</div>
				</div>
			) }

			{ pollId && (
				<div style={ { marginTop: '20px' } }>
					<Button
						isPrimary
						onClick={ () => sendInvitations.open( { pollId } ) }
						disabled={ sendInvitations.isBusy || isSaving }
					>
						{ __(
							'Send Poll Invitations',
							'fair-audience-experimental'
						) }
					</Button>{ ' ' }
					<Button
						isSecondary
						onClick={ handleGeneratePDF }
						disabled={ isGeneratingPDF || isSaving }
					>
						{ isGeneratingPDF
							? __(
									'Generating PDF...',
									'fair-audience-experimental'
								)
							: __(
									'Download Results PDF',
									'fair-audience-experimental'
								) }
					</Button>
					<p className="description" style={ { marginTop: '10px' } }>
						{ __(
							'Send this poll to all event participants who have not yet responded. Participants who have already answered will be skipped.',
							'fair-audience-experimental'
						) }
					</p>
					{ pdfError && (
						<Notice status="error" isDismissible={ false }>
							{ pdfError }
						</Notice>
					) }
				</div>
			) }

			<div
				style={ {
					marginTop: '20px',
					backgroundColor: '#ffffff',
					border: '1px solid #ddd',
					borderRadius: '4px',
					padding: '20px',
					boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
				} }
			>
				<SelectControl
					label={ __( 'Event', 'fair-audience-experimental' ) }
					value={ formData.event_id }
					onChange={ ( value ) =>
						setFormData( { ...formData, event_id: value } )
					}
					options={ [
						{
							label: __(
								'Select an event...',
								'fair-audience-experimental'
							),
							value: '',
						},
						...events.map( ( event ) => ( {
							label: sprintf(
								/* translators: %1$s: event title, %2$d: number of participants */
								__(
									'%1$s (%2$d participants)',
									'fair-audience-experimental'
								),
								decodeEntityText( event.title ),
								event.participant_counts.signed_up || 0
							),
							value: event.event_id.toString(),
						} ) ),
					] }
					disabled={ !! pollId }
				/>

				<TextControl
					label={ __(
						'Poll Title (Internal)',
						'fair-audience-experimental'
					) }
					value={ formData.title }
					onChange={ ( value ) =>
						setFormData( { ...formData, title: value } )
					}
					help={ __(
						'Internal reference for this poll.',
						'fair-audience-experimental'
					) }
				/>

				<TextareaControl
					label={ __( 'Question', 'fair-audience-experimental' ) }
					value={ formData.question }
					onChange={ ( value ) =>
						setFormData( { ...formData, question: value } )
					}
					help={ __(
						'The question shown to participants.',
						'fair-audience-experimental'
					) }
					rows={ 3 }
				/>

				<h3>{ __( 'Options', 'fair-audience-experimental' ) }</h3>
				<p>
					{ __(
						'Add the multiple-choice options for participants to select from.',
						'fair-audience-experimental'
					) }
				</p>

				{ formData.options.map( ( option, index ) => (
					<div
						key={ index }
						style={ {
							display: 'flex',
							gap: '10px',
							marginBottom: '10px',
							alignItems: 'flex-start',
						} }
					>
						<div style={ { flex: 1 } }>
							<TextControl
								value={ option.text }
								onChange={ ( value ) =>
									handleOptionChange( index, value )
								}
								placeholder={ sprintf(
									/* translators: %d: option number (1, 2, 3, etc.) */
									__(
										'Option %d',
										'fair-audience-experimental'
									),
									index + 1
								) }
							/>
						</div>
						<div
							style={ {
								display: 'flex',
								gap: '5px',
								paddingTop: '3px',
							} }
						>
							<Button
								icon="arrow-up-alt2"
								onClick={ () => handleMoveUp( index ) }
								disabled={ index === 0 }
								label={ __(
									'Move up',
									'fair-audience-experimental'
								) }
							/>
							<Button
								icon="arrow-down-alt2"
								onClick={ () => handleMoveDown( index ) }
								disabled={
									index === formData.options.length - 1
								}
								label={ __(
									'Move down',
									'fair-audience-experimental'
								) }
							/>
							<Button
								icon="trash"
								onClick={ () => handleRemoveOption( index ) }
								disabled={ formData.options.length === 1 }
								label={ __(
									'Remove',
									'fair-audience-experimental'
								) }
								style={ { color: '#b32d2e' } }
							/>
						</div>
					</div>
				) ) }

				<Button isSecondary onClick={ handleAddOption }>
					{ __( 'Add Option', 'fair-audience-experimental' ) }
				</Button>

				<div style={ { marginTop: '20px' } }>
					<SelectControl
						label={ __( 'Status', 'fair-audience-experimental' ) }
						value={ formData.status }
						onChange={ ( value ) =>
							setFormData( { ...formData, status: value } )
						}
						options={ [
							{
								label: __(
									'Draft',
									'fair-audience-experimental'
								),
								value: 'draft',
							},
							{
								label: __(
									'Active',
									'fair-audience-experimental'
								),
								value: 'active',
							},
							{
								label: __(
									'Closed',
									'fair-audience-experimental'
								),
								value: 'closed',
							},
						] }
						help={ __(
							'Active polls can receive responses. Closed polls do not accept new responses.',
							'fair-audience-experimental'
						) }
					/>
				</div>
			</div>

			{ saveError && (
				<Notice status="error" isDismissible={ false }>
					{ saveError }
				</Notice>
			) }

			<div style={ { marginTop: '20px' } }>
				<Button
					isPrimary
					onClick={ handleSubmit }
					disabled={ isSaving }
				>
					{ isSaving
						? __( 'Saving...', 'fair-audience-experimental' )
						: pollId
							? __( 'Update Poll', 'fair-audience-experimental' )
							: __(
									'Create Poll',
									'fair-audience-experimental'
								) }
				</Button>{ ' ' }
				<Button isSecondary href={ LIST_URL } disabled={ isSaving }>
					{ __( 'Cancel', 'fair-audience-experimental' ) }
				</Button>
			</div>
		</div>
	);
}
