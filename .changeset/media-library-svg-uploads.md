---
'fair-events-experimental': minor
---

Accept static SVG uploads in the Media Library while Marketing assets are on. Users who can upload media can add SVG files there and choose them as an asset's SVG source. Every SVG upload is checked before and after WordPress stores it, and files with scripts, animation, embedded web content or links to other files are refused without leaving an attachment or file behind. On multisite, SVG must also be an allowed upload file type. Turning Marketing assets off returns SVG uploads to the site's usual rules.
