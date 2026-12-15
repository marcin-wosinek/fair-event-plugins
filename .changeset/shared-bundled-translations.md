---
'fair-events-shared': patch
'fair-finance': patch
'fair-form': patch
---

Fair Finance and Fair Form now choose between WordPress.org language packs and their shipped script translations through one shared helper. Language packs stay the default; the existing option, `wp-config.php` constants and filter still decide when the bundled translations are used.
