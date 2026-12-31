import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CreateUserPayload {
  full_name: string;
  email: string;
  temporary_password: string;
  role: 'Admin' | 'Sales Representative' | 'Sales Manager' | 'Senior Approver' | 'Finance Executive';
  department_id?: string | null;
  manager_id?: string | null;
  senior_approver_id?: string | null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verify caller identity & Admin RBAC using caller JWT
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authErr } = await userClient.auth.getUser();
    if (authErr || !authData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: callerProfile } = await adminClient
      .from('users_profile')
      .select('role, is_active')
      .eq('id', authData.user.id)
      .single();

    if (!callerProfile || callerProfile.role !== 'Admin' || !callerProfile.is_active) {
      return new Response(JSON.stringify({ error: 'Forbidden: Admin role required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload: CreateUserPayload = await req.json();
    if (!payload.email || !payload.full_name || !payload.temporary_password || !payload.role) {
      return new Response(JSON.stringify({ error: 'Missing required fields' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Provision Auth user via service_role
    const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
      email: payload.email.trim().toLowerCase(),
      password: payload.temporary_password,
      email_confirm: true,
      user_metadata: { full_name: payload.full_name.trim(), role: payload.role },
    });

    if (createAuthErr || !createdAuth.user) {
      return new Response(JSON.stringify({ error: createAuthErr?.message ?? 'Auth provisioning failed' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 3. Insert users_profile with must_change_password = true
    const { data: profile, error: profileErr } = await adminClient
      .from('users_profile')
      .insert({
        id: createdAuth.user.id,
        full_name: payload.full_name.trim(),
        email: payload.email.trim().toLowerCase(),
        role: payload.role,
        department_id: payload.department_id ?? null,
        manager_id: payload.manager_id ?? null,
        senior_approver_id: payload.senior_approver_id ?? null,
        is_active: true,
        must_change_password: true,
      })
      .select()
      .single();

    if (profileErr) {
      await adminClient.auth.admin.deleteUser(createdAuth.user.id);
      return new Response(JSON.stringify({ error: profileErr.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 4. Write immutable audit log
    await adminClient.from('audit_logs').insert({
      user_id: authData.user.id,
      action: 'ADMIN_CREATE_USER',
      entity_type: 'users_profile',
      entity_id: createdAuth.user.id,
      new_values: { email: profile.email, role: profile.role, department_id: profile.department_id },
    });

    return new Response(JSON.stringify({ user: profile }), {
      status: 201,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
