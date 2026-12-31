
## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Supabase email-code sign-in

Email-code sign-in is an optional alternative to the existing password login and
requires a live Supabase project. It does not replace password login or local demo
accounts.

Before deploying the Edge Functions, review and apply
`supabase/migrations/202701010001_otp_auth.sql` to the Supabase project using the
SQL Editor or your normal migration workflow. The app does not apply migrations.
This migration adds only `otp_codes` and two service-role-only RPCs; clients have
no table privileges or RLS policies.

Deploy both functions:

```text
supabase functions deploy send-otp
supabase functions deploy verify-otp
```

Configure these Edge Function secrets:

- `OTP_PEPPER`: a random secret with at least 32 characters; keep it private and
  consistent across function instances.
- `OTP_DELIVERY_PROVIDER`: `resend` in production; `console` is accepted only
  when `SUPABASE_URL` points to localhost.
- `RESEND_API_KEY` and `OTP_FROM_EMAIL`: required when using Resend.

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to deployed Edge
Functions. Do not expose the service-role key or `OTP_PEPPER` to the browser.
For local development, start Supabase locally, set `OTP_PEPPER` and
`OTP_DELIVERY_PROVIDER=console` for the functions, and read the code from the
local Edge Function log. Production logs never include OTP values.

The frontend still needs its existing public `SUPABASE_URL` and
`SUPABASE_ANON_KEY` configuration. On the login page choose **Email code**,
request a code, then submit it before the 5-minute expiry. The UI enforces the
60-second resend countdown; the database enforces cooldowns, expiration, and a
maximum of five verification attempts. Successful verification exchanges the
code server-side for a genuine Supabase Auth session.
