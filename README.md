# LMUShuttles

LMUShuttles is a campus shuttle booking and live tracking service for Landmark University. This repository starts with the responsive student web app and its Supabase data layer.

## Current project shape

- `src/` — public landing page with an illustrative animated campus route, Supabase student authentication, campus map, stop-based booking, and ride history
- `supabase/migrations/` — schema, row level security, seat reservation, and secure driver ride actions
- `mobile/driver/` — Expo Android driver app with sign-in, assigned ride queue, ride status actions, and background location sharing

## Start the student app

1. Install Node.js (LTS) if it is not already installed.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local`, enter the Supabase project URL and anon key, and add a Google Maps Platform API key as `VITE_GOOGLE_MAPS_API_KEY`.
4. Run `npm run dev`.

The student web app includes a public landing page, Supabase email sign-in/sign-up, a clean campus-bounded Google map, pickup and destination selectors populated from the enabled `stops` table, seat-aware ride discovery, booking through a server-side capacity check, and a personal ride list with cancellation. The landing page simulator is illustrative; ride data and actions use LMUShuttles’ Supabase backend. Supabase credentials, enabled campus stops, trips, confirmed vehicle capacities, and a Google Maps API key are required for live use.

### Google Maps key

For a prototype, Google offers an eligible-account Maps Demo Key without billing. It is limited to testing and prototyping. Add the key to `VITE_GOOGLE_MAPS_API_KEY` in `.env.local` and restart Vite. For production, use a standard Maps Platform key with billing enabled and restrict it to the app's website referrers and Maps JavaScript API.

## Supabase setup

Apply the SQL files in `supabase/migrations/` to a new Supabase project, in filename order. For an existing project that already has migrations `202610310001`, `202610310002`, and `202610310003`, apply `202611010004_driver_trip_availability.sql` in Supabase SQL Editor to let drivers open a bookable trip when they go online. Create enabled stop rows with approved names and coordinates in `stops`, then create vehicle records and assign each driver to their vehicle. Assign driver and admin roles through a trusted admin process; public signup always creates a student profile.

Students select pickup and destination from the enabled campus stops. `request_booking` validates both stops against the campus boundary and checks shuttle capacity while locking the trip row. Configure `campus_settings` with the approved boundary before accepting ride requests.

For an existing project, apply `202612070001_keep_active_driver_trips_available.sql` in the Supabase SQL Editor. It fixes live drivers not appearing in student search when their active trip's start time has passed. This is a database/web fix; no driver app reinstall is required.

For an existing project, apply `202612070002_deduplicate_available_trips_by_vehicle.sql` to return at most one bookable trip per shuttle and reuse the newest active trip. Apply `202612070003_configure_campus_boundary.sql` to set the campus bounds supplied for this project, then `202612070004_qualify_available_trip_columns.sql` to avoid output-column ambiguity in shuttle search.

Apply `202612070005_wallet_service_fees_and_admin_withdrawals.sql` to charge the ₦50 service fee from a student's wallet when a driver accepts a ride. If the accepted ride is cancelled before pickup, the fee is refunded to the wallet. To preserve that refund, a fee becomes withdrawable after pickup, completion, or no-show. The admin dashboard then shows paginated ride history, collected/refunded fees, and available balance.

Apply `202612070006_driver_wallet_earnings_and_withdrawals.sql` after that migration to charge the configured shuttle fare from the student's wallet when the driver accepts. The ₦50 service fee is separate. A pre-pickup cancellation refunds both; a no-show refunds the trip fare but keeps the service fee. Driver earnings become withdrawable after the ride is completed. Configure both shared and private fares in Admin → Drivers & shuttles before accepting bookings.

Apply `202612070007_driver_payout_accounts_and_flexible_withdrawals.sql` after migration 006. Drivers save or update their verified bank account in Profile; withdrawals then require only an amount. There is no fixed withdrawal minimum or maximum, but the amount must be positive, whole naira, and within available completed-ride earnings.

### Paystack wallet top-ups

Apply the `202612060001_paystack_wallet_funding.sql` migration after the existing migrations. The Paystack secret key must only be stored as a Supabase Edge Function secret; never add it to `.env`, a `VITE_` variable, or mobile app configuration.

1. In Paystack, start with a test secret key. Set the function secrets in your Supabase project. `PAYSTACK_CALLBACK_URL` is your deployed LMUShuttles web app URL (the page the student should return to after checkout); it is not a URL generated by Paystack:
   `supabase secrets set PAYSTACK_SECRET_KEY=sk_test_your_key PAYSTACK_CALLBACK_URL=https://your-landride-site.example/`
2. Deploy the functions:
   `supabase functions deploy initialize-payment --no-verify-jwt`
   `supabase functions deploy verify-payment --no-verify-jwt`
   `supabase functions deploy paystack-webhook --no-verify-jwt`
   `supabase functions deploy admin-service-fee-payout --no-verify-jwt`
3. In the Paystack dashboard, configure the separate webhook URL as `https://YOUR_PROJECT_REF.supabase.co/functions/v1/paystack-webhook`.
4. Test wallet top-ups using Paystack test mode before switching to live credentials.

The app initializes checkout from an authenticated Supabase Edge Function. Wallet credits are added only after the Edge Function verifies the transaction with Paystack; the signed webhook also handles payments when a student closes the checkout tab before returning. Do not restore or call the removed `fund_wallet` demo RPC.

The admin can withdraw available service fees using Paystack Transfers, and drivers can withdraw completed-ride earnings from the driver app. Both flows verify Nigerian bank accounts through Paystack; for drivers, LMUShuttles stores only the Paystack recipient details and last four account digits, never the full account number. Enable transfers on the Paystack account and keep sufficient funds in its transfer balance before using payouts. Transfer OTPs, when required by Paystack, are entered in the relevant app screen. The webhook records transfer success, failure, and reversal statuses for both.

## Android driver pilot

### Test with a development build

The driver app uses native background location, so Expo Go is not sufficient for testing the full online/location flow. Build a development APK with EAS (no Android Studio required), install it in BlueStacks or on an Android phone once, then use Fast Refresh for ordinary code changes.

1. Install driver app dependencies with `npm install` from `mobile/driver/`. This installs the project-local EAS CLI too.
2. Copy `mobile/driver/.env.example` to `mobile/driver/.env` and set the Supabase project URL and anon key.
3. From `mobile/driver/`, run `npm run eas:init` if the project is not already linked, and sign in to EAS with `npx eas login`.
4. Run `npm run build:development`. EAS builds an Android development APK in the cloud. The build script runs EAS without Git because this project sits inside a broader Windows home-directory repository. `.easignore` excludes dependencies and private files; the local `.env` supplies the public Supabase client settings. Never put a service-role key in that file.
5. Install the resulting APK in BlueStacks. Then start Metro with `npm run start -- --dev-client` and connect the installed development app to the server. Keep BlueStacks and the laptop on the same network; if LAN discovery fails, try `npm run start -- --tunnel`.

Rebuild and reinstall only after changing native dependencies, app configuration, or Android permissions. Sign in with a driver account that has the driver role and an assigned shuttle; create a student booking in the web app to test ride actions. Use BlueStacks location controls to simulate GPS if available. Test screen-locked tracking and battery behavior on a physical phone before relying on them in production.

### Distribute through Google Play closed testing

The Play Store testing route avoids sideloading the APK. EAS builds an Android App Bundle (`.aab`); upload it to a Google Play Console **Closed testing** release, add testers by email, and share the Play opt-in link. Testers accept the invitation and install/update LMUShuttles Driver directly from Google Play.

1. Make sure a Google Play Console developer account exists and the app has been created with package name `com.landride.driver`.
2. From `mobile/driver/`, run `npm run build:production` to create the signed production bundle with EAS. The build script runs EAS without Git; `.easignore` excludes dependencies and private files. Only the Supabase URL and public anon key belong in the driver build environment—never use a service-role key.
3. In Play Console, create a Closed testing track, upload the `.aab` from the EAS build, complete the required app-content and Data safety declarations, add tester email addresses, and submit the release for review.
4. Once Google approves the test, copy the tester opt-in URL from Play Console and send it to the invited testers. They must use the Google account that was added to the test.

Before submission, prepare a public privacy-policy URL, link it both from the app and the Play listing, create store listing text and graphics, and provide app-access instructions/test credentials. The store description must clearly disclose that background location is used while a driver is online so students can find their shuttle. The app now displays an in-app disclosure before requesting that permission. Google reviews background-location use separately, so approval is not guaranteed. Complete the Play Console background-location declaration accurately and provide any requested demonstration video.

The driver app shows rides assigned to the driver's vehicle, with actions to accept, decline, start, complete, or mark a no-show. Going online opens (or reuses) an active/scheduled trip for the assigned vehicle; students see it while the driver's location is online and fresh. Online mode requests foreground and background location permission, then sends updates on a five-second interval with an Android foreground service notification. Use an Expo development build or EAS build for background tracking; Expo Go does not support all required native location behavior. Field-test screen-locked tracking and battery optimization settings on the actual driver phones before relying on them for a shift.

Next milestone: test the student and driver flows against your Supabase project, then field-test Android background tracking on a driver phone.

## Pilot constraints

- Keep student use browser based and responsive for laptops and Wi-Fi-only phones.
- Do not use a student's device location to choose pickup or destination.
- Keep the configured campus boundary aligned with the university-approved service area; out-of-boundary points are rejected server-side.
- Field test Android background tracking on the actual driver phones before relying on it for a full shift.
