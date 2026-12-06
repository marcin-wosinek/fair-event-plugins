/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { Button, Card, CardBody, CardHeader } from '@wordpress/components';

/**
 * Internal dependencies
 */
import CopyUrlButton from '../components/CopyUrlButton.js';
import { summaryProblem } from '../whatsapp-reminders/model.js';

const NOTE_ID = 'fair-whatsapp-feed-summary-unavailable';

/**
 * A feed's copy-and-paste weekly summary: a button that opens it and one
 * that copies its link, or why it is unavailable and where to fix that.
 *
 * The summary needs no WhatsApp connection and no reminder: opening or
 * copying sends nothing.
 *
 * @param {Object}      props
 * @param {Object}      props.feed       Feed from the API, with `summary`.
 * @param {string|null} props.sourcesUrl Event Feeds page, when available.
 * @return {JSX.Element} The panel.
 */
export default function SummaryPanel( { feed, sourcesUrl } ) {
	const problem = summaryProblem( feed );
	const fixUrl = feed.feed_url || sourcesUrl;

	return (
		<Card className="fair-whatsapp-feed__summary">
			<CardHeader>
				<h3>
					{ __(
						'Weekly summary to share',
						'fair-events-experimental'
					) }
				</h3>
			</CardHeader>
			<CardBody>
				<p>
					{ __(
						'Opens this week’s events of the feed as a WhatsApp message, ready to copy and post in the community by hand. Share the link with whoever posts it; they need no WordPress account.',
						'fair-events-experimental'
					) }
				</p>
				<div className="fair-whatsapp-feed__summary-actions">
					{ problem ? (
						<Button
							variant="primary"
							disabled
							accessibleWhenDisabled
							aria-describedby={ NOTE_ID }
						>
							{ __(
								'Open WhatsApp summary',
								'fair-events-experimental'
							) }
						</Button>
					) : (
						<>
							<Button
								variant="primary"
								href={ feed.summary_url }
								target="_blank"
								rel="noopener noreferrer"
							>
								{ __(
									'Open WhatsApp summary',
									'fair-events-experimental'
								) }
								<span className="screen-reader-text">
									{ __(
										'(opens in a new tab)',
										'fair-events-experimental'
									) }
								</span>
								<span aria-hidden="true">&nbsp;&#8599;</span>
							</Button>
							<CopyUrlButton
								url={ feed.summary_url }
								size="default"
								label={ __(
									'Copy link',
									'fair-events-experimental'
								) }
								tooltip={ __(
									'Copy the weekly summary link',
									'fair-events-experimental'
								) }
							/>
						</>
					) }
				</div>
				{ problem ? (
					<p
						id={ NOTE_ID }
						className="fair-whatsapp-feed__summary-note"
					>
						{ problem }{ ' ' }
						{ fixUrl && (
							<a href={ fixUrl }>
								{ __(
									'Open the feed in Event Feeds',
									'fair-events-experimental'
								) }
							</a>
						) }
					</p>
				) : (
					<p className="description fair-whatsapp-feed__summary-url">
						{ feed.summary_url }
					</p>
				) }
			</CardBody>
		</Card>
	);
}
