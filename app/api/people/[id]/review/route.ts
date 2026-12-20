import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase-server';
import { ADMIN_EMAIL, hrAdmin } from '@/lib/people360';

export const dynamic = 'force-dynamic';

/**
 * POST /api/people/:id/review  { docId, decision: 'approved' | 'rejected', note? }
 * HR approves or rejects a document an employee uploaded through the Hub
 * onboarding kit. Admins and super managers only. The employee sees the
 * outcome (and the note, if rejected) on Hub → My Profile.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

  const hr = hrAdmin();
  const { data: roleRow } = await hr.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
  const isHR = user.email.toLowerCase() === ADMIN_EMAIL || roleRow?.role === 'admin' || roleRow?.role === 'super_manager';
  if (!isHR) return NextResponse.json({ error: 'Only HR admins can review documents.' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { docId?: string; decision?: string; note?: string };
  if (!body.docId || !['approved', 'rejected'].includes(body.decision ?? ''))
    return NextResponse.json({ error: 'docId and decision (approved | rejected) are required.' }, { status: 400 });
  if (body.decision === 'rejected' && !body.note?.trim())
    return NextResponse.json({ error: 'Say why, so the employee knows what to upload instead.' }, { status: 400 });

  const { data, error } = await hr.from('employee_documents')
    .update({
      review_status: body.decision,
      review_note: body.decision === 'rejected' ? body.note!.trim().slice(0, 500) : null,
      reviewed_by: user.email,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', body.docId)
    .eq('employee_id', decodeURIComponent(params.id)) // scoped to this person
    .select('id,review_status')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Document not found for this person.' }, { status: 404 });
  return NextResponse.json(data);
}
