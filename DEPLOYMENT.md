# Coolify Storefront Deployment

This storefront is a Next.js app deployed with Coolify's Dockerfile build pack.

## Coolify Settings

- Build pack: `Dockerfile`
- Build context: `storefront`
- Dockerfile path: `storefront/Dockerfile`
- Exposed port: `8000`
- Start command: leave empty

If Coolify treats `storefront` as the application root after setting the build context, use `Dockerfile` as the Dockerfile path.

## Environment Variables

Add these variables in Coolify. Public `NEXT_PUBLIC_*` values must be available during the Docker build because Next.js embeds them into the production bundle.

```env
NODE_ENV=production
PORT=8000
HOSTNAME=0.0.0.0
MEDUSA_BACKEND_URL=https://your-backend-domain
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://your-backend-domain
MEDUSA_FILE_BACKEND_URL=https://your-backend-domain/static
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=replace-with-publishable-key
NEXT_PUBLIC_RECAPTCHA_SITE_KEY=replace-with-public-v3-site-key
NEXT_PUBLIC_BASE_URL=https://your-storefront-domain
```

For the deployed CBA test server, `NEXT_PUBLIC_BASE_URL` should be the public browser URL, for example:

```env
NEXT_PUBLIC_BASE_URL=https://cbaebiz.77.42.26.240.sslip.io
```

Optional variables:

```env
NEXT_PUBLIC_DEFAULT_REGION=lk
# Leave NEXT_PUBLIC_META_PIXEL_ID unset to keep Meta Pixel off.
# NEXT_PUBLIC_META_PIXEL_ID=your-meta-pixel-id
NEXT_PUBLIC_GTM_ID=GTM-WPLSJRPK
NEXT_PUBLIC_STRIPE_KEY=replace-with-stripe-public-key
NEXT_PUBLIC_MEDUSA_PAYMENTS_PUBLISHABLE_KEY=replace-with-medusa-payments-key
NEXT_PUBLIC_MEDUSA_PAYMENTS_ACCOUNT_ID=replace-with-medusa-payments-account-id
MEDUSA_CLOUD_S3_HOSTNAME=replace-with-s3-hostname
MEDUSA_CLOUD_S3_PATHNAME=replace-with-s3-pathname
AUTH_COOKIE_NAME=_CBA_Ebiz
CART_COOKIE_NAME=_cba_cart_id
CACHE_COOKIE_NAME=_cba_cache_id
# Runtime only. Must match backend CBA_CLIENT_IP_SECRET; without it all visitors share the same login and form rate limits.
CBA_CLIENT_IP_SECRET=replace-with-shared-client-ip-secret
# One-time launch gate (delete after go-live). Must match backend LAUNCH_UNLOCK_SECRET.
LAUNCH_GATE_ENABLED=false
LAUNCH_UNLOCK_SECRET=replace-with-shared-launch-secret
LAUNCH_ALLOW_RESET=false
```

Use the public Coolify/backend URL for both `MEDUSA_BACKEND_URL` and `NEXT_PUBLIC_MEDUSA_BACKEND_URL`, not `localhost`. The `NEXT_PUBLIC_*` value is embedded into the browser bundle and is required for browser API requests. If you override `MEDUSA_FILE_BACKEND_URL`, use the public URL that serves uploaded Medusa files.

The backend WEBXPAY callback also needs the public storefront origin in `STOREFRONT_URL`. Do not set it to the container bind address. For this server it should match the storefront public origin:

```env
STOREFRONT_URL=https://cbaebiz.77.42.26.240.sslip.io
```

In Coolify, make sure these same values are available as build variables/build arguments as well as runtime environment variables. The Dockerfile accepts matching `ARG` names and also exposes them to the standalone Next.js runtime.

## Dockerfile Notes

The Dockerfile uses three stages:

1. `deps`: installs dependencies with `npm ci`.
2. `builder`: copies source, applies build-time environment variables, and runs `npm run build`.
3. `runner`: runs the standalone Next.js server with `node server.js` as the non-root `node` user.

The app uses `output: "standalone"` in `next.config.js`, which is required for this runtime layout.

The repository also contains Yarn metadata, but this deployment path intentionally uses `package-lock.json` and `npm ci` because that is the lockfile used by the current Dockerfile and verified local build.

## Verification

Before deploying:

```bash
cd storefront
npm run build
```

Note: the current `npm run lint` command fails in the existing Next/ESLint setup before Phase 3B code. Treat `npm run build` as the current successful storefront gate until lint tooling is repaired.

Before promotion/coupon testing, seed and verify backend Phase 3B fixtures:

```bash
cd ../backend
npm run seed:cba:test-promotions
npm run verify:cba:phase-3b
```

From the repository root, test the Docker build:

```bash
docker build -f storefront/Dockerfile storefront
```

After deploying in Coolify:

- Open the generated storefront URL.
- Confirm `/` redirects to a valid country route.
- Confirm a store or product page loads.
- Add and remove a development coupon such as `CBA3B_PERCENT10` in cart/checkout if test fixtures are seeded.
- Confirm discount totals shown in cart, checkout, and order confirmation match backend cart/order totals.
- Check Coolify logs for missing environment variables or backend connectivity failures.
