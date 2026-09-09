# Booking beta

Sakhi uses Composio Browser Tool for the private booking prototype. The active
flow supports Uber, Ola, Rapido, Blinkit, Zepto, and Instamart through the
Composio Browser Tool.

## Access

Set these server-only variables in local development and production:

```env
BOOKING_ENABLED=true
BOOKING_BETA_USER_IDS=comma,separated,firebase-uids
BOOKING_BETA_EMAILS=founder@example.com,cofounder@example.com
COMPOSIO_API_KEY=...
```

The tools are present only when booking is enabled and the authenticated user's
Firebase UID or normalized email is allowlisted. An empty allowlist enables
nobody.

## Chat flow

1. `run_browser_task` with `phase: prepare` fills the exact ride route or adds
   the requested groceries. Missing grocery preferences use a common in-stock
   brand, standard household size, and one unit. It must stop on the full fare
   comparison or open cart and capture a screenshot.
2. `watch_browser_task` waits for the next checkpoint and returns screenshots.
3. If login is required, `find_login_code` checks connected Gmail. The user can
   provide an OTP or password in chat when Gmail does not contain the code.
4. The assistant shows the fare/cart screenshot and waits for explicit user
   confirmation.
5. `run_browser_task` with `phase: complete` performs the final action and
   captures the merchant confirmation screen. For rides it waits for visible
   trip OTP, driver, vehicle, and registration details.
6. `phase: status` captures a later read-only progress update.

The assistant starts work without asking brand, pack-size, quantity, or ride-type
questions. It shows the prepared result first and accepts short corrections such
as "change milk to Amul" or "make it two packets." It asks one question only
when an essential address or service location cannot be resolved.

One Composio browser session is persisted per user so login cookies survive
between tasks. Each new task stops a stale running task first. Watch calls use
incremental step numbers and a two-minute bounded wait, which reduces repeated
payloads and prevents indefinite loading.

The prototype can place real orders and rides after explicit confirmation.
Payment PINs, bank OTPs, CVVs, and unavailable substitutions are never invented.
Stopping browser automation does not cancel anything already accepted by the
merchant.
