const defaultConfig = require( '@wordpress/scripts/config/webpack.config' );
const path = require( 'path' );
const BundleOutputPlugin = require( 'webpack-bundle-output' );

module.exports = {
	...defaultConfig,
	entry: {
		'admin/settings/index': path.resolve(
			process.cwd(),
			'src/Admin/settings/index.js'
		),
		'admin/meta/index': path.resolve(
			process.cwd(),
			'src/Admin/meta/index.js'
		),
		'admin/instagram/index': path.resolve(
			process.cwd(),
			'src/Admin/instagram/index.js'
		),
		'admin/whatsapp/index': path.resolve(
			process.cwd(),
			'src/Admin/whatsapp/index.js'
		),
		'admin/whatsapp-reminders/index': path.resolve(
			process.cwd(),
			'src/Admin/whatsapp-reminders/index.js'
		),
		'admin/event-notifications-whatsapp/index': path.resolve(
			process.cwd(),
			'src/Admin/event-notifications-whatsapp/index.js'
		),
		'admin/compare-events/index': path.resolve(
			process.cwd(),
			'src/Admin/compare-events/index.js'
		),
		'admin/sources/index': path.resolve(
			process.cwd(),
			'src/Admin/sources/index.js'
		),
		'admin/source-view/index': path.resolve(
			process.cwd(),
			'src/Admin/source-view/index.js'
		),
		'admin/manage-event-schedule/index': path.resolve(
			process.cwd(),
			'src/Admin/manage-event-schedule/index.js'
		),
		'admin/manage-event-images/index': path.resolve(
			process.cwd(),
			'src/Admin/manage-event-images/index.js'
		),
		'admin/manage-event-marketing-assets/index': path.resolve(
			process.cwd(),
			'src/Admin/manage-event-marketing-assets/index.js'
		),
		'admin/organizers/index': path.resolve(
			process.cwd(),
			'src/Admin/organizers/index.js'
		),
		'admin/manage-event-organizer/index': path.resolve(
			process.cwd(),
			'src/Admin/manage-event-organizer/index.js'
		),
		'admin/team-members/index': path.resolve(
			process.cwd(),
			'src/Admin/team-members/index.js'
		),
		'admin/manage-event-team-members/index': path.resolve(
			process.cwd(),
			'src/Admin/manage-event-team-members/index.js'
		),
		'admin/marketing-assets/index': path.resolve(
			process.cwd(),
			'src/Admin/marketing-assets/index.js'
		),
		'admin/marketing-tasks/index': path.resolve(
			process.cwd(),
			'src/Admin/marketing-tasks/index.js'
		),
		'admin/calendar-organizer/index': path.resolve(
			process.cwd(),
			'src/Admin/calendar-organizer/index.js'
		),
		'editor/group-event-link/index': path.resolve(
			process.cwd(),
			'src/Editor/group-event-link/index.js'
		),
		'frontend/meta-attribution': path.resolve(
			process.cwd(),
			'src/Frontend/meta-attribution.js'
		),
		'frontend/meta-engagement': path.resolve(
			process.cwd(),
			'src/Frontend/meta-engagement.js'
		),
		'frontend/weekly-summary': path.resolve(
			process.cwd(),
			'src/Frontend/weekly-summary.js'
		),
		'frontend/whatsapp-chat': path.resolve(
			process.cwd(),
			'src/Frontend/whatsapp-chat.js'
		),
		'frontend/marketing-assets': path.resolve(
			process.cwd(),
			'src/Frontend/marketing-assets/index.js'
		),
		'frontend/marketing-review': path.resolve(
			process.cwd(),
			'src/Frontend/marketing-review/index.js'
		),
		'frontend/marketing-occasion': path.resolve(
			process.cwd(),
			'src/Frontend/marketing-occasion/index.js'
		),
		'frontend/notification-preferences': path.resolve(
			process.cwd(),
			'src/Frontend/notification-preferences/index.js'
		),
		'frontend/marketing-tasks': path.resolve(
			process.cwd(),
			'src/Frontend/marketing-tasks/index.js'
		),
	},
	plugins: [
		...defaultConfig.plugins,
		new BundleOutputPlugin( {
			cwd: process.cwd(),
			output: 'map.json',
		} ),
	],
};
