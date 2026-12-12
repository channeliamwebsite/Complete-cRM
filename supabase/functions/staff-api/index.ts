// Staff actions that need the service role or provider secrets.
// Auth: caller's Supabase JWT (verify_jwt = true) + an Active staff profile with the right role.
import { adminClient, corsHeaders, env, json } from '../_shared/util.ts';

const ROLES = ['SUPER_ADMIN', 'ADMIN', 'REGISTRATION_TEAM', 'SCANNER_VOLUNTEER', 'MARKETING_TEAM'];
const BAN_FOREVER = '876000h';

type Staff = { id: string; full_name: string; role: string; status: string };
type Body = { action?: string; data?: Record<string, unknown> };

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const sb = adminClient();
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await sb.auth.getUser(jwt);
    if (!auth.user) throw new HttpError(401, 'Sign in required.');
    const { data: me } = await sb.from('staff_profiles').select('id, full_name, role, status').eq('id', auth.user.id).maybeSingle<Staff>();
    if (!me || me.status !== 'Active') throw new HttpError(403, 'No active staff profile.');

    const { action, data = {} } = (await req.json()) as Body;
    let result: unknown;
    if (action === 'upsertStaffUser') result = await upsertStaffUser(sb, me, data);
    else if (action === 'deleteStaffUser') result = await deleteStaffUser(sb, me, data);
    else if (action === 'checkIntegrations') result = await checkIntegrations(sb, me);
    else throw new HttpError(400, 'Unknown action.');
    return json(result, 200, cors);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    return json({ error: status === 500 ? 'Internal error' : (err as Error).message }, status, cors);
  }
});

type Admin = ReturnType<typeof adminClient>;

async function audit(sb: Admin, me: Staff, entityId: string, action: string, details: string) {
  const { data: ws } = await sb.from('workspaces').select('id').limit(1).maybeSingle<{ id: string }>();
  if (!ws) return;
  await sb.from('activities').insert({
    workspace_id: ws.id, entity_type: action.startsWith('Integrations') ? 'integration' : 'team', entity_id: entityId,
    actor_id: me.id, actor_name: me.full_name, action, details,
  });
}

async function upsertStaffUser(sb: Admin, me: Staff, d: Record<string, unknown>) {
  if (me.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only a Super Admin can manage team members.');
  const email = str(d.email).toLowerCase();
  const fullName = str(d.fullName, 120);
  const role = str(d.role);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Valid email required.');
  if (fullName.length < 2) throw new HttpError(400, 'Name required.');
  if (!ROLES.includes(role)) throw new HttpError(400, 'Invalid role.');
  const workspaceIds = Array.isArray(d.workspaceIds) ? d.workspaceIds.map((x) => str(x, 60)).filter(Boolean) : [];
  if (role !== 'SUPER_ADMIN' && !workspaceIds.length) throw new HttpError(400, 'Assign at least one workspace.');
  const status = d.status === 'Inactive' ? 'Inactive' : 'Active';
  let uid = str(d.id, 64);
  let invited = false;

  if (uid) {
    if (uid === me.id && (role !== me.role || status !== 'Active')) {
      throw new HttpError(400, 'You cannot change your own role or deactivate yourself.');
    }
    const { error } = await sb.auth.admin.updateUserById(uid, {
      email,
      user_metadata: { full_name: fullName },
      ban_duration: status === 'Inactive' ? BAN_FOREVER : 'none',
    });
    if (error) throw new HttpError(400, error.message);
  } else {
    const { data: existing } = await sb.from('staff_profiles').select('id').eq('email', email).maybeSingle();
    if (existing) throw new HttpError(409, 'A staff account with this email already exists.');
    // Supabase sends the invite email (configure custom SMTP in Auth settings for production volumes).
    const { data: inv, error } = await sb.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo: env('SITE_URL') || undefined,
    });
    if (error || !inv.user) throw new HttpError(400, error?.message || 'Invite failed.');
    uid = inv.user.id;
    invited = true;
  }

  const profile = {
    id: uid,
    full_name: fullName,
    email,
    phone: str(d.phone, 20),
    role,
    workspace_ids: role === 'SUPER_ADMIN' ? [] : workspaceIds,
    assigned_event_ids: Array.isArray(d.assignedEventIds) ? d.assignedEventIds.map((x) => str(x, 80)) : [],
    status,
  };
  const { data: saved, error } = await sb.from('staff_profiles').upsert(profile).select().single();
  if (error) throw new HttpError(400, error.message);
  await audit(sb, me, uid, invited ? 'Team Member Invited' : 'Team Member Updated', `${fullName} · ${role}`);
  return { ...saved, invite_sent: invited };
}

async function deleteStaffUser(sb: Admin, me: Staff, d: Record<string, unknown>) {
  if (me.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only a Super Admin can remove team members.');
  const uid = str(d.userId, 64);
  if (!uid) throw new HttpError(400, 'userId required.');
  if (uid === me.id) throw new HttpError(400, 'You cannot remove your own account.');
  // Keep the profile for audit history; block sign-in.
  await sb.auth.admin.updateUserById(uid, { ban_duration: BAN_FOREVER });
  await sb.from('staff_profiles').update({ status: 'Inactive' }).eq('id', uid);
  await audit(sb, me, uid, 'Team Member Removed', uid);
  return { ok: true };
}

type Check = { id: string; status: 'connected' | 'configured_unverified' | 'not_connected' | 'error'; message: string };

/** Live provider checks. Only this function may mark an integration 'connected'. */
async function checkIntegrations(sb: Admin, me: Staff) {
  if (me.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only a Super Admin can check integrations.');
  const out: Check[] = [{ id: 'supabase', status: 'connected', message: 'This check ran on a Supabase Edge Function.' }];

  const webSecret = env('WEBSITE_WEBHOOK_SECRET');
  const { count } = await sb.from('registrations').select('id', { count: 'exact', head: true }).eq('source', 'Website');
  out.push({
    id: 'wordpress',
    status: !webSecret ? 'not_connected' : count ? 'connected' : 'configured_unverified',
    message: !webSecret ? 'Set WEBSITE_WEBHOOK_SECRET.' : count ? 'Signed website registrations received.' : 'Secret set; waiting for the first signed website registration.',
  });

  out.push({ id: 'razorpay', status: 'not_connected', message: 'Razorpay is enabled in the payments phase.' });

  const resendKey = env('RESEND_API_KEY');
  if (resendKey && env('EMAIL_FROM')) {
    const r = await fetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${resendKey}` } }).catch(() => null);
    out.push({
      id: 'email',
      status: r?.ok ? 'connected' : r?.status === 401 ? 'configured_unverified' : 'error',
      message: r?.ok ? 'API key accepted by Resend.' : r?.status === 401 ? 'Key may be sending-only; send a test ticket to confirm.' : `Resend error (${r?.status ?? 'network'}).`,
    });
  } else out.push({ id: 'email', status: 'not_connected', message: 'Set RESEND_API_KEY and EMAIL_FROM.' });

  const waToken = env('WHATSAPP_TOKEN');
  const waPhone = env('WHATSAPP_PHONE_NUMBER_ID');
  if (waToken && waPhone) {
    const r = await fetch(`https://graph.facebook.com/v21.0/${waPhone}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${waToken}` },
    }).catch(() => null);
    out.push({
      id: 'whatsapp',
      status: r?.ok ? 'connected' : 'error',
      message: r?.ok ? 'Token and phone number accepted by Meta. Templates must be APPROVED.' : `Meta rejected credentials (${r?.status ?? 'network'}).`,
    });
  } else out.push({ id: 'whatsapp', status: 'not_connected', message: 'Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID.' });

  out.push({ id: 'google_sheets', status: 'not_connected', message: 'Not implemented — use CSV export.' });

  const at = new Date().toISOString();
  for (const c of out) {
    await sb.from('integrations').update({
      status: c.status,
      verification_message: c.message,
      last_verified_at: c.status === 'connected' ? at : null,
    }).eq('id', c.id);
  }
  await audit(sb, me, 'all', 'Integrations Checked', out.map((c) => `${c.id}:${c.status}`).join(', '));
  return out;
}
