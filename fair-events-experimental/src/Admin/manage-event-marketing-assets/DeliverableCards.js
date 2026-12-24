/**
 * Marketing tab - deliverable cards (#2733)
 *
 * A Production card shows a deliverable's alternatives with their latest
 * revisions and feedback, and the actions on its work. A Ready to publish
 * card shows the approved version: its fixed media, text and days, who
 * approved it and when, and a link back to its source and review history.
 *
 * @package FairEventsExperimental
 */

import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	Panel,
	PanelBody,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { when } from '../components/ReviewRequestsCard.js';
import {
	RecordedVersion,
	placeText,
} from '../components/PublicationRecords.js';
import {
	DaysView,
	HistoryView,
	MediaView,
	RevisionView,
	TextView,
	alternativeName,
	kindName,
} from './WorkflowViews.js';
import { latestRevision, newerRevisions } from './workflowModel.js';

/**
 * Anchor ID of a deliverable's Production card.
 *
 * @param {number} id Deliverable ID.
 * @return {string} ID.
 */
export const productionAnchor = ( id ) => `fair-events-deliverable-${ id }`;

/**
 * Anchor ID of a deliverable's Ready to publish card.
 *
 * @param {number} id Deliverable ID.
 * @return {string} ID.
 */
export const readyAnchor = ( id ) => `fair-events-ready-${ id }`;

/**
 * Name, kind, format, links and badges of a deliverable.
 *
 * @param {Object} props             Props.
 * @param {Object} props.deliverable Deliverable.
 * @param {Object} props.options     Marketing options.
 * @param {string} props.headingId   Heading ID.
 * @return {JSX.Element} Header.
 */
function DeliverableHeader( { deliverable, options, headingId } ) {
	const scheduleItem = ( options.schedule?.items || [] ).find(
		( item ) => item.id === deliverable.schedule_item_id
	);
	return (
		<div className="fair-events-marketing-card-header">
			<h3 id={ headingId }>{ deliverable.label }</h3>
			<p className="fair-events-marketing-hint">
				{ [
					kindName( deliverable.kind ),
					deliverable.format &&
						sprintf(
							/* translators: %s: format name, such as "instagram-story" */
							__( 'Format: %s', 'fair-events-experimental' ),
							deliverable.format
						),
					scheduleItem &&
						sprintf(
							/* translators: %s: schedule item title */
							__( 'Promotes: %s', 'fair-events-experimental' ),
							scheduleItem.title
						),
					deliverable.members?.length > 0 &&
						sprintf(
							/* translators: %s: comma-separated team member names */
							__( 'Team: %s', 'fair-events-experimental' ),
							deliverable.members
								.map( ( member ) => member.name )
								.join( ', ' )
						),
				]
					.filter( Boolean )
					.join( ' · ' ) }
			</p>
		</div>
	);
}

/**
 * A deliverable in Production.
 *
 * @param {Object}   props                 Props.
 * @param {Object}   props.deliverable     Deliverable.
 * @param {Object}   props.options         Marketing options.
 * @param {boolean}  props.actionsDisabled Whether an editor is open elsewhere.
 * @param {Function} props.onRevise        Receives an alternative.
 * @param {Function} props.onAlternative   Adds an alternative.
 * @param {Function} props.onPublish       Opens the publish dialog.
 * @param {Function} props.onDetails       Opens the details editor.
 * @param {Function} props.onDelete        Asks to delete.
 * @return {JSX.Element} Card.
 */
export function ProductionCard( {
	deliverable,
	options,
	actionsDisabled,
	onRevise,
	onAlternative,
	onPublish,
	onDetails,
	onDelete,
} ) {
	const headingId = `${ productionAnchor( deliverable.id ) }-title`;
	const published = !! deliverable.publication;
	return (
		<Card
			id={ productionAnchor( deliverable.id ) }
			className="fair-events-workflow-card"
			aria-labelledby={ headingId }
			role="region"
		>
			<CardHeader>
				<DeliverableHeader
					deliverable={ deliverable }
					options={ options }
					headingId={ headingId }
				/>
			</CardHeader>
			<CardBody>
				<VStack spacing={ 4 }>
					{ published && (
						<Notice status="info" isDismissible={ false }>
							{ sprintf(
								/* translators: %d: approved revision number */
								__(
									'Revision %d is approved and stays in Ready to publish until you update it. The work below was saved after that approval.',
									'fair-events-experimental'
								),
								deliverable.publication.source.number || 0
							) }{ ' ' }
							<a href={ `#${ readyAnchor( deliverable.id ) }` }>
								{ __(
									'See the approved version',
									'fair-events-experimental'
								) }
							</a>
						</Notice>
					) }
					{ deliverable.alternatives.map( ( alternative, index ) => {
						const latest = latestRevision( alternative );
						const name = alternativeName( alternative, index );
						return (
							<section
								key={ alternative.id }
								className="fair-events-workflow-alternative"
								aria-label={ name }
							>
								{ latest && (
									<RevisionView
										kind={ deliverable.kind }
										revision={ latest }
										title={ sprintf(
											/* translators: 1: alternative name, 2: revision number */
											__(
												'%1$s – revision %2$d (latest)',
												'fair-events-experimental'
											),
											name,
											latest.number
										) }
									/>
								) }
								<div className="fair-events-marketing-buttons">
									<Button
										variant="secondary"
										onClick={ () =>
											onRevise( alternative )
										}
										disabled={ actionsDisabled }
										accessibleWhenDisabled
										label={ sprintf(
											/* translators: %s: alternative name */
											__(
												'New revision of %s',
												'fair-events-experimental'
											),
											name
										) }
									>
										{ __(
											'New revision',
											'fair-events-experimental'
										) }
									</Button>
								</div>
								{ alternative.revisions.length > 1 && (
									<HistoryView
										deliverable={ {
											...deliverable,
											alternatives: [ alternative ],
										} }
										skip={ latest?.id }
										summary={ sprintf(
											/* translators: %d: number of earlier revisions */
											__(
												'Earlier revisions (%d)',
												'fair-events-experimental'
											),
											alternative.revisions.length - 1
										) }
									/>
								) }
							</section>
						);
					} ) }
					<div className="fair-events-marketing-buttons">
						<Button
							variant="primary"
							onClick={ onPublish }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ published
								? __(
										'Update Ready to publish item',
										'fair-events-experimental'
									)
								: __(
										'Move to Ready to publish',
										'fair-events-experimental'
									) }
						</Button>
						<Button
							variant="secondary"
							onClick={ onAlternative }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __(
								'Add alternative',
								'fair-events-experimental'
							) }
						</Button>
						<Button
							variant="tertiary"
							onClick={ onDetails }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __( 'Edit details', 'fair-events-experimental' ) }
						</Button>
						{ ! published && (
							<Button
								variant="tertiary"
								isDestructive
								onClick={ onDelete }
								disabled={ actionsDisabled }
								accessibleWhenDisabled
							>
								{ __( 'Delete', 'fair-events-experimental' ) }
							</Button>
						) }
					</div>
				</VStack>
			</CardBody>
		</Card>
	);
}

/**
 * Who approved the item and when, or that it was imported without one.
 *
 * @param {Object} publication Publication.
 * @param {Object} deliverable Deliverable.
 * @return {string} Text.
 */
const approvalText = ( publication, deliverable ) => {
	// Imported from an occasion's earlier asset editor (#2745).
	if (
		publication.legacy_import &&
		'occasion' === deliverable?.legacy?.source
	) {
		return __(
			'Imported from the occasion’s earlier asset editor, where no approval was recorded.',
			'fair-events-experimental'
		);
	}
	if ( publication.legacy_import ) {
		return __(
			'Imported from the earlier Marketing tab, where no approval was recorded.',
			'fair-events-experimental'
		);
	}
	return publication.approved_by
		? sprintf(
				/* translators: 1: person's name, 2: date and time */
				__( 'Approved by %1$s on %2$s', 'fair-events-experimental' ),
				publication.approved_by.name,
				when( publication.approved_at )
			)
		: sprintf(
				/* translators: %s: date and time */
				__( 'Approved on %s', 'fair-events-experimental' ),
				when( publication.approved_at )
			);
};

/**
 * Whether the approved version was published (#2746), in words: on which
 * channels, or that it was not yet.
 *
 * @param {Object[]} records Publication records, latest first.
 * @return {string} Text.
 */
const publishedText = ( records ) => {
	const current = records.filter( ( record ) => record.current );
	if ( current.length ) {
		return sprintf(
			/* translators: %s: channels and dates, e.g. "Instagram story on Dec 19, 2026, WhatsApp Status on Dec 20, 2026" */
			__( 'Published: %s', 'fair-events-experimental' ),
			current.map( placeText ).join( ', ' )
		);
	}
	return records.length
		? __(
				'This version is not published yet. An earlier version was.',
				'fair-events-experimental'
			)
		: __( 'Not published yet', 'fair-events-experimental' );
};

/**
 * Every publication record of an item, with the version each one kept.
 *
 * @param {Object}   props           Props.
 * @param {Object[]} props.records   Records, latest first.
 * @param {boolean}  props.disabled  Whether an editor is open elsewhere.
 * @param {Function} props.onCorrect Receives a record to correct.
 * @param {Function} props.onRemove  Receives a record to remove.
 * @return {JSX.Element|null} History.
 */
function PublicationRecords( { records, disabled, onCorrect, onRemove } ) {
	if ( ! records.length ) {
		return null;
	}
	return (
		<Panel className="fair-events-workflow-history">
			<PanelBody
				title={ sprintf(
					/* translators: %d: number of publication records */
					__( 'Publications (%d)', 'fair-events-experimental' ),
					records.length
				) }
				initialOpen={ false }
			>
				<ul className="fair-events-publication-records">
					{ records.map( ( record ) => (
						<li key={ record.id }>
							<p>
								<strong>{ placeText( record ) }</strong>
								{ ' · ' }
								{ sprintf(
									/* translators: 1: person's name, 2: revision number */
									__(
										'by %1$s, revision %2$d',
										'fair-events-experimental'
									),
									record.published_by,
									record.revision.number
								) }
								{ record.url && (
									<>
										{ ' · ' }
										<a
											href={ record.url }
											target="_blank"
											rel="noopener noreferrer"
										>
											{ __(
												'Open post',
												'fair-events-experimental'
											) }
										</a>
									</>
								) }
							</p>
							{ record.task && (
								<p className="fair-events-marketing-hint">
									{ sprintf(
										/* translators: %s: task title */
										__(
											'Recorded from the task “%s”',
											'fair-events-experimental'
										),
										record.task.title
									) }
								</p>
							) }
							{ ! record.current && (
								<>
									<p className="fair-events-marketing-hint">
										{ __(
											'An earlier version, as it was published:',
											'fair-events-experimental'
										) }
									</p>
									<RecordedVersion record={ record } />
								</>
							) }
							<div className="fair-events-marketing-buttons">
								<Button
									variant="link"
									onClick={ () => onCorrect( record ) }
									disabled={ disabled }
									aria-label={ sprintf(
										/* translators: %s: channel and date, e.g. "Instagram story on Dec 19, 2026" */
										__(
											'Correct: %s',
											'fair-events-experimental'
										),
										placeText( record )
									) }
								>
									{ __(
										'Correct',
										'fair-events-experimental'
									) }
								</Button>
								<Button
									variant="link"
									isDestructive
									onClick={ () => onRemove( record ) }
									disabled={ disabled }
									aria-label={ sprintf(
										/* translators: %s: channel and date, e.g. "Instagram story on Dec 19, 2026" */
										__(
											'Remove: %s',
											'fair-events-experimental'
										),
										placeText( record )
									) }
								>
									{ __(
										'Remove',
										'fair-events-experimental'
									) }
								</Button>
							</div>
						</li>
					) ) }
				</ul>
			</PanelBody>
		</Panel>
	);
}

/**
 * A deliverable's approved version.
 *
 * @param {Object}   props                 Props.
 * @param {Object}   props.deliverable     Deliverable with a publication.
 * @param {Object}   props.options         Marketing options.
 * @param {boolean}  props.actionsDisabled Whether an editor is open elsewhere.
 * @param {Function} props.onUpdate        Opens the publish dialog on the newest revision.
 * @param {Function} props.onEdit          Opens the publish dialog on the approved revision.
 * @param {Function} [props.onEditMedia]   Opens the media editor; omitted where media cannot be edited here.
 * @param {Function} props.onDetails       Opens the details editor.
 * @param {Function} props.onRevise        Opens a new revision of an alternative, when nothing is in Production.
 * @param {Function} props.onAlternative   Opens a new alternative, when nothing is in Production.
 * @param {Function} props.onRecord        Opens the dialog recording a publication.
 * @param {Function} props.onCorrect       Receives a publication record to correct.
 * @param {Function} props.onRemove        Receives a publication record to remove.
 * @return {JSX.Element} Card.
 */
export function ReadyCard( {
	deliverable,
	options,
	actionsDisabled,
	onUpdate,
	onEdit,
	onEditMedia,
	onDetails,
	onRevise,
	onAlternative,
	onRecord,
	onCorrect,
	onRemove,
} ) {
	const records = deliverable.publication_records || [];
	const published = records.some( ( record ) => record.current );
	const publication = deliverable.publication;
	const headingId = `${ readyAnchor( deliverable.id ) }-title`;
	const newer = newerRevisions( deliverable );
	const sourceIndex = deliverable.alternatives.findIndex(
		( alternative ) => alternative.id === publication.source.alternative_id
	);
	// With nothing in Production, new work starts here; otherwise from
	// the deliverable's Production card.
	const startsWork = ! deliverable.phases?.production && sourceIndex >= 0;
	return (
		<Card
			id={ readyAnchor( deliverable.id ) }
			className="fair-events-workflow-card is-ready"
			aria-labelledby={ headingId }
			role="region"
		>
			<CardHeader>
				<DeliverableHeader
					deliverable={ deliverable }
					options={ options }
					headingId={ headingId }
				/>
			</CardHeader>
			<CardBody>
				<VStack spacing={ 3 }>
					<p
						className={ `fair-events-publication-status ${
							published ? 'is-published' : ''
						}` }
					>
						{ publishedText( records ) }
					</p>
					<MediaView
						kind={ deliverable.kind }
						media={ publication.media }
					/>
					<TextView
						text={ publication.text }
						format={ publication.text_format }
					/>
					<DaysView
						from={ publication.use_from }
						to={ publication.use_to }
					/>
					<p className="fair-events-marketing-hint">
						{ approvalText( publication, deliverable ) }
					</p>
					<p className="fair-events-marketing-hint">
						{ sourceIndex >= 0
							? sprintf(
									/* translators: 1: alternative name, 2: revision number */
									__(
										'From %1$s, revision %2$d.',
										'fair-events-experimental'
									),
									alternativeName(
										deliverable.alternatives[ sourceIndex ],
										sourceIndex
									),
									publication.source.number
								)
							: __(
									'Its source revision is no longer available.',
									'fair-events-experimental'
								) }
					</p>
					{ newer.length > 0 && (
						<Notice status="warning" isDismissible={ false }>
							{ sprintf(
								/* translators: %d: number of newer revisions */
								_n(
									'%d newer revision was saved after this approval. This item keeps the approved version until you update it.',
									'%d newer revisions were saved after this approval. This item keeps the approved version until you update it.',
									newer.length,
									'fair-events-experimental'
								),
								newer.length
							) }{ ' ' }
							<a
								href={ `#${ productionAnchor( deliverable.id ) }` }
							>
								{ __(
									'See the work in Production',
									'fair-events-experimental'
								) }
							</a>
						</Notice>
					) }
					<PublicationRecords
						records={ records }
						disabled={ actionsDisabled }
						onCorrect={ onCorrect }
						onRemove={ onRemove }
					/>
					<HistoryView
						deliverable={ deliverable }
						summary={ __(
							'Source and review history',
							'fair-events-experimental'
						) }
					/>
					<div className="fair-events-marketing-buttons">
						{ newer.length > 0 && (
							<Button
								variant="primary"
								onClick={ onUpdate }
								disabled={ actionsDisabled }
								accessibleWhenDisabled
							>
								{ __(
									'Update from a newer revision',
									'fair-events-experimental'
								) }
							</Button>
						) }
						<Button
							variant={
								published || newer.length
									? 'secondary'
									: 'primary'
							}
							onClick={ onRecord }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __(
								'Record publication',
								'fair-events-experimental'
							) }
						</Button>
						<Button
							variant="secondary"
							onClick={ onEdit }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __(
								'Edit text and dates',
								'fair-events-experimental'
							) }
						</Button>
						{ onEditMedia && sourceIndex >= 0 && (
							<Button
								variant="secondary"
								onClick={ onEditMedia }
								disabled={ actionsDisabled }
								accessibleWhenDisabled
							>
								{ __(
									'Edit media',
									'fair-events-experimental'
								) }
							</Button>
						) }
						{ startsWork && (
							<Button
								variant="secondary"
								onClick={ () =>
									onRevise(
										deliverable.alternatives[ sourceIndex ]
									)
								}
								disabled={ actionsDisabled }
								accessibleWhenDisabled
							>
								{ __(
									'New revision',
									'fair-events-experimental'
								) }
							</Button>
						) }
						{ startsWork && (
							<Button
								variant="secondary"
								onClick={ onAlternative }
								disabled={ actionsDisabled }
								accessibleWhenDisabled
							>
								{ __(
									'Add alternative',
									'fair-events-experimental'
								) }
							</Button>
						) }
						<Button
							variant="tertiary"
							onClick={ onDetails }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __( 'Edit details', 'fair-events-experimental' ) }
						</Button>
					</div>
				</VStack>
			</CardBody>
		</Card>
	);
}
