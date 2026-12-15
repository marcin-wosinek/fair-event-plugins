---
'fair-events-experimental': minor
---

A new public page at `/fair-events-whatsapp-chat/` sends one message to one WhatsApp number by hand. Enter the phone number with its country code and the message, then **Continue** copies the message and opens that number's WhatsApp chat, where you paste it and send it yourself. Optional `phone` and `message` link parameters prefill the form without copying or opening anything. Invalid input is explained next to its field, and when the browser can't copy, the message is selected for a manual copy with an **Open WhatsApp** link. The page stores, logs and sends nothing, and the WhatsApp link carries only the number; prefilled values do appear in the link itself.
