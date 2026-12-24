/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';

/**
 * Shared dependencies
 */
import { StatusLabel } from 'fair-events-shared/src/admin-table/index.js';

/**
 * Internal dependencies
 */
import { CHANNELS, channelName, channelProblem } from './channels.js';

/**
 * Which channels a member chose, and what each still needs.
 *
 * @param {Object} props
 * @param {Object} props.channels Channels from the API, by key.
 * @return {JSX.Element} The list.
 */
export default function ChannelList( { channels } ) {
	const chosen = CHANNELS.filter( ( key ) => channels[ key ]?.enabled );
	if ( ! chosen.length ) {
		return (
			<p className="description">
				{ __(
					'No channel is turned on, so no reminder is sent.',
					'fair-events-experimental'
				) }
			</p>
		);
	}
	return (
		<ul className="fair-events-channel-list">
			{ chosen.map( ( key ) => (
				<li key={ key }>
					<strong>{ channelName( key ) }</strong>{ ' ' }
					<StatusLabel
						tone={ channels[ key ].ready ? 'success' : 'warning' }
					>
						{ channels[ key ].ready
							? __( 'Ready', 'fair-events-experimental' )
							: __( 'Not sending', 'fair-events-experimental' ) }
					</StatusLabel>{ ' ' }
					<span className="description">
						{ channels[ key ].ready
							? channels[ key ].destination
							: channelProblem( channels[ key ].reason ) }
					</span>
				</li>
			) ) }
		</ul>
	);
}
