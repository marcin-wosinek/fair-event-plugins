---
'fair-audience': minor
'fair-audience-experimental': minor
---

Remove Polls. The Polls page, poll invitations, public voting pages and their API are gone, and polls no longer appear in the activity timeline. Links in invitations already sent open the site's home page and accept no votes. Questionnaires built with Fair Form blocks are not affected.

Existing poll records stay in the database, and deleting a person's data still removes their poll links and answers, now also while Fair Audience Experimental is inactive. New installations create no poll tables. Update both plugins together.
