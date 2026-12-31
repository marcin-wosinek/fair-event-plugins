# Registrations and participant profiles

How a Fair Events registration finds, creates and links to a Fair Audience
profile (#2928). This page is the contract: code and tests follow it. Which
plugin owns each record is in
[BUSINESS_DATA_OWNERSHIP.md](./BUSINESS_DATA_OWNERSHIP.md), and what deleting a
registration does is in [REGISTRATION_DELETION.md](./REGISTRATION_DELETION.md).

It covers registrations made through `POST fair-events/v1/get-tickets`. Fair
Audience's own signup route writes the relationship first, and so do organizer
edits of someone already signed up (exception E1). When an organizer signs a
participant up, the registration is created for that known profile and saved
together with the relationship (#2955). [Profiles from forms](#profiles-from-forms)
follow the same rule for finding and creating a profile. Mailing requests
(#2950) are separate.

## Who owns what

| Record                                                                 | Owner         | Notes                                                                                          |
| ---------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| Registration, `fair_events_signups`                                    | Fair Events   | One purchase on one event date                                                                 |
| Its link, `participant_id`                                             | Fair Events   | Fair Audience asks for it through `EventSignup::update_participant()`. May be empty for good  |
| Name, surname and email on the registration                            | Fair Events   | A snapshot of what was typed. Later profile edits don't change it                              |
| Purchaser and holder of each ticket                                    | Fair Events   | Both start as the registered participant. Only the holder changes in a transfer                |
| Profile, `fair_audience_participants`                                  | Fair Audience | Reusable across registrations. Outlives each of them                                           |
| Relationship on the date, `fair_audience_event_participants`           | Fair Audience | Derived from the registrations; one per participant and date                                   |
| Answers given with the registration                                    | Fair Form     | Saved for the registration's participant and first ticket, after the link is made              |

**A registration never writes to a known profile,** with one exception: it
[names a nameless one](#profiles-without-a-name). Its names, email and mailing
checkbox stay on the registration.

## Four people who may differ

| Person                 | Who it is                                             | Where it is kept                                                     |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- |
| Person using the form  | Whoever the browser, link or account is recognised as | Audience session cookie, participant token or WordPress account      |
| Registered participant | Whom the registration is for                          | `fair_events_signups.participant_id`                                 |
| Purchaser              | Who bought the ticket: the registered participant     | `fair_events_tickets.purchaser_participant_id`                       |
| Ticket holder          | Whom the ticket admits now                            | `fair_events_tickets.holder_participant_id`                          |

With **Register another person**, the registered participant and purchaser are
the other person. The person using the form stays remembered by the browser,
and nothing records that they filled it in.

## Linking a new registration

`SignupHookBridge::link_participant()` links a registration once, while it is
being created (`fair_events_signup_created`). The first match wins:

1. **A recognised person** is the registered participant, whatever email was
   typed: a valid participant token, then a signed-in account with a profile,
   then the session cookie. "Register another person" skips this step, and is
   refused with a token or a signed-in account.
2. **The email of an existing profile, typed by anyone else,** creates no
   registration. The submission is held and a link goes to that address
   (`email_recognized`). Opening it leads back to step 1.
3. **An unknown email** creates a profile from the submitted details
   (`ParticipantProfiles`, shared with the public forms).

The relationship on the date is then created, or raised if there is one. The
**confirmation** goes to the linked profile's address, and answers belong to the
same participant. For a recognised person who typed another email, both follow
the profile, not the typed address.

**Payment.** An unpaid registration is linked at once, and its relationship is
`pending_payment` until the payment is confirmed. A repeated notification
changes nothing. A reservation that expires removes only a relationship nothing
else supports: a confirmed registration, a former role or a ticket held keeps
it.

**Transfers.** Giving a ticket to someone else changes its holder. The
registration, its link and the purchaser stay. The holders' relationships are
saved with it, or nothing is:
[BUSINESS_DATA_OWNERSHIP.md § Giving a ticket to someone else](./BUSINESS_DATA_OWNERSHIP.md#giving-a-ticket-to-someone-else).
A former holder admitted by no other ticket or pass is no longer signed up,
unless their role is independent.

### Profiles without a name

A Fair Form or an event interest form may collect only an email address. Its
profile then has no name: none is guessed, and organizers see the email
instead. A registration fills the blank name and surname only when both hold:

- the person is **recognised** (step 1);
- they typed **the profile's own email**, so the details are theirs.

A name that exists is never changed. Names guessed from the email by earlier
Fair Form versions stay, because they can't be told apart from real ones.

### Without a link

- **Fair Audience inactive.** Registration, tickets and capacity work in full,
  and Fair Events sends the confirmation to the typed address. Answers are kept
  with no participant.
- **A date without a linked post** (known limitation). The relationship needs a
  post, so with Fair Audience active the registration gets no profile, link or
  relationship. It also gets no confirmation email, because Fair Events leaves
  that to Fair Audience (#2994).

## Profiles from forms

Fair Form's submissions, Audience Signup, Mailing Signup and event interest
find or create the profile through `Services\ParticipantProfiles`, as step 3
does:

- A known email returns its profile **unchanged**. Submitting a form is not
  held for verification as a registration is, because it reveals and changes
  nothing.
- An unknown email creates one with `minimal` permission.
- When two requests create the same email at once, both get the one profile.

Audience Signup and Mailing Signup first recognise a signed-in account or a
link, and require a name for a new profile. Audience Signup may also store the
Instagram handle a known person enters.

Fair Form calls `Services\FormSubmissions` only. It stores the submission with
no participant when Fair Audience is inactive, too old to have that service, or
can't create the profile. Then there is no mailing request and no email to the
respondent, and nothing links the submission later. The organizer is notified
either way.

| Fair Form | Fair Audience | A submission with an email                                                            |
| --------- | ------------- | ------------------------------------------------------------------------------------- |
| Updated   | Updated       | Linked to a profile, as above                                                         |
| Older     | Updated       | Linked. Fair Form still guesses a name; a mailing request is stored as one            |
| Updated   | Older         | Stored with no participant, mailing request or email to the respondent                |

## An empty link stays empty

**Nothing links an existing registration later.** Installing, upgrading,
reactivating or synchronizing either plugin leaves every link as it is,
including a populated one whose origin is unknown.

An empty link can mean that Fair Audience was inactive, that the date had no
post, that the registration predates links, or that the link was cleared on
purpose. `participant_link_state` says which for newer registrations, and
`unknown` for older ones
([states](./BUSINESS_DATA_OWNERSHIP.md#removing-a-person-from-other-records)).
A matching email doesn't settle it: addresses are shared and reused, and
controlling one today doesn't prove who registered then.

Linking a historical registration needs evidence that its link was never
populated, and a check of the person's identity. The state `never_linked` is
the first part only. #2929 covers payments. A feature that links historical registrations starts
from those rules.

**After a profile is deleted or anonymized,** a new registration with the same
email gets a new profile, or reuses one that exists by then. Older
registrations don't follow. Anonymization clears their names, email and link;
deletion by an organizer clears the link only. Either way the link is marked
`cleared` and stays empty.

### Mixed plugin versions

Earlier versions matched empty links by email (exception E3, now removed). They
did so from two places, so **both plugins must be updated**:

| Fair Events | Fair Audience | Empty links                                                                                                              |
| ----------- | ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Updated     | Updated       | Never filled                                                                                                             |
| Older       | Updated       | Never filled. Fair Events still fires `fair_events_backfill_signup_participant_ids`, and nothing listens                  |
| Updated     | Older         | Still filled by email when Fair Audience is activated, or upgraded from before its database version 1.40.0               |

Links the earlier versions made by email are kept. They can't be told apart
from links made at registration.

## Tests

Paths are under each plugin's `src/API/__tests__/`.

| Rule                                                             | Spec                                                 | Test                                                                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Unknown person gets a profile and a link                         | fair-audience `EventSignupHookBridge.api.spec.js`    | a free signup through the base route creates a linked Participant and EventParticipant                                           |
| Several registrations share one profile and one relationship     | fair-audience `EventSignupHookBridge.api.spec.js`    | two signups with the same email on the same event date share one participant_id and one EventParticipant row                     |
| Registration keeps its names; known profile unchanged            | fair-audience `EventSignupHookBridge.api.spec.js`    | a returning participant’s new registration keeps its own names and leaves the shared profile alone                               |
| Registering another person keeps the first person's identity     | fair-audience `EventSignupHookBridge.api.spec.js`    | the new signup belongs to the other person and the session stays the original participant’s                                      |
| A known email is verified before it registers                    | fair-audience `EventSignupHookBridge.api.spec.js`    | an existing participant’s email — the remembered one’s included — is verified by email, not registered                           |
| Answers, purchaser and confirmation follow the registered person | fair-audience `RegistrationProfileLinking.api.spec.js` | answers, purchaser and confirmation belong to the registered person, for oneself and for someone else                          |
| Answers stay with their own registration                         | fair-events `GetTicketsSignupsAnswers.api.spec.js`   | answers are associated to the right participant’s signup                                                                         |
| Repeated confirmation adds nothing                               | fair-audience `RegistrationProfileLinking.api.spec.js` | a repeated payment confirmation keeps every link and adds nothing                                                              |
| Expired reservation keeps confirmed participation                | fair-audience `UnfinishedPurchases.api.spec.js`      | a later unpaid purchase never hides the confirmed tickets                                                                        |
| Transfer changes the holder only                                 | fair-audience `TicketAssign.api.spec.js`             | records each change with its administrator and UTC time, and keeps the purchaser and the payment                                 |
| Transfer saves both relationships                                | fair-audience `TicketAssign.api.spec.js`             | each holder’s stored relationship follows the tickets they hold, there and back                                 |
| Relationship lasts until the last registration is deleted        | fair-events `GetTicketsSignupDeletion.api.spec.js`   | participation created by registrations lasts until the last one is deleted                                                       |
| Upgrade, synchronization and reactivation link nothing           | fair-audience `RegistrationProfileLinking.api.spec.js` | upgrades, synchronization and reactivation leave every historical link as it was                                               |
| New registration after deletion or anonymization                 | fair-audience `RegistrationProfileLinking.api.spec.js` | after a profile is deleted (and: anonymized), only a new registration with its email gets a link                               |
| Fair Audience inactive, then active again                        | fair-audience `RegistrationProfileLinking.api.spec.js` | a registration made without Fair Audience works in full and stays unlinked when it returns                                     |
| A later purchase doesn't link earlier tickets                    | fair-events `TicketUnits.api.spec.js`                | a later purchase with the same email leaves legacy units unlinked                                                                |
| Unknown email in a form gets a nameless profile | fair-form `FormParticipantProfiles.api.spec.js` | an unknown email gets one nameless profile, linked to its submission |
| Simultaneous requests share one profile | fair-form `FormParticipantProfiles.api.spec.js` | simultaneous submissions of an unknown email share one profile |
| A form never changes a known profile | fair-form `FormParticipantProfiles.api.spec.js` | a known participant keeps every field |
| Forms and registrations share a profile; blank name filled | fair-form `FormParticipantProfiles.api.spec.js` | a form and a registration share one profile and its name, in either order |
| A submission is stored without Fair Audience | fair-form `FormParticipantProfiles.api.spec.js` | answers are stored without a participant while Fair Audience is inactive |
| A submission is stored when the profile fails | fair-form `FormParticipantProfiles.api.spec.js` | answers are stored without a participant when the profile cannot be created |
