import {
  createAdminClient,
  corsHeaders,
  deliverOtpCode,
  generateOtpCode,
  generateOtpSalt,
  getOtpPepper,
  hashOtp,
  jsonResponse,
  normalizeEmail,
} from '../_shared/otp.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const payload: unknown = await req.json();
    const email = normalizeEmail(
      typeof payload === 'object' && payload !== null && 'email' in payload
        ? payload.email
        : null
    );
    if (!email) return jsonResponse({ error: 'Enter a valid email address.' }, 400);

    const admin = createAdminClient();
    const pepper = getOtpPepper();
    const { data: profile, error: profileError } = await admin
      .from('users_profile')
      .select('id')
      .eq('email', email)
      .eq('is_active', true)
      .maybeSingle();
    if (profileError) throw profileError;

    const code = generateOtpCode();
    const salt = generateOtpSalt();
    const otpHash = await hashOtp(email, salt, code, pepper);
    const { data: retryAfter, error: claimError } = await admin.rpc('salestrack_claim_otp_send', {
      p_email: email,
      p_salt: salt,
      p_otp_hash: otpHash,
    });
    if (claimError) throw claimError;

    if (retryAfter > 0) {
      return jsonResponse({ retry_after_seconds: retryAfter });
    }

    if (profile) {
      try {
        await deliverOtpCode(email, code);
      } catch (error) {
        console.error('OTP delivery failed:', error instanceof Error ? error.name : 'Unknown error');
        return jsonResponse({ error: 'Unable to send a sign-in code right now.' }, 503);
      }
    }

    return jsonResponse({ retry_after_seconds: 60 });
  } catch (error) {
    console.error('OTP request failed:', error instanceof Error ? error.name : 'Unknown error');
    return jsonResponse({ error: 'Unable to send a sign-in code right now.' }, 500);
  }
});
