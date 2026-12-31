import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function createAdminClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase function credentials are not configured.');
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export function getOtpPepper(): string {
  const pepper = Deno.env.get('OTP_PEPPER');
  if (!pepper || pepper.length < 32) {
    throw new Error('OTP_PEPPER must contain at least 32 characters.');
  }
  return pepper;
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function generateOtpSalt(): string {
  return randomHex(16);
}

export function generateOtpCode(): string {
  const range = 0x1_0000_0000;
  const limit = Math.floor(range / 1_000_000) * 1_000_000;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return String(value[0] % 1_000_000).padStart(6, '0');
}

export async function hashOtp(email: string, salt: string, code: string, pepper: string): Promise<string> {
  const material = new TextEncoder().encode(`${email}:${salt}:${code}:${pepper}`);
  const digest = await crypto.subtle.digest('SHA-256', material);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isLocalSupabase(url: string): boolean {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(url);
}

export async function deliverOtpCode(email: string, code: string): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const local = isLocalSupabase(supabaseUrl);
  const provider = Deno.env.get('OTP_DELIVERY_PROVIDER')?.trim().toLowerCase()
    || (local ? 'console' : 'resend');

  if (provider === 'console') {
    if (!local) throw new Error('Console OTP delivery is only allowed for local Supabase.');
    console.info(`Local development OTP for ${email}: ${code}`);
    return;
  }

  if (provider !== 'resend') {
    throw new Error('Unsupported OTP delivery provider.');
  }

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('OTP_FROM_EMAIL');
  if (!apiKey || !from) {
    throw new Error('Resend OTP delivery is not configured.');
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: 'Your SalesTrack sign-in code',
      text: `Your SalesTrack sign-in code is ${code}. It expires in 5 minutes. If you did not request this code, ignore this email.`,
      html: `<p>Your SalesTrack sign-in code is <strong>${code}</strong>.</p><p>It expires in 5 minutes. If you did not request this code, ignore this email.</p>`,
    }),
  });
  if (!response.ok) {
    throw new Error(`OTP email provider returned HTTP ${response.status}.`);
  }
}
