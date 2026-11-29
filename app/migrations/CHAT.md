# Ride chat rollout

Apply `002-ride-chat.sql` to the same MySQL database as the API after the shared
account migration (`001-single-user-accounts.sql`). This adds two tables without
changing existing rides or accounts. This migration has not been applied to a
live database by the coding task. The web client requires the updated API.

The Messages inbox automatically lists each user's proposed, active and completed
reservations. Each conversation is private between that reservation's passenger
and the ride's driver. Shared account IDs enforce access independent of active
role; other passengers on the same ride do not gain access. Legacy tokens without
`accountId` must sign in again. No phone number or password is exposed by chat.

API (Authorization: existing JWT, also accepts Bearer):

- GET `/chat`: inbox with unread counts.
- GET `/chat/:reservationId/messages?after=0`: ascending pages of up to 100 messages.
- POST `/chat/:reservationId/messages`: `{ "body": "Hello", "client_id": "UUID" }`.
  Reuse the same client ID for retries; a successful retry does not duplicate text.
- POST `/chat/:reservationId/read`: `{ "last_message_id": 123 }`.
  Acknowledgements only advance for actual messages in the authorized conversation.

Text messages allow 1–2000 characters. The web client renders text, never HTML.
Open conversations refresh every 2.5 seconds, inboxes every 5 seconds. Read status
is shared across devices. Notifications here mean in-app unread indicators;
background push notifications, attachments and moderation tools are not included.
History remains while the reservation exists; deleted reservations lose access.
These tables do not automatically purge data. Define retention before public rollout.

Verification: `npm test` includes HTTP authorization/validation tests using an
injected database fixture. They are not a substitute for running the SQL on a
staging copy of your schema.
