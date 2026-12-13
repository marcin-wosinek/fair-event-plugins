import { __ } from '@wordpress/i18n';
import { useState, useMemo } from '@wordpress/element';
import usePaginatedDataView from 'fair-events-shared/src/admin-table/usePaginatedDataView.js';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import { Card, CardBody } from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';
import { dateI18n, getSettings } from '@wordpress/date';

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	sort: {
		field: 'event_date',
		direction: 'desc',
	},
	search: '',
	filters: [],
	fields: [ 'title', 'event_date', 'participants' ],
};

const DEFAULT_LAYOUTS = {
	table: {},
};

export default function EventsList() {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const {
		items: events,
		isLoading,
		paginationInfo,
	} = usePaginatedDataView( { path: '/fair-audience/v1/events', view } );

	// Define fields configuration for DataViews.
	const fields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Event', 'fair-audience' ),
				render: ( { item } ) => (
					<a
						href={ `admin.php?page=fair-audience-event-participants&event_date_id=${ item.event_date_id }` }
					>
						{ decodeEntityText( item.title ) }
					</a>
				),
				enableSorting: true,
				enableHiding: false,
				getValue: ( { item } ) =>
					decodeEntityText( item.title ).toLowerCase(),
			},
			{
				id: 'event_date',
				label: __( 'Date', 'fair-audience' ),
				render: ( { item } ) => {
					if ( ! item.event_date ) {
						return '—';
					}
					const { formats } = getSettings();
					return dateI18n( formats.datetime, item.event_date );
				},
				enableSorting: true,
				getValue: ( { item } ) => item.event_date || '',
			},
			{
				id: 'participants',
				label: __( 'Participants', 'fair-audience' ),
				render: ( { item } ) => (
					<div style={ { textAlign: 'right' } }>
						{ item.participants || 0 }
					</div>
				),
				enableSorting: true,
				getValue: ( { item } ) => item.participants || 0,
			},
		],
		[]
	);

	// Define actions for DataViews.
	const actions = useMemo(
		() => [
			{
				id: 'edit',
				label: __( 'Edit Event', 'fair-audience' ),
				callback: ( [ item ] ) => {
					window.location.href = `post.php?post=${ item.event_id }&action=edit`;
				},
			},
			{
				id: 'view',
				label: __( 'View Event', 'fair-audience' ),
				callback: ( [ item ] ) => {
					window.open( item.link, '_blank' );
				},
			},
			{
				id: 'questionnaire-responses',
				label: __( 'Questionnaire Responses', 'fair-audience' ),
				callback: ( [ item ] ) => {
					window.location.href = `admin.php?page=fair-form-questionnaire-responses&event_date_id=${ item.event_date_id }`;
				},
			},
		],
		[]
	);

	return (
		<div className="wrap">
			<h1>{ __( 'Events', 'fair-audience' ) }</h1>

			<Card>
				<CardBody>
					<DataViews
						data={ events }
						fields={ fields }
						view={ view }
						onChangeView={ setView }
						actions={ actions }
						paginationInfo={ paginationInfo }
						defaultLayouts={ DEFAULT_LAYOUTS }
						isLoading={ isLoading }
						getItemId={ ( item ) => item.event_id }
					/>
				</CardBody>
			</Card>
		</div>
	);
}
