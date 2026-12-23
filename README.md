# ChaloSave backend

An Express/MongoDB REST API for ChaloSave, a savings-challenge app. It tracks amounts a person says they saved independently. It is not a wallet, payment processor, bank, or a record of verified deposits.

## Run locally

1. Copy `.env.example` to `.env` and supply a MongoDB URI plus two distinct, long JWT secrets.
2. Run `npm install`.
3. Run `npm run seed` to install the example challenges and achievement definitions.
4. Run `npm run dev`; health is at `http://localhost:500/health`, docs at `http://localhost:500/docs`.

Run `npm test` for validation and money-unit tests.

## Security and data rules

- Passwords use bcrypt hashing; access and rotating refresh tokens are separate.
- Monetary values are integer minor units; values sent as decimals are validated to two places.
- Savings creates support the `Idempotency-Key` header. Corrections reverse an old entry and create a new audited one.
- All user-scoped data is queried with the authenticated user ID. Admin routes require `ADMIN` or `SUPER_ADMIN`.
- Helmet, explicit CORS origins, query-key sanitization, body limits, rate limiting, structured logging, and audit logs are enabled.

## Render

Create a Web Service with build command `npm install` and start command `npm start`. Add every variable shown in `.env.example` in Render’s environment settings. Use a MongoDB Atlas connection string with TLS. Set `CLIENT_ORIGIN` to the Expo web URL(s), comma-separated if necessary. Configure Render’s health check path as `/health`.

## API and mobile guide

See [docs/API.md](docs/API.md) for routes, payloads, token handling, and the frontend-screen mapping.

For drop-in TypeScript request/response types and an Expo-safe client, see [contracts/README.md](contracts/README.md).
