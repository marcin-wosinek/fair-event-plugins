module.exports = {
	preset: '@wordpress/jest-preset-default',
	testEnvironment: 'jsdom',
	testMatch: [ '**/?(*.)+(test).[jt]s?(x)' ],
	testPathIgnorePatterns: [
		'/node_modules/',
		'/vendor/',
		'/build/',
		'/e2e/',
	],
	setupFiles: [ '<rootDir>/jest.setup.js' ],
	transformIgnorePatterns: [
		// `marked` (used by @wordpress/blocks) ships ES modules only.
		'/node_modules/(?!(marked|@wordpress/blocks/node_modules/marked|uuid|@wordpress/components|@wordpress/dataviews|@wordpress/ui|@wordpress/theme)/)',
	],
	transform: {
		'^.+\\.(mjs|[jt]sx?)$': [
			'babel-jest',
			{
				presets: [
					[ '@babel/preset-env', { targets: { node: 'current' } } ],
					[ '@babel/preset-react', { runtime: 'automatic' } ],
				],
			},
		],
	},
};
