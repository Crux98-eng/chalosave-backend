# ChaloSave API contract

Local base URL: `http://localhost:500/api/v1`. Production base URL: `https://<your-render-service>.onrender.com/api/v1`. Every response uses `{ "success", "message", "data" }`; paged collections also include `meta`.

Amounts sent by the app use decimal strings, for example `"5.00"`. The API returns and stores amounts in integer minor units (`500` = K5.00), which avoids floating-point errors. A savings record is always a **self-reported record**, never a verified deposit or money held by ChaloSave.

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

- Authentication: `POST /auth/register`, `/login`, `/refresh`, `/logout`, `/forgot-password`, `/reset-password`, `/change-password`.
- User: `GET/PATCH/DELETE /users/me`, `GET /users/me/summary`, `POST /users/me/devices`. Deleting an account permanently removes its personal records, memberships, owned groups and group messages.
- Challenges: `GET /challenges`, `GET /challenges/:id`, `POST /challenges/:id/start`; user participations are at `GET /my-challenges`, `POST /my-challenges/personal`, and `/:id/pause|resume|cancel|share`.
- Savings: `POST/GET /savings`, `GET /savings/:id`, `POST /savings/:id/corrections`.
- Insights: `GET /dashboard`, `GET /dashboard/statistics?period=daily|weekly|monthly&from=&to=`.
- Engagement: `GET/PATCH /notifications`; `GET/POST /groups`, `GET /groups/discover`, `POST /groups/:id/join`, `GET /groups/:id/members`, `POST /groups/:id/members`, `DELETE /groups/:id/members/me`. Only group owners can add members; group savings have no wallet or pooled balance.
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

Messages are persisted and delivered to connected members in that group. Message text is trimmed and limited to 2,000 characters. Acknowledgements use `{ success, data }` on success and `{ success: false, message }` on failure; `chat:error` is emitted when no acknowledgement callback is supplied.

- Administrators: `GET /admin/users`, `PATCH /admin/users/:id/status`, `GET /admin/stats`, `/admin/audit-logs`.

Interactive OpenAPI documentation is available locally at `http://localhost:500/docs`; raw OpenAPI JSON is at `http://localhost:500/openapi.json`.
