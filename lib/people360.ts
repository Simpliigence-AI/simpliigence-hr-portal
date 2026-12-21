import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Employee 360 — server-side assembly.
 *
 * One person, every system we have:
 *   HR portal  (this project)        record, reviews, appraisal, certs, documents
 *   Cockpit    (Project Planner)     time + notes, projects, pods, tickets, ticket mail
 *   Hub        (same DB as HR)       last seen, kudos, Ask questions
 *   Microsoft 365 (Graph, app-only)  photo, calendar, Teams chats
 *   Meeting notes                    person_meeting_notes (filled by a sync job)
 *
 * Every source is fetched independently and fails on its own: one broken
 * source shows as a notice in its section, never as a blank page.
 */

export const ADMIN_EMAIL = 'raghu.seetharam@simpliigence.com';

/* ── clients ─────────────────────────────────────────────────────── */

export function hrAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

function cockpit(): SupabaseClient | null {
  const key = process.env.DELIVERY_SUPABASE_SERVICE_KEY;
  if (!key) return null;
  return createClient(
    process.env.DELIVERY_SUPABASE_URL ?? 'https://mhmxlubithnidopmkwgt.supabase.co',
    key,
    { auth: { persistSession: false } },
  );
}

/* ── types ───────────────────────────────────────────────────────── */

export type SourceState = { ok: boolean; note?: string };

type Emp = Record<string, unknown> & {
  id: string; name: string; manager: string | null; ms_email: string | null;
  ms_user_id: string | null; photo_url: string | null; active: boolean | null;
};

export type Viewer = { email: string; role: 'admin' | 'super_manager' | 'manager' | 'viewer' };

/* ── access ──────────────────────────────────────────────────────── */

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** Everyone below `managerName`, any depth. */
function reportingChain(all: Emp[], managerName: string): Set<string> {
  const out = new Set<string>();
  const queue = [norm(managerName)];
  const seen = new Set<string>();
  while (queue.length) {
    const m = queue.shift()!;
    if (seen.has(m)) continue;
    seen.add(m);
    for (const e of all) {
      if (norm(e.manager) === m && !out.has(e.id)) {
        out.add(e.id);
        queue.push(norm(e.name));
      }
    }
  }
  return out;
}

/**
 * Admin and super manager: anyone. Manager: their reporting chain only.
 * Viewer: nobody. Returns null when allowed, or a reason when not.
 */
export async function checkAccess(hr: SupabaseClient, viewer: Viewer, target: Emp): Promise<string | null> {
  if (viewer.role === 'admin' || viewer.role === 'super_manager') return null;
  if (viewer.role !== 'manager') return 'Your role does not include employee 360 views.';

  const { data: all } = await hr.from('employees').select('id,name,manager,ms_email,ms_user_id,photo_url,active');
  const people = (all ?? []) as Emp[];
  const me = people.find((p) => norm(p.ms_email) === norm(viewer.email));
  if (!me) return 'Your login is not linked to an employee record, so your reporting line is unknown.';
  if (me.id === target.id) return null;
  return reportingChain(people, me.name).has(target.id)
    ? null
    : `${target.name} is not in your reporting line.`;
}

/** Fields a manager should not see. HR admins see everything. */
const HR_ONLY_FIELDS = ['salary', 'emergency', 'bgv', 'visa', 'visa_expiry', 'hike'];

/* ── Microsoft Graph ─────────────────────────────────────────────── */

async function graphToken(): Promise<string | null> {
  const { AZURE_TENANT_ID: t, AZURE_CLIENT_ID: c, AZURE_CLIENT_SECRET: s } = process.env;
  if (!t || !c || !s) return null;
  const res = await fetch(`https://login.microsoftonline.com/${t}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: c, client_secret: s,
      scope: 'https://graph.microsoft.com/.default',
    }),
  });
  if (!res.ok) return null;
  return ((await res.json()) as { access_token: string }).access_token;
}

type GraphResult<T> = { ok: true; data: T } | { ok: false; status: number; note: string };

async function graph<T>(token: string, path: string, permission: string): Promise<GraphResult<T>> {
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="India Standard Time"' },
    cache: 'no-store',
  });
  if (res.ok) return { ok: true, data: (await res.json()) as T };
  const note =
    res.status === 403
      ? `Microsoft 365 needs the ${permission} application permission (with admin consent) on the HR portal's Azure app.`
      : res.status === 404
        ? 'No Microsoft 365 mailbox for this person.'
        : `Microsoft 365 returned ${res.status}.`;
  return { ok: false, status: res.status, note };
}

/** Pull the M365 photo into storage the first time someone's 360 is opened. */
async function fillPhoto(hr: SupabaseClient, token: string, emp: Emp): Promise<string | null> {
  if (emp.photo_url || !emp.ms_user_id) return emp.photo_url;
  try {
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${emp.ms_user_id}/photo/$value`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const path = `${emp.id}.jpg`;
    const { error } = await hr.storage.from('avatars').upload(path, buf, { contentType: 'image/jpeg', upsert: true });
    if (error) return null;
    const url = `${hr.storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
    await hr.from('employees').update({ photo_url: url }).eq('id', emp.id);
    return url;
  } catch {
    return null;
  }
}

/* ── helpers ─────────────────────────────────────────────────────── */

const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

function businessDaysBetween(from: Date, to: Date): number {
  let n = 0;
  for (const d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    const w = d.getDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/** Name variants as people type them in the Cockpit: "Sujatha Neelakannan", "Sujatha N". */
function nameVariants(name: string): string[] {
  const parts = name.trim().split(/\s+/);
  const v = new Set([name.trim()]);
  if (parts.length > 1) v.add(`${parts[0]} ${parts[parts.length - 1][0]}`);
  return Array.from(v);
}

const clip = (s: unknown, n = 280) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Teams message previews arrive as HTML: strip entities like &nbsp; &amp; &#39;. */
function decodeHtml(s: string): string {
  const named: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m);
}

async function settle<T>(p: PromiseLike<T>): Promise<T | { __error: string }> {
  try { return await p; } catch (e) { return { __error: (e as Error).message }; }
}

/* ── main ────────────────────────────────────────────────────────── */

export async function build360(hr: SupabaseClient, viewer: Viewer, emp: Emp) {
  const email = norm(emp.ms_email);
  const isHR = viewer.role === 'admin' || viewer.role === 'super_manager';
  const sources: Record<string, SourceState> = {};

  /* HR record — strip HR-only fields for managers */
  const record: Record<string, unknown> = { ...emp };
  if (!isHR) for (const f of HR_ONLY_FIELDS) delete record[f];

  /* ── HR + Hub, in parallel ── */
  const [mgr, reports, reviews, certs, docs, appraisals, targets, hubUser, kudos, asks, notes, history] =
    await Promise.all([
      emp.manager
        ? hr.from('employees').select('id,name,role,photo_url').ilike('name', String(emp.manager)).limit(1)
        : Promise.resolve({ data: [] }),
      hr.from('employees').select('id,name,role,photo_url').eq('active', true).ilike('manager', emp.name),
      hr.from('monthly_reviews')
        .select('review_month,manager_name,project,mood,score,composite_score,achievements,overall_feedback')
        .eq('employee_id', emp.id).order('review_month', { ascending: false }).limit(6),
      hr.from('certifications').select('cert_name,issuer,issued_date,expiry_date,status')
        .eq('employee_id', emp.id).order('issued_date', { ascending: false }),
      hr.from('employee_documents').select('id,name,doc_type,created_at,sharepoint_url,url,uploaded_by,review_status,review_note')
        .eq('employee_id', emp.id).order('created_at', { ascending: false }),
      hr.from('appraisals')
        .select('stage,status,final_score,rating_band,hr_adjusted_band,nine_box,released_at,created_at,appraisal_cycles(name)')
        .eq('employee_id', emp.id).order('created_at', { ascending: false }).limit(1),
      hr.from('employee_targets').select('default_targets,updated_at').eq('employee_id', emp.id).maybeSingle(),
      email ? hr.from('intranet_users').select('first_seen,last_seen,visits').ilike('email', email).maybeSingle()
            : Promise.resolve({ data: null }),
      email ? hr.from('intranet_kudos').select('from_name,from_email,to_name,to_email,message,created_at')
                .or(`to_email.ilike.${email},from_email.ilike.${email}`)
                .order('created_at', { ascending: false }).limit(10)
            : Promise.resolve({ data: [] }),
      email ? hr.from('intranet_knowledge_queries').select('question,created_at', { count: 'exact' })
                .ilike('asked_by', email).order('created_at', { ascending: false }).limit(5)
            : Promise.resolve({ data: [], count: 0 }),
      email ? hr.from('person_meeting_notes').select('meeting_at,title,summary,source')
                .ilike('person_email', email).order('meeting_at', { ascending: false }).limit(10)
            : Promise.resolve({ data: [], error: null }),
      hr.from('employee_profile_entries').select('id,kind,title,org,start_date,end_date,summary')
        .eq('employee_id', emp.id).order('start_date', { ascending: false, nullsFirst: false }),
    ]);

  sources.hr = { ok: true };
  sources.hub = email ? { ok: true } : { ok: false, note: 'No work email on file, so Hub activity cannot be matched.' };
  const notesErr = (notes as { error?: { message: string } | null }).error;
  sources.meetings = notesErr
    ? { ok: false, note: 'Meeting-notes table is not set up yet.' }
    : { ok: true, note: (notes.data ?? []).length ? undefined : 'No meeting notes synced for this person yet.' };

  /* ── Cockpit ── */
  const dl = cockpit();
  let work: Record<string, unknown> = {};
  if (!dl) {
    sources.cockpit = { ok: false, note: 'DELIVERY_SUPABASE_SERVICE_KEY is not set on the HR portal.' };
  } else {
    const variants = nameVariants(emp.name);
    const nameOr = (cols: string[]) =>
      cols.flatMap((c) => variants.map((v) => `${c}.ilike.${v.replace(/[,()]/g, '')}`)).join(',');

    const since90 = daysAgo(90);
    const [time, assignments, pods, projects, tickets, mail] = await Promise.all([
      email
        ? settle(dl.from('time_entries').select('work_date,project_name,hours,billable,notes,status')
            .ilike('employee_email', email).gte('work_date', since90).order('work_date', { ascending: false }).limit(2000))
        : Promise.resolve({ data: [] }),
      settle(dl.from('forecast_assignments').select('project,role,updated_at').or(nameOr(['employee_name']))),
      settle(dl.from('project_team_pods').select('pod,updated_at').or(nameOr(['employee_name']))),
      settle(dl.from('delivery_projects').select('id,name,client,status,health,pm,delivery_lead,architect,current_end,summary')
        .or(nameOr(['pm', 'delivery_lead', 'architect']))),
      email
        ? settle(dl.from('tickets').select('ticket_number,subject,status,priority,account,created_time,resolved_at,hours_logged')
            .ilike('assignee_email', email).order('created_time', { ascending: false }).limit(15))
        : Promise.resolve({ data: [] }),
      email
        ? settle(dl.from('ticket_messages').select('ticket_id,subject,body_text,received_at,direction')
            .ilike('from_email', email).order('received_at', { ascending: false }).limit(10))
        : Promise.resolve({ data: [] }),
    ]);

    const rows = <T,>(r: unknown): T[] =>
      r && typeof r === 'object' && 'data' in r ? (((r as { data: T[] | null }).data) ?? []) : [];
    const err = [time, assignments, pods, projects, tickets, mail].find(
      (r) => r && typeof r === 'object' && ('__error' in r || (r as { error?: unknown }).error),
    );
    sources.cockpit = err
      ? { ok: false, note: 'Some Cockpit data could not be read.' }
      : email ? { ok: true } : { ok: false, note: 'No work email on file, so time entries and tickets cannot be matched.' };

    type T = { work_date: string; project_name: string | null; hours: number; billable: boolean | null; notes: string | null; status: string | null };
    const entries = rows<T>(time).filter((e) => e.status !== 'draft' && e.status !== 'rejected');
    const since30 = daysAgo(30);
    const last30 = entries.filter((e) => e.work_date >= since30);
    const hrs = (xs: T[]) => xs.reduce((a, e) => a + Number(e.hours || 0), 0);
    const expected30 = businessDaysBetween(new Date(Date.now() - 30 * 864e5), new Date()) * 8;

    const byProject = new Map<string, { hours: number; billable: number; last: string }>();
    for (const e of entries) {
      const k = e.project_name || 'Unassigned';
      const p = byProject.get(k) ?? { hours: 0, billable: 0, last: e.work_date };
      p.hours += Number(e.hours || 0);
      if (e.billable) p.billable += Number(e.hours || 0);
      if (e.work_date > p.last) p.last = e.work_date;
      byProject.set(k, p);
    }

    // last 12 ISO weeks, oldest first
    const weeks: { week: string; hours: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const start = new Date(Date.now() - (i * 7 + new Date().getDay()) * 864e5);
      const s = start.toISOString().slice(0, 10);
      const e = new Date(start.getTime() + 6 * 864e5).toISOString().slice(0, 10);
      weeks.push({ week: s, hours: hrs(entries.filter((x) => x.work_date >= s && x.work_date <= e)) });
    }

    const projRows = rows<Record<string, string>>(projects).map((p) => {
      const role = [['pm', 'PM'], ['delivery_lead', 'Delivery lead'], ['architect', 'Architect']]
        .filter(([c]) => variants.some((v) => norm(p[c]) === norm(v))).map(([, l]) => l);
      return { ...p, summary: clip(p.summary, 220), my_role: role.join(', ') || 'Team' };
    });

    work = {
      hours30: Math.round(hrs(last30) * 10) / 10,
      billable30: Math.round(hrs(last30.filter((e) => e.billable)) * 10) / 10,
      expected30,
      lastEntry: entries[0]?.work_date ?? null,
      weeks,
      projects: Array.from(byProject.entries())
        .map(([name, v]) => ({ name, ...v, hours: Math.round(v.hours * 10) / 10, billable: Math.round(v.billable * 10) / 10 }))
        .sort((a, b) => b.hours - a.hours).slice(0, 8),
      recentWork: entries.filter((e) => e.notes && e.notes.trim()).slice(0, 12)
        .map((e) => ({ date: e.work_date, project: e.project_name, hours: e.hours, note: clip(e.notes, 240) })),
      assignments: rows<Record<string, string>>(assignments)
        .map((a) => ({ project: a.project, role: a.role, updated_at: a.updated_at })),
      pods: rows<Record<string, string>>(pods).map((p) => p.pod),
      deliveryProjects: projRows,
      tickets: rows<Record<string, unknown>>(tickets),
      ticketMail: rows<Record<string, string>>(mail)
        .map((m) => ({ subject: m.subject, at: m.received_at, snippet: clip(m.body_text, 260), ticket_id: m.ticket_id })),
    };
  }

  /* ── Microsoft 365 ── */
  let photo = emp.photo_url;
  let calendar: unknown[] = [];
  let chats: unknown[] = [];
  const token = await graphToken().catch(() => null);
  if (!token) {
    sources.calendar = sources.teams = { ok: false, note: 'Microsoft 365 is not configured on the HR portal.' };
  } else if (!emp.ms_user_id) {
    sources.calendar = sources.teams = { ok: false, note: 'Not linked to a Microsoft 365 account — run Teams Sync.' };
  } else {
    photo = await fillPhoto(hr, token, emp);
    const start = new Date(Date.now() - 14 * 864e5).toISOString();
    const end = new Date(Date.now() + 7 * 864e5).toISOString();
    const [cal, ch] = await Promise.all([
      graph<{ value: Record<string, unknown>[] }>(token,
        `/users/${emp.ms_user_id}/calendarView?startDateTime=${start}&endDateTime=${end}` +
        `&$select=subject,start,end,organizer,attendees,isOnlineMeeting,sensitivity,isCancelled&$orderby=start/dateTime desc&$top=40`,
        'Calendars.Read'),
      graph<{ value: Record<string, unknown>[] }>(token,
        `/users/${emp.ms_user_id}/chats?$expand=lastMessagePreview&$top=20`,
        'Chat.Read.All'),
    ]);

    if (cal.ok) {
      sources.calendar = { ok: true };
      calendar = cal.data.value.filter((m) => !m.isCancelled).map((m) => {
        const priv = m.sensitivity && m.sensitivity !== 'normal';
        const attendees = (m.attendees as unknown[] | undefined)?.length ?? 0;
        return {
          subject: priv ? 'Private meeting' : m.subject,
          start: (m.start as { dateTime: string }).dateTime,
          organizer: priv ? null : (m.organizer as { emailAddress?: { name?: string } })?.emailAddress?.name,
          attendees, online: m.isOnlineMeeting,
        };
      });
    } else sources.calendar = { ok: false, note: cal.note };

    if (ch.ok) {
      sources.teams = { ok: true };
      // Group and meeting chats show topic and the latest message.
      // 1:1 chats show only that they happened — their content stays private.
      chats = ch.data.value
        .map((c) => {
          const lm = c.lastMessagePreview as { createdDateTime?: string; body?: { content?: string }; from?: { user?: { displayName?: string } } } | null;
          const oneOnOne = c.chatType === 'oneOnOne';
          return {
            type: c.chatType,
            topic: oneOnOne ? '1:1 chat' : (c.topic || 'Group chat'),
            at: lm?.createdDateTime ?? c.lastUpdatedDateTime,
            from: oneOnOne ? null : lm?.from?.user?.displayName ?? null,
            preview: oneOnOne ? null : clip(decodeHtml(String(lm?.body?.content ?? '').replace(/<[^>]+>/g, ' ')), 200),
          };
        })
        .sort((a, b) => String(b.at).localeCompare(String(a.at)))
        .slice(0, 12);
    } else sources.teams = { ok: false, note: ch.note };
  }

  /* ── signals: "how are they doing" ── */
  const rv = (reviews.data ?? []) as { review_month: string; score: number | null; composite_score: number | null; mood: string | null }[];
  const score = (r?: (typeof rv)[number]) => (r ? Number(r.composite_score ?? r.score ?? NaN) : NaN);
  const certRows = (certs.data ?? []) as { expiry_date: string | null }[];
  const soon = daysAgo(-60);
  const today = daysAgo(0);
  const hub = hubUser.data as { last_seen: string | null; visits: number | null } | null;
  const kudosRows = (kudos.data ?? []) as { to_email: string | null; created_at: string }[];

  const signals = {
    utilisation: work.expected30 ? Math.round((Number(work.billable30 ?? 0) / Number(work.expected30)) * 100) : null,
    loggedPct: work.expected30 ? Math.round((Number(work.hours30 ?? 0) / Number(work.expected30)) * 100) : null,
    lastTimesheet: (work.lastEntry as string | null) ?? null,
    reviewScore: Number.isFinite(score(rv[0])) ? score(rv[0]) : null,
    reviewDelta: Number.isFinite(score(rv[0])) && Number.isFinite(score(rv[1])) ? score(rv[0]) - score(rv[1]) : null,
    reviewMonth: rv[0]?.review_month ?? null,
    mood: rv[0]?.mood ?? null,
    appraisal: (appraisals.data ?? [])[0] ?? null,
    certs: certRows.length,
    certsExpiring: certRows.filter((c) => c.expiry_date && c.expiry_date >= today && c.expiry_date <= soon).length,
    hubLastSeen: hub?.last_seen ?? null,
    kudosReceived90: kudosRows.filter((k) => norm(k.to_email) === email && k.created_at >= daysAgo(90)).length,
  };

  /* onboarding kit (filled by the employee in the Hub → My Profile) */
  const KIT_DOCS = ['ID Proof', 'Address Proof', 'Education Certificate', 'Previous Employment', 'Signed Offer Letter'];
  const docRows = (docs.data ?? []) as { doc_type: string; review_status: string | null }[];
  const latestKit = new Map<string, string | null>();
  for (const d of docRows) if (KIT_DOCS.includes(d.doc_type) && !latestKit.has(d.doc_type)) latestKit.set(d.doc_type, d.review_status);
  const historyRows = history.data ?? [];
  const kit = {
    docs: KIT_DOCS.map((t) => ({ type: t, status: latestKit.has(t) ? (latestKit.get(t) ?? 'approved') : 'missing' })),
    pendingReview: docRows.filter((d) => d.review_status === 'pending').length,
    hasPhoto: !!photo,
    historyCount: historyRows.length,
    skills: ((emp as { skills?: string[] | null }).skills ?? []).length,
  };

  return {
    person: { ...record, photo_url: photo },
    kit,
    history: historyRows,
    viewerIsHR: isHR,
    manager: (mgr.data ?? [])[0] ?? null,
    reports: reports.data ?? [],
    signals,
    hr: {
      reviews: reviews.data ?? [],
      certifications: certs.data ?? [],
      documents: docs.data ?? [],
      targets: targets.data ?? null,
    },
    work,
    m365: { calendar, chats },
    hub: {
      lastSeen: hub?.last_seen ?? null,
      visits: hub?.visits ?? 0,
      kudos: kudos.data ?? [],
      asks: asks.data ?? [],
      askCount: (asks as { count?: number | null }).count ?? 0,
    },
    meetings: notesErr ? [] : notes.data ?? [],
    sources,
  };
}
