# ChaloSave API contract

Local base URL: `http://localhost:500/api/v1`. Production base URL: `https://<your-render-service>.onrender.com/api/v1`. Every response uses `{ "success", "message", "data" }`; paged collections also include `meta`.

Amounts sent by the app use decimal strings, for example `"5.00"`. The API returns and stores amounts in integer minor units (`500` = K5.00), which avoids floating-point errors. A savings record is always a **self-reported record**, never a verified deposit or money held by ChaloSave.

## Trial access and read-only mode

Registration starts a 72-hour trial using the backend clock. `GET /users/me`, registration, and login include an `access` object. Its `serverTime` and trial timestamps are server-generated; mobile device time and client-supplied trial fields are not used to grant access.

Access is evaluated centrally in this order:

1. A verified subscription entitlement with `startsAt <= serverTime < endsAt` grants `subscription_active` and full access.
2. Otherwise, a trial with `startedAt <= serverTime < endsAt` grants `trial_active` and full access.
3. An ended trial returns `trial_expired`; missing or not-yet-active entitlement returns `no_entitlement`. Both are read-only.

The user record stores trial dates and, for future use, a verified subscription entitlement; it does not store a separately mutable access-status flag. `subscriptionEntitlement` is hidden from normal user responses. A future payment-provider webhook must verify provider signatures and payment state in its own service before updating this field; the mobile client must never write it. No payment integration is active.

Read-only write attempts receive HTTP 403 with `code: "TRIAL_EXPIRED"` (or `"ACCESS_READ_ONLY"` for a user with no active entitlement) and `access: { "mode": "read_only" }`. Authentication remains valid, and GET requests continue to expose existing records.

### Existing-user trial migration

The migration only initializes users missing both trial timestamps, uses one backend timestamp per run, and updates users conditionally so concurrent or repeated runs do not restart a trial. It never touches savings or other user data. Partial trial records are reported and left unchanged for manual review.

Run a dry report first, then review its `wouldUpdate` count:

```sh
npm run migrate:trials
```

Apply only after reviewing the report:

```sh
npm run migrate:trials -- --apply --confirm
```

Run the migration with the production `MONGODB_URI` configured and the production backend release deployed. The dry-run mode is the default; `--apply` without `--confirm` intentionally refuses to update data.

## Expo integration

Store `EXPO_PUBLIC_API_URL=https://<service>.onrender.com/api/v1` in the Expo app. After login, securely store `tokens.accessToken` and `tokens.refreshToken` (use `expo-secure-store`, never AsyncStorage). Send `Authorization: Bearer <access-token>` with authenticated requests. When an access token expires, call `POST /auth/refresh` once and replace both tokens; refresh tokens rotate.

| Frontend screen | Request | Result |
|---|---|---|
| Home | `GET /dashboard` | reported total, active/completed counts, streak, recent activity |
| Explore | `GET /challenges?category=DAILY&search=K5` | active challenge templates |
| Start challenge | `POST /challenges/:id/start` | a private `UserChallenge` participation |
| Savings | `GET /my-challenges?status=ACTIVE` and `POST /savings` | per-goal progress and a reported savings record |
| Profile | `GET /users/me`, `GET /users/me/summary`, `PATCH /users/me` | profile, preferences, privacy, summary |
| Community groups | `GET/POST /groups`, `GET /groups/discover`, `POST /groups/:id/join` | public groups are discoverable; private groups are invitation-only |
| Group chat | Socket.IO `group:join` and `group:message`; `GET /groups/:id/messages` | authenticated, group-member-only live messages and history |

### Essential payloads

`POST /auth/register`

```json
{"fullName":"Chanda Mwila","email":"chanda@example.com","phone":"0971234567","password":"SecurePass1","termsAccepted":true}
```

`POST /auth/login`

```json
{"identifier":"chanda@example.com","password":"SecurePass1"}
```

`POST /savings` (authenticated; include a new UUID in `Idempotency-Key`)

```json
{"userChallengeId":"65f000000000000000000000","amount":"5.00","savedAt":"2026-12-23T07:00:00.000Z","note":"Saved from my lunch budget"}
```

To correct a mistaken record, call `POST /savings/:id/corrections` with `{ "amount":"4.00", "reason":"Entered the wrong amount" }`. The original stays in history marked `REVERSED`; it is never silently deleted.

### Main endpoint reference

- Authentication: `POST /auth/register`, `/login`, `/refresh`, `/logout`, `/forgot-password`, `/reset-password`, `/change-password`. Registration and login return access data; neither can restart a trial.
- User: `GET/PATCH/DELETE /users/me`, `GET /users/me/summary`, `POST/DELETE /users/me/devices`. Profile, password, device, logout, and account-deletion operations remain available in read-only mode; trial and subscription data are not accepted by profile updates. Deleting an account permanently removes its personal records, memberships, owned groups and group messages.
- Challenges: `GET /challenges`, `GET /challenges/:id`, `POST /challenges/:id/start`; user participations are at `GET /my-challenges`, `POST /my-challenges/personal`, and `POST /:id/pause|resume|cancel|share` / `DELETE /:id/share`. Starting or changing a participation is read-only restricted. Admin challenge-template management is still role-authorized and separate from user entitlement.
- Savings: `POST/GET /savings`, `GET /savings/:id`, `POST /savings/:id/corrections`. Creates and corrections are read-only restricted. There is no savings-delete endpoint; corrections preserve the original record.
- Insights: `GET /dashboard`, `GET /dashboard/statistics?period=daily|weekly|monthly&from=&to=`.
- Engagement: `GET/PATCH /notifications`; notification read receipts remain available. `GET/POST /groups`, `GET /groups/discover`, `POST /groups/:id/join`, `GET /groups/:id/members`, `POST /groups/:id/members`, `DELETE /groups/:id/members/me`. Group creation, joining/leaving, and invitations are read-only restricted. Only group owners can add members; group savings have no wallet or pooled balance.
- Group message history: `GET /groups/:id/messages?limit=50&before=<ISO date>` returns chronological messages and pagination metadata.

### Live group chat

Connect to the API with Socket.IO and send the access token as `auth: { token: accessToken }`. Join only groups where the authenticated user is a member:

```js
// In the Expo app: npm install socket.io-client
import { io } from 'socket.io-client';

const socket = io(new URL(API_URL).origin, { auth: { token: accessToken } });
socket.emit('group:join', { groupId }, (result) => {});
socket.emit('group:message', { groupId, text: 'Hello everyone' }, (result) => {});
socket.on('group:message', (message) => {});
```

Messages are persisted and delivered to connected members in that group. Message text is trimmed and limited to 2,000 characters. Sending messages is read-only restricted and returns the same access denial `code` and `access` fields in its acknowledgement. Acknowledgements use `{ success, data }` on success and `{ success: false, message }` on failure; `chat:error` is emitted when no acknowledgement callback is supplied.

- Administrators: `GET /admin/users`, `PATCH /admin/users/:id/status`, `GET /admin/stats`, `/admin/audit-logs`.

Interactive OpenAPI documentation is available locally at `http://localhost:500/docs`; raw OpenAPI JSON is at `http://localhost:500/openapi.json`.
