import {
  createAdminClient,
  corsHeaders,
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
    const code = typeof payload === 'object' && payload !== null && 'code' in payload
      && typeof payload.code === 'string'
      ? payload.code
      : '';
    if (!email) return jsonResponse({ error: 'Invalid or expired sign-in code.' }, 400);

    const admin = createAdminClient();
    const { data: profile, error: profileError } = await admin
      .from('users_profile')
      .select('id')
      .eq('email', email)
      .eq('is_active', true)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile) return jsonResponse({ error: 'Invalid or expired sign-in code.' }, 400);

    const { data: otp, error: otpError } = await admin
      .from('otp_codes')
      .select('salt')
      .eq('email', email)
      .maybeSingle();
    if (otpError) throw otpError;
    if (!otp) return jsonResponse({ error: 'Invalid or expired sign-in code.' }, 400);

    const candidateHash = await hashOtp(email, otp.salt, code, getOtpPepper());
    const { data: verification, error: verificationError } = await admin.rpc('salestrack_verify_otp_attempt', {
      p_email: email,
      p_candidate_hash: candidateHash,
    });
    if (verificationError) throw verificationError;
    if (verification !== 'verified') {
      const messages: Record<string, { error: string; status: number }> = {
        invalid: { error: 'Incorrect sign-in code.', status: 400 },
        expired: { error: 'Sign-in code expired. Request a new code.', status: 410 },
        locked: { error: 'Too many attempts. Request a new code.', status: 429 },
        used: { error: 'This sign-in code has already been used.', status: 409 },
      };
      const result = messages[verification] ?? { error: 'Invalid or expired sign-in code.', status: 400 };
      return jsonResponse({ error: result.error }, result.status);
    }

    const { data: generated, error: generateError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
    });
    if (generateError || !generated.properties.hashed_token) {
      throw generateError ?? new Error('Supabase did not return a magic-link token.');
    }

    const { data: verified, error: verifyError } = await admin.auth.verifyOtp({
      token_hash: generated.properties.hashed_token,
      type: 'magiclink',
    });
    if (verifyError || !verified.session || verified.user?.id !== profile.id) {
      throw verifyError ?? new Error('Supabase did not establish the expected user session.');
    }

    return jsonResponse({ session: verified.session });
  } catch (error) {
    console.error('OTP verification failed:', error instanceof Error ? error.name : 'Unknown error');
    return jsonResponse({ error: 'Unable to verify the sign-in code right now.' }, 500);
  }
});
