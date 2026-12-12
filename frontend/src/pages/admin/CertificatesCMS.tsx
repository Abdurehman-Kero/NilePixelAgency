import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award, Plus, Upload, Download, Mail, Eye, RotateCcw, Ban, X, Search, CheckCircle2, XCircle, Copy, FileText, Loader2,
} from 'lucide-react';
import { AdminLayout } from '../../components/ui/AdminLayout';
import { api, apiBlob } from '../../services/api';

interface Certificate {
  id: number;
  code: string;
  recipient_name: string;
  recipient_email: string | null;
  program_key: string;
  program_title: string;
  cohort: string;
  start_date: string | null;
  end_date: string | null;
  status: 'valid' | 'revoked';
  revoked_reason: string | null;
  replaced_by: string | null;
  emailed_at: string | null;
  issued_at: string;
  verify_url: string;
}

interface Meta {
  programs: { key: string; title: string; defaultCohort: string; defaultStart: string; defaultEnd: string }[];
  cohorts: string[];
  signer: { name: string; title: string; organization: string };
  signers?: { name: string; title: string }[];
  verifyBase: string;
  emailConfigured: boolean;
}

interface Row { recipient_name: string; recipient_email: string; cohort: string }

// ---------- styles shared with the other admin screens ----------
const card = 'bg-[#101C2F] border border-[#23344F] rounded-2xl';
const input = 'w-full bg-[#08111F] border border-[#23344F] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-[#5B6B82] focus:outline-none focus:border-[#0F6FFF]';
const label = 'block text-xs font-medium text-[#A9B4C5] mb-1.5';
const btnPrimary = 'inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F6FFF] hover:bg-[#005FE0] text-xs font-semibold text-white transition disabled:opacity-50';
const btnGhost = 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#23344F] hover:bg-[#16243A] text-xs font-medium text-white transition disabled:opacity-50';
const iconBtn = 'p-2 rounded-lg text-[#A9B4C5] hover:text-white hover:bg-[#16243A] transition disabled:opacity-40';

const fmtDate = (v?: string | null) =>
  v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

/** Minimal CSV reader: handles quotes, commas inside quotes and CRLF line endings. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function rowsFromCsv(text: string): Row[] {
  const table = parseCsv(text.replace(/^﻿/, ''));
  if (!table.length) return [];
  const head = table[0].map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => head.findIndex((h) => names.includes(h));
  let nameI = find('name', 'full name', 'full_name', 'recipient_name', 'recipient name');
  let emailI = find('email', 'email address', 'recipient_email', 'e-mail');
  const cohortI = find('cohort');
  let body = table.slice(1);
  if (nameI === -1) { // no header row: assume name, email, cohort
    nameI = 0; emailI = 1; body = table;
  }
  return body.map((r) => ({
    recipient_name: (r[nameI] || '').trim(),
    recipient_email: emailI >= 0 ? (r[emailI] || '').trim() : '',
    cohort: cohortI >= 0 ? (r[cohortI] || '').trim() : '',
  })).filter((r) => r.recipient_name || r.recipient_email);
}

const Modal: React.FC<{ title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }> = ({ title, onClose, wide, children }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
    <div className={`${card} relative max-h-[92vh] w-full overflow-y-auto p-6 text-white ${wide ? 'max-w-5xl' : 'max-w-lg'}`}>
      <button onClick={onClose} className="absolute right-4 top-4 text-gray-400 hover:text-white" aria-label="Close"><X className="h-5 w-5" /></button>
      <h3 className="mb-5 pr-8 text-lg font-bold">{title}</h3>
      {children}
    </div>
  </div>
);

export const CertificatesCMS: React.FC = () => {
  const [list, setList] = useState<Certificate[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [cohort, setCohort] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [issueOpen, setIssueOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [preview, setPreview] = useState<{ url: string; cert: Certificate } | null>(null);
  const [revokeCert, setRevokeCert] = useState<Certificate | null>(null);
  const [reissueCert, setReissueCert] = useState<Certificate | null>(null);
  const [emailJob, setEmailJob] = useState<{ pending: number; running: boolean; sent: number; failed: number; failures: { code: string; reason: string }[] } | null>(null);

  const flash = (kind: 'ok' | 'error', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), 6000);
  };

  const fetchList = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (cohort) params.set('cohort', cohort);
    if (status) params.set('status', status);
    const res = await api.get(`/certificates${params.toString() ? `?${params}` : ''}`);
    if (res.success) setList(res.data || []);
    else flash('error', res.message || 'Could not load certificates.');
    setLoading(false);
  }, [q, cohort, status]);

  const fetchMeta = async () => {
    const res = await api.get('/certificates/meta');
    if (res.success) setMeta(res.data);
  };

  useEffect(() => { fetchMeta(); }, []);
  useEffect(() => {
    const t = setTimeout(fetchList, 250);
    return () => clearTimeout(t);
  }, [fetchList]);

  // Poll the background email queue while it runs
  useEffect(() => {
    if (!emailJob?.running && !emailJob?.pending) return;
    const t = setInterval(async () => {
      const res = await api.get('/certificates/email/status');
      if (res.success) {
        setEmailJob(res.data);
        if (!res.data.running && !res.data.pending) {
          fetchList();
          flash(res.data.failed ? 'error' : 'ok', `Emails finished: ${res.data.sent} sent${res.data.failed ? `, ${res.data.failed} failed` : ''}.`);
        }
      }
    }, 3000);
    return () => clearInterval(t);
  }, [emailJob?.running, emailJob?.pending, fetchList]);

  const stats = useMemo(() => ({
    total: list.length,
    valid: list.filter((c) => c.status === 'valid').length,
    revoked: list.filter((c) => c.status === 'revoked').length,
    emailed: list.filter((c) => c.emailed_at).length,
  }), [list]);

  const allSelected = list.length > 0 && list.every((c) => selected.has(c.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(list.map((c) => c.id)));
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const openPreview = async (cert: Certificate) => {
    setBusy(`preview-${cert.id}`);
    const res = await apiBlob(`/certificates/${cert.id}/pdf`);
    setBusy(null);
    if (!res.ok) return flash('error', res.message);
    setPreview({ url: URL.createObjectURL(new Blob([res.blob!], { type: 'application/pdf' })), cert });
  };

  const closePreview = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  const downloadOne = async (cert: Certificate) => {
    setBusy(`dl-${cert.id}`);
    const res = await apiBlob(`/certificates/${cert.id}/pdf?download=1`);
    setBusy(null);
    if (!res.ok) return flash('error', res.message);
    saveBlob(res.blob!, `NilePixel-Certificate-${cert.recipient_name.replace(/[^A-Za-z0-9]+/g, '-')}-${cert.code}.pdf`);
  };

  const downloadZip = async () => {
    setBusy('zip');
    const res = await apiBlob('/certificates/zip', { method: 'POST', body: JSON.stringify({ ids: [...selected] }) });
    setBusy(null);
    if (!res.ok) return flash('error', res.message);
    saveBlob(res.blob!, `NilePixel-Certificates-${new Date().toISOString().slice(0, 10)}.zip`);
  };

  const emailOne = async (cert: Certificate) => {
    if (!confirm(`Email ${cert.code} to ${cert.recipient_email}?`)) return;
    setBusy(`mail-${cert.id}`);
    const res = await api.post(`/certificates/${cert.id}/email`, {});
    setBusy(null);
    if (!res.success) return flash('error', res.message);
    flash('ok', `Certificate emailed to ${cert.recipient_email}.`);
    fetchList();
  };

  const emailSelected = async () => {
    const picked = list.filter((c) => selected.has(c.id) && c.status === 'valid' && c.recipient_email);
    const already = picked.filter((c) => c.emailed_at).length;
    if (!picked.length) return flash('error', 'None of the selected certificates is valid with an email address.');
    if (!confirm(`Email ${picked.length} certificate(s)?${already ? `\n${already} of them were already emailed and will be sent again.` : ''}`)) return;
    const res = await api.post('/certificates/email', { ids: picked.map((c) => c.id) });
    if (!res.success) return flash('error', res.message);
    flash('ok', `${res.data.queued} email(s) queued. They are sent one by one in the background.`);
    setEmailJob({ pending: res.data.queued, running: true, sent: 0, failed: 0, failures: [] });
  };

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => flash('ok', 'Copied.'));

  return (
    <>
      <AdminLayout title="Certificates">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <p className="text-xs text-[#A9B4C5]">
            Issue completion certificates, download or email them, and revoke mistakes. Each QR code opens the public verification page.
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setBulkOpen(true)} className={btnGhost}><Upload className="h-4 w-4" /> Import CSV</button>
            <button onClick={() => setIssueOpen(true)} className={btnPrimary}><Plus className="h-4 w-4" /> Issue certificate</button>
          </div>
        </div>

        {notice && (
          <div className={`rounded-xl border px-4 py-3 text-sm ${notice.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`} role="status">
            {notice.text}
          </div>
        )}

        {emailJob && (emailJob.running || emailJob.pending > 0) && (
          <div className={`${card} flex items-center gap-3 px-4 py-3 text-sm text-[#A9B4C5]`}>
            <Loader2 className="h-4 w-4 animate-spin text-[#0F6FFF]" />
            Sending emails: {emailJob.sent} sent, {emailJob.pending} waiting{emailJob.failed ? `, ${emailJob.failed} failed` : ''}.
          </div>
        )}

        {meta && !meta.emailConfigured && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            Email sending is not configured on the server (add BREVO_API_KEY on Render). Downloading works; emailing will fail until it is set up.
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: 'Shown', value: stats.total },
            { label: 'Valid', value: stats.valid },
            { label: 'Revoked', value: stats.revoked },
            { label: 'Emailed', value: stats.emailed },
          ].map((s) => (
            <div key={s.label} className={`${card} p-4`}>
              <p className="text-2xl font-bold">{s.value}</p>
              <p className="mt-0.5 text-xs text-[#A9B4C5]">{s.label}</p>
            </div>
          ))}
        </div>

        <div className={`${card} p-4`}>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5B6B82]" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email or certificate ID" className={`${input} pl-9`} />
            </label>
            <select value={cohort} onChange={(e) => setCohort(e.target.value)} className={`${input} lg:w-44`} aria-label="Cohort">
              <option value="">All cohorts</option>
              {meta?.cohorts.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${input} lg:w-36`} aria-label="Status">
              <option value="">Any status</option>
              <option value="valid">Valid</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>

          {selected.size > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[#08111F] px-3 py-2.5 text-xs">
              <span className="mr-1 font-semibold">{selected.size} selected</span>
              <button onClick={downloadZip} disabled={busy === 'zip'} className={btnGhost}>
                {busy === 'zip' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download PDFs (zip)
              </button>
              <button onClick={emailSelected} className={btnGhost}><Mail className="h-4 w-4" /> Email selected</button>
              <button onClick={() => setSelected(new Set())} className="ml-auto text-[#A9B4C5] hover:text-white">Clear</button>
            </div>
          )}
        </div>

        <div className={`${card} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-[#23344F] text-xs uppercase tracking-wider text-[#A9B4C5]">
                <tr>
                  <th className="w-10 px-4 py-3"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" /></th>
                  <th className="px-3 py-3">Recipient</th>
                  <th className="px-3 py-3">Cohort</th>
                  <th className="px-3 py-3">Certificate ID</th>
                  <th className="px-3 py-3">Issued</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B2B44]">
                {loading ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-xs text-[#A9B4C5]">Loading certificates…</td></tr>
                ) : list.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-12 text-center">
                    <Award className="mx-auto h-8 w-8 text-[#23344F]" />
                    <p className="mt-2 text-sm text-[#A9B4C5]">No certificates yet. Issue one, or import a CSV of graduates.</p>
                  </td></tr>
                ) : list.map((c) => (
                  <tr key={c.id} className={`hover:bg-[#0C1626] ${c.status === 'revoked' ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.recipient_name}`} /></td>
                    <td className="px-3 py-3">
                      <p className="font-semibold">{c.recipient_name}</p>
                      <p className="text-xs text-[#A9B4C5]">{c.recipient_email || 'No email'}</p>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#A9B4C5]">{c.cohort}<br /><span className="text-[#5B6B82]">{c.program_title}</span></td>
                    <td className="px-3 py-3">
                      <button onClick={() => copy(c.verify_url)} className="inline-flex items-center gap-1.5 font-mono text-xs text-white hover:text-[#5AA2FF]" title="Copy verification link">
                        {c.code} <Copy className="h-3 w-3" />
                      </button>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#A9B4C5]">
                      {fmtDate(c.issued_at)}
                      {c.emailed_at && <span className="mt-1 flex items-center gap-1 text-emerald-400"><Mail className="h-3 w-3" /> Emailed {fmtDate(c.emailed_at)}</span>}
                    </td>
                    <td className="px-3 py-3">
                      {c.status === 'valid' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" /> Valid</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-300" title={c.revoked_reason || ''}><XCircle className="h-3.5 w-3.5" /> Revoked</span>
                      )}
                      {c.status === 'revoked' && c.revoked_reason && <p className="mt-1 max-w-[180px] truncate text-[11px] text-[#5B6B82]">{c.revoked_reason}</p>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex justify-end gap-0.5">
                        <button onClick={() => openPreview(c)} className={iconBtn} title="Preview" disabled={busy === `preview-${c.id}`}>
                          {busy === `preview-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
                        </button>
                        <button onClick={() => downloadOne(c)} className={iconBtn} title="Download PDF" disabled={busy === `dl-${c.id}`}>
                          {busy === `dl-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        </button>
                        <button onClick={() => emailOne(c)} className={iconBtn} title={c.recipient_email ? 'Email certificate' : 'No email address'} disabled={c.status !== 'valid' || !c.recipient_email || busy === `mail-${c.id}`}>
                          {busy === `mail-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                        </button>
                        <button onClick={() => setReissueCert(c)} className={iconBtn} title="Fix details and reissue" disabled={c.status !== 'valid'}><RotateCcw className="h-4 w-4" /></button>
                        <button onClick={() => setRevokeCert(c)} className={`${iconBtn} hover:!text-red-300`} title="Revoke" disabled={c.status !== 'valid'}><Ban className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </AdminLayout>

      {issueOpen && meta && (
        <IssueModal meta={meta} onClose={() => setIssueOpen(false)} onDone={(cert) => { setIssueOpen(false); flash('ok', `Issued ${cert.code} to ${cert.recipient_name}.`); fetchList(); fetchMeta(); }} />
      )}
      {bulkOpen && meta && (
        <BulkModal meta={meta} onClose={() => setBulkOpen(false)} onDone={() => { fetchList(); fetchMeta(); }} />
      )}
      {preview && (
        <Modal title={`${preview.cert.recipient_name} · ${preview.cert.code}`} onClose={closePreview} wide>
          <iframe src={preview.url} title="Certificate preview" className="h-[70vh] w-full rounded-xl bg-white" />
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => downloadOne(preview.cert)} className={btnPrimary}><Download className="h-4 w-4" /> Download PDF</button>
          </div>
        </Modal>
      )}
      {revokeCert && (
        <RevokeModal cert={revokeCert} onClose={() => setRevokeCert(null)} onDone={() => { setRevokeCert(null); flash('ok', `${revokeCert.code} revoked.`); fetchList(); }} />
      )}
      {reissueCert && (
        <ReissueModal cert={reissueCert} onClose={() => setReissueCert(null)} onDone={(fresh) => { setReissueCert(null); flash('ok', `Issued ${fresh.code}; ${reissueCert.code} is now revoked.`); fetchList(); }} />
      )}
    </>
  );
};

// ---------- modals ----------

const ProgramFields: React.FC<{
  meta: Meta;
  value: { program_key: string; cohort: string; start_date: string; end_date: string };
  onChange: (v: { program_key: string; cohort: string; start_date: string; end_date: string }) => void;
}> = ({ meta, value, onChange }) => (
  <div className="grid grid-cols-2 gap-3">
    <div className="col-span-2">
      <label className={label}>Programme</label>
      <select
        className={input}
        value={value.program_key}
        onChange={(e) => {
          const p = meta.programs.find((x) => x.key === e.target.value)!;
          onChange({ program_key: p.key, cohort: p.defaultCohort, start_date: p.defaultStart, end_date: p.defaultEnd });
        }}
      >
        {meta.programs.map((p) => <option key={p.key} value={p.key}>{p.title}</option>)}
      </select>
    </div>
    <div className="col-span-2">
      <label className={label}>Cohort</label>
      <input className={input} value={value.cohort} maxLength={40} list="cohort-options" onChange={(e) => onChange({ ...value, cohort: e.target.value })} required />
      <datalist id="cohort-options">{meta.cohorts.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
    <div>
      <label className={label}>Start date</label>
      <input type="date" className={input} value={value.start_date} onChange={(e) => onChange({ ...value, start_date: e.target.value })} required />
    </div>
    <div>
      <label className={label}>End date</label>
      <input type="date" className={input} value={value.end_date} onChange={(e) => onChange({ ...value, end_date: e.target.value })} required />
    </div>
  </div>
);

const defaultsFor = (meta: Meta) => {
  const p = meta.programs[0];
  return { program_key: p.key, cohort: p.defaultCohort, start_date: p.defaultStart, end_date: p.defaultEnd };
};

const IssueModal: React.FC<{ meta: Meta; onClose: () => void; onDone: (c: Certificate) => void }> = ({ meta, onClose, onDone }) => {
  const [program, setProgram] = useState(defaultsFor(meta));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await api.post('/certificates', { ...program, recipient_name: name, recipient_email: email });
    setSaving(false);
    if (!res.success) return setError(res.message);
    onDone(res.data);
  };

  return (
    <Modal title="Issue a certificate" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className={label}>Full name (in English, as it should appear)</label>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hanan Abdulkadir Mohammed" required maxLength={80} autoFocus />
        </div>
        <div>
          <label className={label}>Email (optional, needed to email the certificate)</label>
          <input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </div>
        <ProgramFields meta={meta} value={program} onChange={setProgram} />
        <p className="text-[11px] text-[#5B6B82]">Signed by {(meta.signers?.length ? meta.signers : [meta.signer]).map((s) => `${s.name} (${s.title})`).join(' and ')}. The issue date is today.</p>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" disabled={saving} className={btnPrimary}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4" />} Issue certificate</button>
        </div>
      </form>
    </Modal>
  );
};

const TEMPLATE = 'name,email,cohort\nHanan Abdulkadir Mohammed,hanan@example.com,Cohort 1\n';

const BulkModal: React.FC<{ meta: Meta; onClose: () => void; onDone: () => void }> = ({ meta, onClose, onDone }) => {
  const [program, setProgram] = useState(defaultsFor(meta));
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ created: Certificate[]; skipped: { row: number; name: string; reason: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rows = useMemo(() => rowsFromCsv(text), [text]);

  const readFile = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result || ''));
    reader.readAsText(file);
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    const res = await api.post('/certificates/bulk', { rows, defaults: program });
    setSaving(false);
    if (!res.success) return setError(res.message);
    setResult(res.data);
    onDone();
  };

  if (result) {
    return (
      <Modal title="Import finished" onClose={onClose}>
        <p className="text-sm"><b className="text-emerald-300">{result.created.length}</b> certificate(s) issued, <b className={result.skipped.length ? 'text-amber-300' : ''}>{result.skipped.length}</b> skipped.</p>
        {result.skipped.length > 0 && (
          <div className="mt-4 max-h-64 overflow-y-auto rounded-xl border border-[#23344F]">
            <table className="w-full text-left text-xs">
              <thead className="text-[#A9B4C5]"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Reason</th></tr></thead>
              <tbody className="divide-y divide-[#1B2B44]">
                {result.skipped.map((s) => <tr key={s.row}><td className="px-3 py-2">{s.row}</td><td className="px-3 py-2">{s.name || '—'}</td><td className="px-3 py-2 text-amber-200">{s.reason}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-5 flex justify-end"><button onClick={onClose} className={btnPrimary}>Done</button></div>
      </Modal>
    );
  }

  return (
    <Modal title="Import graduates from CSV" onClose={onClose} wide>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-[#A9B4C5]">
            One person per row with the columns <b className="text-white">name, email, cohort</b>. Email and cohort are optional; empty cohorts use the cohort on the right.
            Names must be in English letters. People who already have a valid certificate for the same cohort are skipped.
          </p>
          <div className="flex flex-wrap gap-2">
            <label className={`${btnGhost} cursor-pointer`}>
              <FileText className="h-4 w-4" /> Choose CSV file
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => readFile(e.target.files?.[0])} />
            </label>
            <button type="button" onClick={() => saveBlob(new Blob([TEMPLATE], { type: 'text/csv' }), 'certificates-template.csv')} className={btnGhost}>
              <Download className="h-4 w-4" /> Template
            </button>
          </div>
          <div>
            <label className={label}>…or paste the rows</label>
            <textarea className={`${input} h-40 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder={TEMPLATE} />
          </div>
        </div>
        <div className="space-y-4">
          <ProgramFields meta={meta} value={program} onChange={setProgram} />
          <div className="rounded-xl border border-[#23344F] bg-[#08111F] p-3">
            <p className="text-xs font-semibold">{rows.length} row(s) ready</p>
            <ul className="mt-2 space-y-1 text-xs text-[#A9B4C5]">
              {rows.slice(0, 6).map((r, i) => <li key={i} className="truncate">{r.recipient_name || '(no name)'} · {r.recipient_email || 'no email'} · {r.cohort || program.cohort}</li>)}
              {rows.length > 6 && <li>…and {rows.length - 6} more</li>}
            </ul>
          </div>
          {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
            <button type="button" onClick={submit} disabled={!rows.length || saving} className={btnPrimary}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4" />} Issue {rows.length || ''} certificate(s)
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

const RevokeModal: React.FC<{ cert: Certificate; onClose: () => void; onDone: () => void }> = ({ cert, onClose, onDone }) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await api.post(`/certificates/${cert.id}/revoke`, { reason });
    setSaving(false);
    if (!res.success) return setError(res.message);
    onDone();
  };
  return (
    <Modal title={`Revoke ${cert.code}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs leading-relaxed text-[#A9B4C5]">
          {cert.recipient_name}'s certificate will show as <b className="text-red-300">not valid</b> when anyone scans it. This cannot be undone.
          To fix a typo, use <b className="text-white">Reissue</b> instead.
        </p>
        <div>
          <label className={label}>Reason (kept in the record)</label>
          <textarea className={`${input} h-24`} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={300} />
        </div>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" disabled={saving || !reason.trim()} className={`${btnPrimary} !bg-red-600 hover:!bg-red-700`}><Ban className="h-4 w-4" /> Revoke</button>
        </div>
      </form>
    </Modal>
  );
};

const ReissueModal: React.FC<{ cert: Certificate; onClose: () => void; onDone: (c: Certificate) => void }> = ({ cert, onClose, onDone }) => {
  const [name, setName] = useState(cert.recipient_name);
  const [email, setEmail] = useState(cert.recipient_email || '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await api.post(`/certificates/${cert.id}/reissue`, { recipient_name: name, recipient_email: email });
    setSaving(false);
    if (!res.success) return setError(res.message);
    onDone(res.data);
  };
  return (
    <Modal title={`Fix and reissue ${cert.code}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs leading-relaxed text-[#A9B4C5]">A new certificate with a new ID is issued, and {cert.code} is revoked and points to it. Send the new PDF to the learner.</p>
        <div>
          <label className={label}>Full name</label>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        </div>
        <div>
          <label className={label}>Email</label>
          <input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" disabled={saving} className={btnPrimary}><RotateCcw className="h-4 w-4" /> Reissue</button>
        </div>
      </form>
    </Modal>
  );
};

export default CertificatesCMS;
