import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = req.headers.get('Authorization') ?? '';
    const callerClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: authError } = await callerClient.auth.getUser();
    if (authError || !user) return Response.json({ error: 'يجب تسجيل الدخول أولاً' }, { status: 401, headers: cors });

    const admin = createClient(url, service);
    const { data: profile } = await admin.from('profiles').select('role,is_active').eq('id', user.id).maybeSingle();
    if (profile?.role !== 'admin' || profile?.is_active === false) {
      return Response.json({ error: 'هذه العملية متاحة لمدير الفريق فقط' }, { status: 403, headers: cors });
    }

    const body = await req.json();
    const action = body.action;
    if (action === 'create') {
      const full_name = String(body.full_name ?? '').trim();
      const username = String(body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      if (!full_name || !/^[a-zA-Z0-9._-]{3,30}$/.test(username) || password.length < 8) {
        return Response.json({ error: 'أدخل اسماً واسم مستخدم من 3 أحرف على الأقل وكلمة مرور من 8 أحرف على الأقل' }, { status: 400, headers: cors });
      }
      const { data: exists } = await admin.from('profiles').select('id').ilike('username', username).maybeSingle();
      if (exists) return Response.json({ error: 'اسم المستخدم مستخدم مسبقاً' }, { status: 409, headers: cors });
      const email = `${username}@refaq.invalid`;
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { full_name, username },
      });
      if (error || !data.user) throw error ?? new Error('تعذر إنشاء الحساب');
      const { error: updateError } = await admin.from('profiles').update({ full_name, username, role: 'member', is_active: true }).eq('id', data.user.id);
      if (updateError) {
        await admin.auth.admin.deleteUser(data.user.id);
        throw updateError;
      }
      const permissions = {
        member_id: data.user.id,
        can_view_team: false,
        can_send_messages: body.can_send_messages !== false,
        can_create_tasks: body.can_create_tasks === true,
        can_manage_members: false,
      };
      const { error: permError } = await admin.from('member_permissions').upsert(permissions);
      if (permError) throw permError;
      return Response.json({ ok: true, member_id: data.user.id }, { headers: cors });
    }

    if (action === 'archive') {
      const member_id = String(body.member_id ?? '');
      if (!member_id || member_id === user.id) return Response.json({ error: 'معرّف عضو غير صالح' }, { status: 400, headers: cors });
      const { error } = await admin.from('profiles').update({ is_active: false }).eq('id', member_id).eq('role', 'member');
      if (error) throw error;
      await admin.auth.admin.updateUserById(member_id, { ban_duration: '876000h' });
      return Response.json({ ok: true }, { headers: cors });
    }

    return Response.json({ error: 'عملية غير معروفة' }, { status: 400, headers: cors });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'حدث خطأ غير متوقع' }, { status: 500, headers: cors });
  }
});
