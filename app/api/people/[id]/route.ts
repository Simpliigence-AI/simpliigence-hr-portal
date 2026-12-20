import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase-server';
import { ADMIN_EMAIL, build360, checkAccess, hrAdmin, type Viewer } from '@/lib/people360';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** GET /api/people/:id — the employee 360. Admins + super managers: anyone; managers: their reporting line. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

  const hr = hrAdmin();
  const { data: roleRow } = await hr.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
  let role = (roleRow?.role as Viewer['role'] | undefined) ?? 'viewer';
  if (user.email.toLowerCase() === ADMIN_EMAIL) role = 'admin';
  const viewer: Viewer = { email: user.email, role };

  const { data: emp } = await hr.from('employees').select('*').eq('id', decodeURIComponent(params.id)).maybeSingle();
  if (!emp) return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });

  const denied = await checkAccess(hr, viewer, emp as never);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });

  try {
    return NextResponse.json(await build360(hr, viewer, emp as never));
  } catch (e) {
    return NextResponse.json({ error: `Could not assemble the 360 view: ${(e as Error).message}` }, { status: 500 });
  }
}
