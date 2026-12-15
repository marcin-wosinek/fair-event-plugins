# WhatsApp chat page

A public page for sending one message to one WhatsApp number by hand
(#2783):

```
https://example.com/fair-events-whatsapp-chat/
https://example.com/?fair_whatsapp_chat=1        # plain permalinks
```

The page shows a **Phone number** field, a **Message** field and a
**Continue** button. **Continue** copies the message and opens the
WhatsApp chat with that number, where the user pastes the message and sends
it. Nothing is sent automatically. The page needs no event feed and no
feature flag: it is available whenever Fair Events Experimental is active.

## Using the form

- **Phone number:** the international number with its country code, for
  example `+34 600 000 000`. A leading plus sign, spaces, hyphens, dots and
  brackets are accepted; the field keeps what was typed. The number needs
  8 to 15 digits and can't start with a `0` or `00` trunk prefix.
- **Message:** any text, including Unicode and line breaks. It is copied
  exactly as it stands in the field, surrounding whitespace included. An
  empty or whitespace-only message is rejected.
- **Continue:** checks both fields. A problem shows next to its field and
  nothing is copied or opened. When both are valid the message is copied to
  the clipboard, and once that succeeds the page opens
  `https://wa.me/<digits>` in the same tab: the link carries only the
  number's digits, never the message.
- **Clipboard failure:** when the browser refuses or lacks clipboard
  access, the page stays open, explains what happened, selects the message
  for a manual copy and offers an **Open WhatsApp** link to the same chat.

WhatsApp documents the link format in its
[Click to Chat help article](https://faq.whatsapp.com/5913398998672934/?locale=en_US).

## Prefilled links

Optional `phone` and `message` query parameters prefill the fields, each on
its own or together:

```
https://example.com/fair-events-whatsapp-chat/?phone=%2B34600000000
https://example.com/fair-events-whatsapp-chat/?message=Hola%0A%C2%BFQu%C3%A9%20tal%3F
https://example.com/fair-events-whatsapp-chat/?phone=%2B34%20600%20000%20000&message=Line%20one%0ALine%20two
```

Opening a prefilled link only fills in the form: it copies nothing and
opens nothing. Both fields stay editable, and **Continue** uses their
values at the time of the click.

Encode each value as a URL query component, e.g. with JavaScript's
`encodeURIComponent()` or PHP's `rawurlencode()`:

- A plus sign must be written `%2B`. A bare `+` in a query string means a
  space, so `?phone=+34…` arrives without its plus sign (the digits still
  work, but the field shows a leading space).
- Line breaks are written `%0A` (or `%0D%0A`); spaces `%20`.
- Non-ASCII text is written as its UTF-8 bytes, e.g. `¿` is `%C2%BF`.

## Privacy

The form is handled entirely in the browser. This plugin doesn't store,
log, or send the phone number or the message anywhere, and the page loads
no analytics of its own. The page is not indexed, isn't cached, and sends
no `Referer` to WhatsApp. The page still runs the site's usual `wp_head`
and `wp_footer` output, so site-wide analytics added by another plugin or
the theme see the page URL, prefilled values included.

A prefilled link carries its values in the URL, so they can appear wherever
the URL goes: in shared links and messages, browser history, and the web
server's or proxies' request logs. Don't put information in a prefilled
link that shouldn't appear there; let the user type it instead.

## Code

- `src/Frontend/WhatsAppChatPage.php` registers the rewrite rule (flushed
  once per `RULES_VERSION`, removed on deactivation) and renders the page
  and its translated messages.
- `src/Frontend/whatsapp-chat.js` keeps the form's values, errors and
  handoff phase in one per-form model, prefills it from the query string,
  copies the message and opens the chat.
- Tests: `src/Frontend/__tests__/whatsapp-chat.test.js`,
  `__tests__/Frontend/WhatsAppChatPageTest.php` and the root
  `e2e/whatsapp-chat.spec.js`.
