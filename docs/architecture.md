# ChristmasDraw architecture

## Request boundaries

Cloudflare Workers Static Assets serves the HTML shell, scripts and CSS. The Worker handles only the JSON API. One D1 database holds event and gift data. Turnstile is loaded on the event creation and open registration forms and verified by the Worker with the expected hostname and action. API responses use `Cache-Control: no-store`. The app uses no cookies or CORS grants.

The path selects the event and role. A 256-bit capability in the fragment authenticates the link. Fragments stay in the browser until its script sends the credential explicitly in the Authorization header. Organizer and participant links are removed from the address bar when read. Authorized private access is remembered per role, event, browser and device. An invitation opens a limited view with the event facts, status and participant count. The organizer's link can derive the invitation capability using a domain-separated SHA-256 digest. The invitation does not grant organizer access. D1 stores only hashes of credentials. Participant link rotation changes the stored hash immediately.

User content is rendered as text. Product URLs must be HTTP or HTTPS and are neither fetched nor previewed by the app. External links suppress referrers and opener access. Only the assigned giver after opening, or the organizer after emergency disclosure of a specific assignment, can read someone else's gift slip. There is no bulk disclosure.

## Drawing and disclosure

The database clock enforces signup and mutation deadlines at write time. Local wall times are mapped to UTC using the selected IANA zone. The API rejects duplicated or skipped clock times and asks the organizer to select a different time. Money is stored in integer minor units.

Each registration or removal advances the event revision using database triggers. A draw reads a participant snapshot, generates a derangement using Web Crypto and rejection sampling, and conditionally advances the event in a D1 batch. The new draw ID uniquely identifies the winning transition. Assignment inserts are tied to that ID in the same transaction. The batch rolls back if any statement fails. The assignment keys enforce unique givers and recipients, event-bound references and no self-assignment. The single JSON bind parameter for pairs keeps a draw of 50 participants below D1's bound-parameter limit.

Cron processes at most 12 due events per invocation. A due event can also be drawn when accessed by an authorized user. Both paths use the same guarded operation. Events with fewer than two participants move to blocked status. Rescheduling a blocked event reopens registration within its original lifetime. Membership freezes at the deadline. Participant names are fixed at that point unless registration reopens. Wishes and product links remain editable.

Disclosure atomically records the disclosure and selects the protected result. The record distinguishes the first actor, the participant's own envelope opening and the organizer's disclosure timestamp. Redraw requires the prior drawing revision and zero disclosures, and atomically replaces the whole assignment set. A repeat of the same redraw request cannot redraw a newer revision. Revisiting an assignment returns the latest wishes.

## Retention and operations

An event expires at the earlier of 90 days from creation or 60 days after the first actual successful drawing. Redraws leave that date intact. Requests stop granting access when the event expires. A bounded cleanup runs every five minutes and deletes up to 20 expired events per run. Organizer deletion immediately removes active records and cascades to slips and assignments.

The recovery history managed by Cloudflare is separate from application retention. D1 Time Travel offers up to seven days of recovery on Workers Free. Cloudflare may process connection and verification data. This app provides access controls without end-to-end encryption. The deployment operator should publish genuine identity and contact information and review the privacy text for their deployment.

With a lost organizer link, there is no account-based recovery. Participants can ask the organizer to issue new links. Access remembered in one browser may be unavailable in another browser, on another device or after browser storage is cleared. End users should preserve private links separately.

[Cloudflare D1 transaction behavior](https://developers.cloudflare.com/d1/sql-api/sql-statements/) · [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) · [Rate-limit accuracy](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
