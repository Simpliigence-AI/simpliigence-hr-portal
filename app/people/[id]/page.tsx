'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { cn, formatDate, getAvatarColor } from '@/lib/utils';

/* ── types (loose: the API is the contract) ─────────────────────── */
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Source = { ok: boolean; note?: string };

/* ── small building blocks ──────────────────────────────────────── */

function Photo({ name, url, size = 96 }: { name: string; url?: string | null; size?: number }) {
  const initials = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} style={{ width: size, height: size }} className="rounded-full object-cover shrink-0 ring-4 ring-white shadow" />
  ) : (
    <div style={{ width: size, height: size, backgroundColor: getAvatarColor(name), fontSize: size / 2.8 }}
      className="rounded-full flex items-center justify-center font-bold text-white shrink-0 ring-4 ring-white shadow">
      {initials}
    </div>
  );
}

function Card({ title, children, source, right }: { title: string; children: React.ReactNode; source?: Source; right?: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {right}
      </div>
      {source && !source.ok && source.note && <Notice>{source.note}</Notice>}
      {children}
    </section>
  );
}

const Notice = ({ children }: { children: React.ReactNode }) => (
  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">{children}</div>
);
const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-gray-400">{children}</p>;

function Tile({ label, value, sub, tone = 'neutral' }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'good' | 'warn' | 'bad' | 'neutral' }) {
  const toneCls = { good: 'text-emerald-600', warn: 'text-amber-600', bad: 'text-red-600', neutral: 'text-gray-900' }[tone];
  return (
    <div className="bg-white rounded-xl border border-gray-200 px-4 py-3 min-w-0">
      <div className="text-[11px] uppercase tracking-wide text-gray-500 truncate">{label}</div>
      <div className={cn('text-xl font-semibold mt-0.5 truncate', toneCls)}>{value}</div>
      {sub && <div className="text-xs text-gray-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

const daysSince = (d?: string | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : null);
const ago = (d?: string | null) => {
  const n = daysSince(d);
  if (n === null) return '—';
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n < 30) return `${n} days ago`;
  return formatDate(d!.slice(0, 10));
};
const when = (d?: string | null) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/* ── page ───────────────────────────────────────────────────────── */

export default function Person360() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [convTab, setConvTab] = useState<'meetings' | 'teams' | 'tickets' | 'notes'>('meetings');

  const [reviewing, setReviewing] = useState<string | null>(null);
  async function review(docId: string, decision: 'approved' | 'rejected') {
    let note: string | undefined;
    if (decision === 'rejected') {
      note = window.prompt('What should they upload instead? (shown to the employee)') ?? undefined;
      if (!note?.trim()) return;
    }
    setReviewing(docId);
    const r = await fetch(`/api/people/${encodeURIComponent(id)}/review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docId, decision, note }),
    });
    const j = await r.json();
    setReviewing(null);
    if (!r.ok) return alert(j.error ?? 'Review failed');
    setData((d) => d && ({
      ...d,
      hr: { ...d.hr, documents: (d.hr.documents as Any[]).map((x) => x.id === docId ? { ...x, review_status: decision, review_note: note ?? null } : x) },
      kit: { ...d.kit, pendingReview: Math.max(0, d.kit.pendingReview - 1) },
    }));
  }

  useEffect(() => {
    fetch(`/api/people/${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
        setData(j);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  if (error)
    return (
      <div className="p-8 max-w-xl">
        <a href="/dossier" className="text-sm text-blue-600">← HR Dossier</a>
        <div className="mt-6 bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">{error}</div>
      </div>
    );
  if (!data)
    return (
      <div className="p-8 animate-pulse space-y-4">
        <div className="h-28 bg-gray-200 rounded-xl" />
        <div className="grid grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-20 bg-gray-200 rounded-xl" />)}</div>
        <div className="h-64 bg-gray-200 rounded-xl" />
      </div>
    );

  const p = data.person as Any;
  const s = data.signals as Any;
  const w = (data.work ?? {}) as Any;
  const src = data.sources as Record<string, Source>;
  const ts = daysSince(s.lastTimesheet);
  const maxWeek = Math.max(8, ...((w.weeks ?? []) as Any[]).map((x) => x.hours));
  const maxProj = Math.max(1, ...((w.projects ?? []) as Any[]).map((x) => x.hours));
  const appraisal = s.appraisal as Any | null;

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-5">
      <a href={`/dossier?emp=${encodeURIComponent(p.id)}`} className="text-sm text-blue-600 hover:underline">← HR Dossier</a>

      {/* ── header ── */}
      <header className="bg-white rounded-xl border border-gray-200 p-6 flex flex-col sm:flex-row gap-6 items-start">
        <Photo name={p.name} url={p.photo_url} />
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">{p.name}</h1>
          <p className="text-gray-600">{[p.job_title || p.role, p.dept].filter(Boolean).join(' · ')}</p>
          <div className="flex flex-wrap gap-1.5 mt-3 text-xs">
            {[p.status, p.type, p.location || p.region, p.wfo].filter(Boolean).map((t: string) => (
              <span key={t} className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">{t}</span>
            ))}
            {p.joined && <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">Joined {formatDate(p.joined)}</span>}
            {(w.pods ?? []).map((pod: string) => <span key={pod} className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">Pod: {pod}</span>)}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-3 text-sm text-gray-600">
            {p.ms_email && <a href={`mailto:${p.ms_email}`} className="hover:text-blue-600">{p.ms_email}</a>}
            {p.phone && <span>{p.phone}</span>}
          </div>
        </div>
        <div className="sm:w-64 space-y-3 text-sm shrink-0">
          {data.manager && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">Reports to</div>
              <a href={`/people/${encodeURIComponent(data.manager.id)}`} className="flex items-center gap-2 hover:text-blue-600">
                <Photo name={data.manager.name} url={data.manager.photo_url} size={28} />
                <span className="truncate">{data.manager.name}</span>
              </a>
            </div>
          )}
          {(data.reports as Any[]).length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">Direct reports ({data.reports.length})</div>
              <div className="flex -space-x-2">
                {(data.reports as Any[]).slice(0, 8).map((r) => (
                  <a key={r.id} href={`/people/${encodeURIComponent(r.id)}`} title={r.name}>
                    <Photo name={r.name} url={r.photo_url} size={28} />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* ── how are they doing ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Billable, 30d" value={s.utilisation === null ? '—' : `${s.utilisation}%`}
          sub={w.billable30 !== undefined ? `${w.billable30} h of ${w.expected30} h` : 'No Cockpit data'}
          tone={s.utilisation === null ? 'neutral' : s.utilisation >= 75 ? 'good' : s.utilisation >= 50 ? 'warn' : 'bad'} />
        <Tile label="Hours logged, 30d" value={w.hours30 ?? '—'} sub={s.loggedPct !== null ? `${s.loggedPct}% of expected` : undefined}
          tone={s.loggedPct === null ? 'neutral' : s.loggedPct >= 90 ? 'good' : s.loggedPct >= 60 ? 'warn' : 'bad'} />
        <Tile label="Last timesheet" value={ts === null ? 'Never' : ts <= 0 ? 'Today' : `${ts}d ago`} sub={s.lastTimesheet ? formatDate(s.lastTimesheet) : undefined}
          tone={ts === null ? 'bad' : ts <= 3 ? 'good' : ts <= 7 ? 'warn' : 'bad'} />
        <Tile label="Monthly review" value={s.reviewScore === null ? '—' : Math.round(s.reviewScore)}
          sub={s.reviewScore === null ? 'None on file' : `${s.reviewDelta === null ? '' : (s.reviewDelta >= 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(s.reviewDelta)) + ' · '}${formatDate(s.reviewMonth)}`}
          tone={s.reviewDelta === null ? 'neutral' : s.reviewDelta >= 0 ? 'good' : 'warn'} />
        <Tile label="Mood" value={s.mood ?? '—'} sub="Latest review" />
        <Tile label="Appraisal" value={appraisal ? (appraisal.hr_adjusted_band || appraisal.rating_band || appraisal.stage || '—') : '—'}
          sub={appraisal ? [appraisal.appraisal_cycles?.name, appraisal.final_score ? `Score ${Math.round(appraisal.final_score)}` : null].filter(Boolean).join(' · ') : 'Not in a cycle'} />
        <Tile label="Certifications" value={s.certs} sub={s.certsExpiring ? `${s.certsExpiring} expiring in 60d` : 'None expiring'} tone={s.certsExpiring ? 'warn' : 'neutral'} />
        <Tile label="Hub, last seen" value={s.hubLastSeen ? ago(s.hubLastSeen) : 'Never'} sub={`${s.kudosReceived90} kudos in 90d`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* ── left: what they're working on ── */}
        <div className="lg:col-span-3 space-y-5">
          <Card title="What they're working on" source={src.cockpit} right={<span className="text-xs text-gray-400">Cockpit · last 90 days</span>}>
            {(w.projects ?? []).length === 0 && (w.deliveryProjects ?? []).length === 0 && (w.assignments ?? []).length === 0
              ? <Empty>No projects found in the Cockpit.</Empty>
              : (
                <div className="space-y-4">
                  {(w.projects ?? []).length > 0 && (
                    <div className="space-y-2">
                      {(w.projects as Any[]).map((pr) => (
                        <div key={pr.name}>
                          <div className="flex justify-between text-sm">
                            <span className="truncate text-gray-800">{pr.name}</span>
                            <span className="text-gray-500 shrink-0 ml-3">{pr.hours} h · last {ago(pr.last)}</span>
                          </div>
                          <div className="h-1.5 bg-gray-100 rounded-full mt-1 overflow-hidden flex">
                            <div className="bg-blue-600" style={{ width: `${(pr.billable / maxProj) * 100}%` }} />
                            <div className="bg-blue-200" style={{ width: `${((pr.hours - pr.billable) / maxProj) * 100}%` }} />
                          </div>
                        </div>
                      ))}
                      <div className="flex gap-4 text-[11px] text-gray-500 pt-1">
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-blue-600" />Billable</span>
                        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-blue-200" />Non-billable</span>
                      </div>
                    </div>
                  )}

                  {(w.deliveryProjects ?? []).length > 0 && (
                    <div>
                      <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-2">Leads in delivery</div>
                      <div className="space-y-2">
                        {(w.deliveryProjects as Any[]).map((d) => (
                          <div key={d.id} className="border border-gray-100 rounded-lg px-3 py-2">
                            <div className="flex items-center gap-2 text-sm">
                              <span className="font-medium text-gray-900 truncate">{d.name}</span>
                              {d.client && <span className="text-gray-500 truncate">· {d.client}</span>}
                              <span className="ml-auto text-xs text-gray-500 shrink-0">{d.my_role}</span>
                              {d.health && <span className={cn('text-xs px-1.5 py-0.5 rounded-full shrink-0',
                                /green|good|on/i.test(d.health) ? 'bg-emerald-50 text-emerald-700' : /red|risk|off/i.test(d.health) ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700')}>{d.health}</span>}
                            </div>
                            {d.summary && <p className="text-xs text-gray-500 mt-1">{d.summary}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(w.assignments ?? []).length > 0 && (
                    <div>
                      <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-2">Forecast assignments</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(w.assignments as Any[]).map((a, i) => (
                          <span key={i} className="text-xs px-2 py-1 rounded-lg bg-gray-100 text-gray-700">{a.project}{a.role ? ` · ${a.role}` : ''}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
          </Card>

          <Card title="Weekly hours" right={<span className="text-xs text-gray-400">last 12 weeks</span>}>
            {(w.weeks ?? []).length === 0 ? <Empty>No time entries.</Empty> : (
              <div className="flex items-end gap-1.5 h-28">
                {(w.weeks as Any[]).map((wk) => (
                  <div key={wk.week} className="flex-1 flex flex-col items-center gap-1" title={`Week of ${formatDate(wk.week)}: ${wk.hours} h`}>
                    <span className="text-[10px] text-gray-500">{wk.hours ? Math.round(wk.hours) : ''}</span>
                    <div className={cn('w-full rounded-t', wk.hours >= 36 ? 'bg-blue-600' : wk.hours > 0 ? 'bg-blue-300' : 'bg-gray-100')}
                      style={{ height: `${Math.max(3, (wk.hours / maxWeek) * 80)}px` }} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Recent work" right={<span className="text-xs text-gray-400">from timesheet notes</span>}>
            {(w.recentWork ?? []).length === 0 ? <Empty>No timesheet notes yet.</Empty> : (
              <ol className="relative border-l border-gray-200 ml-1 space-y-3">
                {(w.recentWork as Any[]).map((r, i) => (
                  <li key={i} className="ml-4">
                    <span className="absolute -left-1 w-2 h-2 rounded-full bg-blue-500 mt-1.5" />
                    <div className="text-xs text-gray-500">{formatDate(r.date)} · {r.project ?? '—'} · {r.hours} h</div>
                    <p className="text-sm text-gray-800">{r.note}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title="Career history" right={<span className="text-xs text-gray-400">from the Hub onboarding kit</span>}>
            {(data.history as Any[]).length === 0 ? <Empty>Not filled in yet — they add this under Hub → My Profile.</Empty> : (
              <ol className="relative border-l border-gray-200 ml-1 space-y-3">
                {(data.history as Any[]).map((h) => (
                  <li key={h.id} className="ml-4">
                    <span className="absolute -left-1 w-2 h-2 rounded-full bg-gray-400 mt-1.5" />
                    <div className="text-sm"><span className="font-medium text-gray-900">{h.title}</span>{h.org && <span className="text-gray-500"> · {h.org}</span>}</div>
                    <div className="text-xs text-gray-500">
                      {({ experience: 'Role', project: 'Project', education: 'Education' } as Any)[h.kind]}
                      {(h.start_date || h.end_date) && ` · ${h.start_date ? formatDate(h.start_date) : '?'} – ${h.end_date ? formatDate(h.end_date) : 'present'}`}
                    </div>
                    {h.summary && <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-line">{h.summary}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          {(w.tickets ?? []).length > 0 && (
            <Card title="Support tickets" right={<span className="text-xs text-gray-400">assigned · Concierge</span>}>
              <div className="divide-y divide-gray-100">
                {(w.tickets as Any[]).map((t) => (
                  <div key={t.ticket_number} className="py-2 flex items-center gap-3 text-sm">
                    <span className="text-gray-400 shrink-0 w-16">#{t.ticket_number}</span>
                    <span className="truncate flex-1 text-gray-800">{t.subject}</span>
                    <span className="text-xs text-gray-500 shrink-0">{t.account}</span>
                    <span className={cn('text-xs px-1.5 py-0.5 rounded-full shrink-0',
                      /closed|resolved/i.test(t.status) ? 'bg-gray-100 text-gray-500' : 'bg-blue-50 text-blue-700')}>{t.status}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        {/* ── right: conversations + HR record ── */}
        <div className="lg:col-span-2 space-y-5">
          <Card title="Recent conversations">
            <div className="flex gap-1 mb-3 text-xs">
              {([['meetings', 'Meetings'], ['teams', 'Teams'], ['tickets', 'Ticket email'], ['notes', 'Meeting notes']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setConvTab(k)}
                  className={cn('px-2.5 py-1 rounded-full', convTab === k ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200')}>{l}</button>
              ))}
            </div>

            {convTab === 'meetings' && (
              <>
                {!src.calendar?.ok && src.calendar?.note && <Notice>{src.calendar.note}</Notice>}
                {(data.m365.calendar as Any[]).length === 0 ? (src.calendar?.ok && <Empty>No meetings in the last two weeks.</Empty>) : (
                  <ul className="space-y-2 max-h-96 overflow-auto">
                    {(data.m365.calendar as Any[]).map((m, i) => (
                      <li key={i} className="text-sm">
                        <div className="flex gap-2">
                          <span className={cn('text-xs shrink-0 w-24', new Date(m.start) > new Date() ? 'text-blue-600' : 'text-gray-500')}>{when(m.start)}</span>
                          <span className="text-gray-800 truncate">{m.subject}</span>
                        </div>
                        <div className="text-xs text-gray-400" style={{ marginLeft: '6.5rem' }}>
                          {[m.organizer && `by ${m.organizer}`, m.attendees ? `${m.attendees} attendees` : null].filter(Boolean).join(' · ')}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {convTab === 'teams' && (
              <>
                {!src.teams?.ok && src.teams?.note && <Notice>{src.teams.note}</Notice>}
                {(data.m365.chats as Any[]).length === 0 ? (src.teams?.ok && <Empty>No recent Teams chats.</Empty>) : (
                  <ul className="space-y-3 max-h-96 overflow-auto">
                    {(data.m365.chats as Any[]).map((c, i) => (
                      <li key={i} className="text-sm">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-gray-800 truncate">{c.topic}</span>
                          <span className="text-xs text-gray-400 shrink-0">{ago(c.at)}</span>
                        </div>
                        {c.preview && <p className="text-xs text-gray-600 mt-0.5">{c.from ? <b className="font-medium">{c.from}: </b> : null}{c.preview}</p>}
                      </li>
                    ))}
                    <li className="text-[11px] text-gray-400">1:1 chats show activity only; their content is not displayed.</li>
                  </ul>
                )}
              </>
            )}

            {convTab === 'tickets' && (
              (w.ticketMail ?? []).length === 0 ? <Empty>No ticket emails from this person.</Empty> : (
                <ul className="space-y-3 max-h-96 overflow-auto">
                  {(w.ticketMail as Any[]).map((m, i) => (
                    <li key={i} className="text-sm">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium text-gray-800 truncate">{m.subject}</span>
                        <span className="text-xs text-gray-400 shrink-0">{ago(m.at)}</span>
                      </div>
                      <p className="text-xs text-gray-600 mt-0.5">{m.snippet}</p>
                    </li>
                  ))}
                </ul>
              )
            )}

            {convTab === 'notes' && (
              <>
                {src.meetings?.note && !(data.meetings as Any[]).length && <Notice>{src.meetings.note}</Notice>}
                <ul className="space-y-3 max-h-96 overflow-auto">
                  {(data.meetings as Any[]).map((m, i) => (
                    <li key={i} className="text-sm">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium text-gray-800 truncate">{m.title}</span>
                        <span className="text-xs text-gray-400 shrink-0">{ago(m.meeting_at)}</span>
                      </div>
                      <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-line">{m.summary}</p>
                      <span className="text-[10px] text-gray-400">{m.source}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          <Card title="Monthly reviews">
            {(data.hr.reviews as Any[]).length === 0 ? <Empty>No monthly reviews on file.</Empty> : (
              <div className="space-y-3">
                {(data.hr.reviews as Any[]).slice(0, 3).map((r, i) => (
                  <div key={i} className="text-sm border-b border-gray-100 last:border-0 pb-3 last:pb-0">
                    <div className="flex justify-between">
                      <span className="font-medium text-gray-800">{formatDate(r.review_month)}{r.project ? ` · ${r.project}` : ''}</span>
                      <span className="text-gray-900 font-semibold">{Math.round(r.composite_score ?? r.score ?? 0) || '—'}</span>
                    </div>
                    <div className="text-xs text-gray-500">{[r.manager_name && `by ${r.manager_name}`, r.mood && `mood: ${r.mood}`].filter(Boolean).join(' · ')}</div>
                    {(r.achievements || r.overall_feedback) && <p className="text-xs text-gray-600 mt-1 line-clamp-3">{r.overall_feedback || r.achievements}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Certifications">
            {(data.hr.certifications as Any[]).length === 0 ? <Empty>None recorded.</Empty> : (
              <ul className="space-y-1.5 text-sm">
                {(data.hr.certifications as Any[]).map((c, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span className="truncate text-gray-800">{c.cert_name}</span>
                    <span className="text-xs text-gray-500 shrink-0">{c.status ?? (c.issued_date ? formatDate(c.issued_date) : '')}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Onboarding kit & documents"
            right={data.kit.pendingReview > 0
              ? <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">{data.kit.pendingReview} to review</span>
              : <a href={`/dossier?emp=${encodeURIComponent(p.id)}`} className="text-xs text-blue-600">Manage</a>}>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {[
                { l: 'Photo', ok: data.kit.hasPhoto },
                ...(data.kit.docs as Any[]).map((d) => ({ l: d.type, ok: d.status === 'approved', pending: d.status === 'pending', bad: d.status === 'rejected' })),
                { l: 'Career history', ok: data.kit.historyCount > 0 },
                { l: 'Skills', ok: data.kit.skills >= 3 },
              ].map((x: Any) => (
                <span key={x.l} className={cn('text-[11px] px-2 py-0.5 rounded-full',
                  x.ok ? 'bg-emerald-50 text-emerald-700' : x.pending ? 'bg-amber-50 text-amber-700' : x.bad ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-500')}>
                  {x.ok ? '✓ ' : x.pending ? '◷ ' : ''}{x.l}
                </span>
              ))}
            </div>
            {(data.hr.documents as Any[]).length === 0 ? <Empty>No documents on file.</Empty> : (
              <ul className="divide-y divide-gray-100 text-sm">
                {(data.hr.documents as Any[]).slice(0, 12).map((d) => (
                  <li key={d.id} className="py-1.5">
                    <div className="flex items-center gap-2">
                      <a href={d.url ? `/api/documents/file?id=${d.id}` : d.sharepoint_url ?? '#'} target="_blank" rel="noreferrer"
                        className="truncate flex-1 text-gray-800 hover:text-blue-600">{d.name}</a>
                      {d.review_status === 'pending' && data.viewerIsHR ? (
                        <span className="flex gap-1 shrink-0">
                          <button disabled={reviewing === d.id} onClick={() => review(d.id, 'approved')}
                            className="text-xs px-2 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">Approve</button>
                          <button disabled={reviewing === d.id} onClick={() => review(d.id, 'rejected')}
                            className="text-xs px-2 py-0.5 rounded border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50">Reject</button>
                        </span>
                      ) : (
                        <span className={cn('text-xs shrink-0',
                          d.review_status === 'pending' ? 'text-amber-600' : d.review_status === 'rejected' ? 'text-red-600' : 'text-gray-500')}>
                          {d.review_status === 'pending' ? 'With HR' : d.review_status === 'rejected' ? 'Rejected' : d.doc_type}
                        </span>
                      )}
                    </div>
                    {d.review_status === 'rejected' && d.review_note && <p className="text-xs text-red-600">{d.review_note}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Hub" source={src.hub}>
            <div className="text-sm text-gray-600 mb-3">
              {data.hub.visits ? `${data.hub.visits} visits · last seen ${ago(data.hub.lastSeen)} · ${data.hub.askCount} questions asked` : 'Has not used the Hub.'}
            </div>
            {(data.hub.kudos as Any[]).length > 0 && (
              <ul className="space-y-2">
                {(data.hub.kudos as Any[]).slice(0, 5).map((k, i) => (
                  <li key={i} className="text-xs text-gray-700">
                    <b className="font-medium">{k.from_name}</b> → <b className="font-medium">{k.to_name}</b>: {k.message}
                    <span className="text-gray-400"> · {ago(k.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {data.viewerIsHR && (p.salary || p.visa || p.bgv) && (
            <Card title="HR only">
              <dl className="grid grid-cols-2 gap-y-1.5 text-sm">
                {p.salary && (<><dt className="text-gray-500">Salary</dt><dd>₹{Number(p.salary).toLocaleString('en-IN')}/mo</dd></>)}
                {p.bgv && (<><dt className="text-gray-500">BGV</dt><dd>{p.bgv}</dd></>)}
                {p.visa && (<><dt className="text-gray-500">Visa</dt><dd>{p.visa}{p.visa_expiry ? ` · ${formatDate(p.visa_expiry)}` : ''}</dd></>)}
              </dl>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
