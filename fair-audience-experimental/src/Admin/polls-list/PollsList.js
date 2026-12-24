import { __, sprintf } from '@wordpress/i18n';
import { useState, useEffect, useMemo, useRef } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews';
import { Card, CardBody, Notice, Spinner } from '@wordpress/components';

import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';

const EDIT_URL = 'admin.php?page=fair-audience-edit-poll';
const QUESTION_PREVIEW_LENGTH = 100;

const STATUS_LABELS = {
	draft: __( 'Draft', 'fair-audience-experimental' ),
	active: __( 'Active', 'fair-audience-experimental' ),
	closed: __( 'Closed', 'fair-audience-experimental' ),
};

const statusLabel = ( status ) => STATUS_LABELS[ status ] || status;

const questionPreview = ( question ) =>
	question.length > QUESTION_PREVIEW_LENGTH
		? question.substring( 0, QUESTION_PREVIEW_LENGTH ) + '...'
		: question;

// The list has no sorting, hiding or filtering.
const FIXED = {
	enableSorting: false,
	enableHiding: false,
	filterBy: false,
};

const FIELDS = [
	{
		...FIXED,
		id: 'title',
		label: __( 'Title', 'fair-audience-experimental' ),
		getValue: ( { item } ) => item.title,
		render: ( { item } ) => (
			<span data-poll-id={ item.id }>{ item.title }</span>
		),
	},
	{
		...FIXED,
		id: 'question',
		label: __( 'Question', 'fair-audience-experimental' ),
		getValue: ( { item } ) => item.question,
		render: ( { item } ) => questionPreview( item.question ),
	},
	{
		...FIXED,
		id: 'status',
		label: __( 'Status', 'fair-audience-experimental' ),
		getValue: ( { item } ) => statusLabel( item.status ),
		render: ( { item } ) => (
			<span
				className={ `fair-audience-polls__status is-${ item.status }` }
			>
				{ statusLabel( item.status ) }
			</span>
		),
	},
	{
		...FIXED,
		id: 'created_at',
		label: __( 'Created', 'fair-audience-experimental' ),
		getValue: ( { item } ) => item.created_at,
		render: ( { item } ) =>
			new Date( item.created_at ).toLocaleDateString(),
	},
];

const DEFAULT_LAYOUTS = {
	table: {},
};

// No `sort`, `page` or `perPage`: all polls are on one page in the order the
// server returns them, newest first.
const DEFAULT_VIEW = {
	type: 'table',
	filters: [],
	titleField: 'title',
	fields: [ 'question', 'status', 'created_at' ],
	layout: {
		enableMoving: false,
		styles: { question: { width: '40%' } },
	},
};

// DataViews identifies rows by string.
const getPollId = ( poll ) => String( poll.id );

export default function PollsList() {
	// `null` until the first successful load.
	const [ polls, setPolls ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const deletePoll = useConfirmAction();

	const latestRequest = useRef( 0 );
	const listRef = useRef( null );
	const addNewRef = useRef( null );
	// Where focus goes once the dialog is gone: a poll ID for that row's
	// Actions button, or 'add-new'.
	const focusAfterDialogRef = useRef( null );

	const pollCount = polls ? polls.length : 0;
	const paginationInfo = useMemo(
		() => ( { totalItems: pollCount, totalPages: 1 } ),
		[ pollCount ]
	);

	// Reports its own failures, so callers need not wait for it.
	const loadPolls = async () => {
		// Only the newest request counts: an overtaken one could bring back a
		// poll deleted in the meantime.
		const requestId = ++latestRequest.current;
		setIsLoading( true );
		setLoadError( null );

		try {
			const data = await apiFetch( { path: '/fair-audience/v1/polls' } );
			if ( requestId === latestRequest.current ) {
				setPolls( data );
				setIsLoading( false );
			}
		} catch ( err ) {
			if ( requestId === latestRequest.current ) {
				setLoadError(
					err.message ||
						__(
							'The polls could not be loaded.',
							'fair-audience-experimental'
						)
				);
				setIsLoading( false );
			}
		}
	};

	useEffect( () => {
		void loadPolls();
	}, [] );

	// The menu item that opened the dialog is gone when the dialog closes, so
	// the dialog can't hand focus back itself.
	const isDialogOpen = !! deletePoll.target;
	useEffect( () => {
		const target = focusAfterDialogRef.current;
		if ( isDialogOpen || target === null ) {
			return;
		}
		focusAfterDialogRef.current = null;
		const actionsButton = listRef.current
			?.querySelector( `[data-poll-id="${ target }"]` )
			?.closest( 'tr' )
			?.querySelector( 'button[aria-haspopup]' );
		( actionsButton || addNewRef.current )?.focus();
	}, [ isDialogOpen ] );

	const handleRetry = () => {
		// The retry button goes away with the error it belongs to.
		addNewRef.current?.focus();
		void loadPolls();
	};

	const handleDelete = () =>
		deletePoll.run(
			async ( poll ) => {
				await apiFetch( {
					path: `/fair-audience/v1/polls/${ poll.id }`,
					method: 'DELETE',
				} );
				focusAfterDialogRef.current = 'add-new';
				setNotice(
					sprintf(
						/* translators: %s: poll title */
						__(
							'Poll “%s” deleted.',
							'fair-audience-experimental'
						),
						poll.title
					)
				);
				// Drop the row at once, also when the refresh fails.
				setPolls( ( current ) =>
					current.filter( ( { id } ) => id !== poll.id )
				);
				void loadPolls();
			},
			__(
				'The poll could not be deleted. Try again.',
				'fair-audience-experimental'
			)
		);

	const openDelete = deletePoll.open;
	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit', 'fair-audience-experimental' ),
				isPrimary: true,
				callback: ( [ poll ] ) => {
					window.location.href = `${ EDIT_URL }&poll_id=${ poll.id }`;
				},
			},
			{
				id: 'delete',
				label: __( 'Delete', 'fair-audience-experimental' ),
				callback: ( [ poll ] ) => {
					focusAfterDialogRef.current = poll.id;
					setNotice( null );
					openDelete( poll );
				},
			},
		],
		// `openDelete` only calls state setters.
		[]
	);

	return (
		<div className="wrap fair-audience-polls">
			<h1 className="wp-heading-inline">
				{ __( 'Polls', 'fair-audience-experimental' ) }
			</h1>
			<a
				ref={ addNewRef }
				href={ EDIT_URL }
				className="page-title-action"
			>
				{ __( 'Add New', 'fair-audience-experimental' ) }
			</a>

			{ notice && (
				<Notice status="success" onRemove={ () => setNotice( null ) }>
					{ notice }
				</Notice>
			) }

			{ loadError && (
				<Notice
					status="error"
					isDismissible={ false }
					actions={ [
						{
							label: __(
								'Try again',
								'fair-audience-experimental'
							),
							onClick: handleRetry,
						},
					] }
				>
					{ loadError }
				</Notice>
			) }

			{ deletePoll.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: poll title */
						__( 'Delete poll — %s', 'fair-audience-experimental' ),
						deletePoll.target.title
					) }
					confirmLabel={ __(
						'Delete poll',
						'fair-audience-experimental'
					) }
					busyLabel={ __(
						'Deleting…',
						'fair-audience-experimental'
					) }
					isDestructive
					isBusy={ deletePoll.isBusy }
					error={ deletePoll.error }
					onConfirm={ handleDelete }
					onCancel={ deletePoll.close }
				>
					<p>{ deletePoll.target.question }</p>
					<p>
						{ __(
							'Invitation links already sent stop working, and its responses are no longer shown. This cannot be undone.',
							'fair-audience-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ ( polls || isLoading ) && (
				<Card style={ { marginTop: '20px' } }>
					<CardBody ref={ listRef }>
						{ ! polls && (
							<div role="status">
								<Spinner />
								{ __(
									'Loading polls…',
									'fair-audience-experimental'
								) }
							</div>
						) }
						{ polls && pollCount === 0 && (
							<p>
								{ __(
									'No polls found. Create your first poll to get started.',
									'fair-audience-experimental'
								) }
							</p>
						) }
						{ pollCount > 0 && (
							<DataViews
								data={ polls }
								fields={ FIELDS }
								view={ view }
								onChangeView={ setView }
								paginationInfo={ paginationInfo }
								defaultLayouts={ DEFAULT_LAYOUTS }
								actions={ actions }
								getItemId={ getPollId }
								isLoading={ isLoading }
							>
								<DataViews.Layout />
							</DataViews>
						) }
					</CardBody>
				</Card>
			) }
		</div>
	);
}
