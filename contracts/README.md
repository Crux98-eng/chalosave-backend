# Expo frontend contract

`chalosave-api.ts` is the source of truth for mobile-facing request/response shapes and route names. `api-client.ts` is a dependency-free Expo client with bearer authentication, one refresh-and-retry on a `401`, and an idempotency header for savings records.

## Install in the Expo project

Copy both files to `chalosave/src/api/`. Install Expo Secure Store:

```bash
npx expo install expo-secure-store
```

Set the public URL in the Expo app’s `.env`:

```env
EXPO_PUBLIC_API_URL=https://your-render-service.onrender.com/api/v1
```

Create a `TokenStore` backed by `expo-secure-store`, then construct one `ChaloSaveApi` instance:

```ts
const api = new ChaloSaveApi(process.env.EXPO_PUBLIC_API_URL!, secureTokenStore);
```

After a successful `register` or `login`, persist `session.tokens`. Use `formatMoney(value)` to display any `*Minor` response field. For every `recordSavings` call, create one UUID and retain it if the UI retries the same submission.

Never display a savings entry as a verified deposit. The server’s `disclaimer` fields must remain visible on savings-related UI.
