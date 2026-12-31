import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

/**
 * Computes the cutoff timestamp N working days (Mon–Fri) before `now`.
 */
function subtractWorkingDays(from: Date, workingDays: number): Date {
  const cursor = new Date(from.getTime());
  let remaining = workingDays;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return cursor;
}

Deno.serve(async (req: Request) => {
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Optional cron secret guard when invoked externally
    const cronSecret = Deno.env.get('CRON_SECRET');
    if (cronSecret && req.headers.get('x-cron-secret') !== cronSecret) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }

    // Read configurable escalation working days (default: 5)
    const { data: setting } = await adminClient
      .from('system_settings')
      .select('value')
      .eq('key', 'approval_escalation_working_days')
      .maybeSingle();

    const escalationDays = Number(setting?.value ?? 5) || 5;
    const cutoffIso = subtractWorkingDays(new Date(), escalationDays).toISOString();

    // Find Submitted claims overdue beyond N working days
    const { data: overdueClaims, error: fetchErr } = await adminClient
      .from('expense_claims')
      .select(`
        id,
        claim_number,
        total_amount,
        submitted_at,
        employee_id,
        employee:users_profile!expense_claims_employee_id_fkey(id, full_name, manager_id, senior_approver_id)
      `)
      .eq('status', 'Submitted')
      .lt('submitted_at', cutoffIso);

    if (fetchErr) throw fetchErr;

    const escalatedIds: string[] = [];

    for (const claim of overdueClaims ?? []) {
      const { error: updateErr } = await adminClient
        .from('expense_claims')
        .update({ status: 'Pending Level 2' })
        .eq('id', claim.id)
        .eq('status', 'Submitted');

      if (updateErr) continue;
      escalatedIds.push(claim.id);

      const emp = Array.isArray(claim.employee) ? claim.employee[0] : claim.employee;
      const notificationsToInsert: Array<Record<string, unknown>> = [];

      if (emp?.senior_approver_id) {
        notificationsToInsert.push({
          user_id: emp.senior_approver_id,
          title: 'Auto-Escalated Overdue Claim',
          message: `Claim ${claim.claim_number} (₹${claim.total_amount}) exceeded ${escalationDays} working days at Level 1 and was escalated to Level 2.`,
          entity_type: 'expense_claim',
          entity_id: claim.id,
        });
      }
      if (emp?.manager_id) {
        notificationsToInsert.push({
          user_id: emp.manager_id,
          title: 'Claim Escalated Due to SLA Timeout',
          message: `Claim ${claim.claim_number} moved to Senior Approver after ${escalationDays} working days.`,
          entity_type: 'expense_claim',
          entity_id: claim.id,
        });
      }

      if (notificationsToInsert.length > 0) {
        await adminClient.from('notifications').insert(notificationsToInsert);
      }

      await adminClient.from('audit_logs').insert({
        user_id: null,
        action: 'CLAIM_AUTO_ESCALATED_SLA',
        entity_type: 'expense_claim',
        entity_id: claim.id,
        old_values: { status: 'Submitted', submitted_at: claim.submitted_at },
        new_values: { status: 'Pending Level 2', escalation_working_days: escalationDays },
      });
    }

    return new Response(
      JSON.stringify({
        escalated_count: escalatedIds.length,
        escalated_ids: escalatedIds,
        cutoff_iso: cutoffIso,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
