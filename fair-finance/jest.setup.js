// jsdom does not implement `ResizeObserver`, which the @wordpress/dataviews
// table layout uses on its <thead>.
if ( typeof globalThis.ResizeObserver === 'undefined' ) {
	globalThis.ResizeObserver = class ResizeObserver {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
}
