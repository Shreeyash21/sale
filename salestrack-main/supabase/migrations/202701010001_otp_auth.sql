CREATE TABLE public.otp_codes (
  email TEXT PRIMARY KEY,
  otp_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.otp_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.otp_codes TO service_role;

CREATE FUNCTION public.salestrack_claim_otp_send(
  p_email TEXT,
  p_salt TEXT,
  p_otp_hash TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows INTEGER;
  v_retry_after INTEGER;
BEGIN
  INSERT INTO public.otp_codes (
    email, otp_hash, salt, expires_at, last_sent_at, attempts, consumed_at
  )
  VALUES (
    lower(trim(p_email)), p_otp_hash, p_salt, now() + interval '5 minutes', now(), 0, NULL
  )
  ON CONFLICT (email) DO UPDATE SET
    otp_hash = EXCLUDED.otp_hash,
    salt = EXCLUDED.salt,
    expires_at = EXCLUDED.expires_at,
    last_sent_at = EXCLUDED.last_sent_at,
    attempts = 0,
    consumed_at = NULL,
    created_at = now()
  WHERE public.otp_codes.last_sent_at <= now() - interval '60 seconds';

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    RETURN 0;
  END IF;

  SELECT GREATEST(
    1,
    CEIL(EXTRACT(EPOCH FROM (last_sent_at + interval '60 seconds' - now())))::INTEGER
  )
  INTO v_retry_after
  FROM public.otp_codes
  WHERE email = lower(trim(p_email));

  RETURN COALESCE(v_retry_after, 60);
END;
$$;

CREATE FUNCTION public.salestrack_verify_otp_attempt(
  p_email TEXT,
  p_candidate_hash TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_otp public.otp_codes%ROWTYPE;
BEGIN
  SELECT * INTO v_otp
  FROM public.otp_codes
  WHERE email = lower(trim(p_email))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'invalid';
  END IF;
  IF v_otp.consumed_at IS NOT NULL THEN
    RETURN 'used';
  END IF;
  IF v_otp.expires_at <= now() THEN
    RETURN 'expired';
  END IF;
  IF v_otp.attempts >= 5 THEN
    RETURN 'locked';
  END IF;

  IF v_otp.otp_hash = p_candidate_hash THEN
    UPDATE public.otp_codes
    SET attempts = attempts + 1, consumed_at = now()
    WHERE email = v_otp.email;
    RETURN 'verified';
  END IF;

  UPDATE public.otp_codes
  SET attempts = attempts + 1
  WHERE email = v_otp.email;
  RETURN 'invalid';
END;
$$;

REVOKE ALL ON FUNCTION public.salestrack_claim_otp_send(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salestrack_verify_otp_attempt(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salestrack_claim_otp_send(TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.salestrack_verify_otp_attempt(TEXT, TEXT) TO service_role;
