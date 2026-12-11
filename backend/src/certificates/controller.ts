import crypto from 'crypto';
import { Request, Response } from 'express';
import archiver from 'archiver';
import nodemailer from 'nodemailer';
import { query, getOne, run } from '../config/database.js';
import { AuthRequest } from '../middleware/auth.js';
import { logActivity } from '../controllers/index.js';
import { PROGRAMS, DEFAULT_PROGRAM, SIGNER, SIGNERS } from './programs.js';
import { renderCertificate, renderCertificateBuffer, certificateFileName, verifyUrl, PUBLIC_SITE_URL } from './pdf.js';

const TELEGRAM_URL = 'https://t.me/NilePixelTech';

// ---------- helpers ----------

const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });
const ok = (res: Response, data: any, message = 'OK', status = 200) => res.status(status).json({ success: true, message, data });

// Crockford base32 without look-alike letters (no I, L, O, U): codes are random, so they cannot be guessed or enumerated.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const randomCode = () => {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
  return `NP-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
};

/** Accepts "np-7k3m-9q2f", "NP7K3M9Q2F" or "7K3M 9Q2F" and returns "NP-7K3M-9Q2F". */
const normaliseCode = (raw: string) => {
  let s = String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.startsWith('NP')) s = s.slice(2);
  return s.length === 8 ? `NP-${s.slice(0, 4)}-${s.slice(4)}` : null;
};

const NAME_RE = /^[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ .'\-]{1,79}$/;

/** Trims, collapses spaces and title-cases names typed entirely in upper or lower case. */
const cleanName = (raw: unknown) => {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Name is required.' };
  if (!NAME_RE.test(name)) return { error: `"${name}" must be written in English letters (2–80 characters).` };
  const fixed = name === name.toUpperCase() || name === name.toLowerCase()
    ? name.toLowerCase().replace(/(^|[\s'\-])([a-zà-ɏ])/g, (_m, p, c) => p + c.toUpperCase())
    : name;
  return { name: fixed };
};

const cleanEmail = (raw: unknown) => {
  const email = String(raw || '').trim().toLowerCase();
  if (!email) return { email: null as string | null };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: `"${email}" is not a valid email address.` };
  return { email };
};

const isoDate = (raw: unknown) => {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
};

interface IssueInput {
  recipient_name?: unknown;
  recipient_email?: unknown;
  program_key?: unknown;
  cohort?: unknown;
  start_date?: unknown;
  end_date?: unknown;
}

/** Validates one issue request and fills programme defaults. */
const prepare = (input: IssueInput, defaults: IssueInput = {}) => {
  const programKey = String(input.program_key || defaults.program_key || DEFAULT_PROGRAM);
  const program = PROGRAMS[programKey];
  if (!program) return { error: `Unknown programme "${programKey}".` };
  const n = cleanName(input.recipient_name);
  if ('error' in n) return { error: n.error };
  const e = cleanEmail(input.recipient_email);
  if ('error' in e) return { error: e.error };
  const cohort = String(input.cohort || defaults.cohort || program.defaultCohort).trim().slice(0, 40);
  const start = isoDate(input.start_date) || isoDate(defaults.start_date) || program.defaultStart;
  const end = isoDate(input.end_date) || isoDate(defaults.end_date) || program.defaultEnd;
  if (end < start) return { error: 'End date is before the start date.' };
  return { value: { recipient_name: n.name!, recipient_email: e.email, program_key: programKey, cohort, start_date: start, end_date: end } };
};

const findDuplicate = async (v: { recipient_name: string; recipient_email: string | null; program_key: string; cohort: string }) =>
  v.recipient_email
    ? getOne(`SELECT code FROM certificates WHERE status = 'valid' AND program_key = ? AND cohort = ? AND LOWER(recipient_email) = ?`,
        [v.program_key, v.cohort, v.recipient_email])
    : getOne(`SELECT code FROM certificates WHERE status = 'valid' AND program_key = ? AND cohort = ? AND LOWER(recipient_name) = ? AND recipient_email IS NULL`,
        [v.program_key, v.cohort, v.recipient_name.toLowerCase()]);

const insertCertificate = async (v: NonNullable<ReturnType<typeof prepare>['value']>, userId: number | null) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    if (await getOne(`SELECT id FROM certificates WHERE code = ?`, [code])) continue;
    const r = await run(
      `INSERT INTO certificates (code, recipient_name, recipient_email, program_key, cohort, start_date, end_date, issued_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [code, v.recipient_name, v.recipient_email, v.program_key, v.cohort, v.start_date, v.end_date, userId]
    );
    if (r.lastID) return getOne(`SELECT * FROM certificates WHERE id = ?`, [r.lastID]);
  }
  throw new Error('Could not allocate a unique certificate code.');
};

const withProgram = (c: any) => c && { ...c, program_title: PROGRAMS[c.program_key]?.title || c.program_key, verify_url: verifyUrl(c.code) };

// ---------- public ----------

const hits = new Map<string, { count: number; reset: number }>();
const clientIp = (req: Request) => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();

/** GET /certificates/verify/:code — public, read-only, rate limited. Never returns the email address. */
export const verifyCertificate = async (req: Request, res: Response) => {
  const ip = clientIp(req);
  const now = Date.now();
  const h = hits.get(ip);
  if (h && h.reset > now) {
    if (++h.count > 60) return fail(res, 429, 'Too many checks. Please wait a minute and try again.');
  } else {
    hits.set(ip, { count: 1, reset: now + 60_000 });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }

  const code = normaliseCode(req.params.code);
  res.set('Cache-Control', 'no-store');
  if (!code) return fail(res, 404, 'No certificate was found with this ID.');
  const c = await getOne(`SELECT * FROM certificates WHERE code = ?`, [code]);
  if (!c) return fail(res, 404, 'No certificate was found with this ID.');

  return ok(res, {
    code: c.code,
    recipient_name: c.recipient_name,
    program_title: PROGRAMS[c.program_key]?.title || c.program_key,
    cohort: c.cohort,
    start_date: c.start_date,
    end_date: c.end_date,
    issued_at: c.issued_at,
    status: c.status,
    replaced_by: c.status === 'revoked' ? c.replaced_by : null,
    issuer: SIGNER.organization,
  });
};

// ---------- admin ----------

export const getCertificateMeta = async (_req: AuthRequest, res: Response) => {
  const cohorts = await query(`SELECT DISTINCT cohort FROM certificates ORDER BY cohort`);
  return ok(res, {
    programs: Object.values(PROGRAMS).map((p) => ({ key: p.key, title: p.title, defaultCohort: p.defaultCohort, defaultStart: p.defaultStart, defaultEnd: p.defaultEnd })),
    cohorts: cohorts.map((r: any) => r.cohort),
    signer: SIGNER,
    signers: SIGNERS.map(({ name, title }) => ({ name, title })),
    verifyBase: `${PUBLIC_SITE_URL}/verify`,
    emailConfigured: !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  });
};

export const listCertificates = async (req: AuthRequest, res: Response) => {
  const where: string[] = [];
  const params: any[] = [];
  const { q, cohort, status, program_key } = req.query as Record<string, string>;
  if (q) {
    where.push(`(LOWER(recipient_name) LIKE ? OR LOWER(COALESCE(recipient_email, '')) LIKE ? OR code LIKE ?)`);
    params.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`, `%${q.toUpperCase()}%`);
  }
  if (cohort) { where.push(`cohort = ?`); params.push(cohort); }
  if (status) { where.push(`status = ?`); params.push(status); }
  if (program_key) { where.push(`program_key = ?`); params.push(program_key); }
  const rows = await query(
    `SELECT * FROM certificates ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY issued_at DESC, id DESC LIMIT 5000`,
    params
  );
  return ok(res, rows.map(withProgram));
};

export const createCertificate = async (req: AuthRequest, res: Response) => {
  const p = prepare(req.body || {});
  if ('error' in p) return fail(res, 400, p.error!);
  const dup = await findDuplicate(p.value!);
  if (dup && !req.body?.allow_duplicate) return fail(res, 409, `This person already has a valid certificate for this cohort (${dup.code}).`);
  const cert = await insertCertificate(p.value!, req.user?.id || null);
  await logActivity(req.user?.id || null, req.user?.email || null, 'ISSUE_CERTIFICATE', 'certificates', `Issued ${cert.code} to ${cert.recipient_name}`, clientIp(req));
  return ok(res, withProgram(cert), 'Certificate issued.', 201);
};

export const bulkCreateCertificates = async (req: AuthRequest, res: Response) => {
  const rows: IssueInput[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const defaults: IssueInput = req.body?.defaults || {};
  if (!rows.length) return fail(res, 400, 'No rows to import.');
  if (rows.length > 1000) return fail(res, 400, 'Import at most 1000 people at a time.');

  const created: any[] = [];
  const skipped: { row: number; name: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const p = prepare(rows[i], defaults);
    const label = String(rows[i]?.recipient_name || '').trim();
    if ('error' in p) { skipped.push({ row: i + 1, name: label, reason: p.error! }); continue; }
    const v = p.value!;
    const key = `${v.program_key}|${v.cohort}|${v.recipient_email || v.recipient_name.toLowerCase()}`;
    if (seen.has(key)) { skipped.push({ row: i + 1, name: v.recipient_name, reason: 'Duplicate row in this file.' }); continue; }
    seen.add(key);
    const dup = await findDuplicate(v);
    if (dup) { skipped.push({ row: i + 1, name: v.recipient_name, reason: `Already has certificate ${dup.code}.` }); continue; }
    created.push(withProgram(await insertCertificate(v, req.user?.id || null)));
  }
  await logActivity(req.user?.id || null, req.user?.email || null, 'BULK_ISSUE_CERTIFICATES', 'certificates',
    `Issued ${created.length} certificates (${skipped.length} skipped)`, clientIp(req));
  return ok(res, { created, skipped }, `Issued ${created.length} certificate(s).`, 201);
};

export const revokeCertificate = async (req: AuthRequest, res: Response) => {
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!reason) return fail(res, 400, 'Please give a reason for revoking.');
  const c = await getOne(`SELECT * FROM certificates WHERE id = ?`, [req.params.id]);
  if (!c) return fail(res, 404, 'Certificate not found.');
  if (c.status === 'revoked') return fail(res, 409, 'This certificate is already revoked.');
  await run(`UPDATE certificates SET status = 'revoked', revoked_reason = ?, revoked_at = CURRENT_TIMESTAMP WHERE id = ?`, [reason, c.id]);
  await logActivity(req.user?.id || null, req.user?.email || null, 'REVOKE_CERTIFICATE', 'certificates', `Revoked ${c.code}: ${reason}`, clientIp(req));
  return ok(res, withProgram(await getOne(`SELECT * FROM certificates WHERE id = ?`, [c.id])), 'Certificate revoked.');
};

/** Issues a corrected copy (e.g. a fixed name spelling) and revokes the old one, pointing it at the new code. */
export const reissueCertificate = async (req: AuthRequest, res: Response) => {
  const old = await getOne(`SELECT * FROM certificates WHERE id = ?`, [req.params.id]);
  if (!old) return fail(res, 404, 'Certificate not found.');
  if (old.status === 'revoked') return fail(res, 409, 'This certificate is already revoked; issue a new one instead.');
  const p = prepare({
    recipient_name: req.body?.recipient_name ?? old.recipient_name,
    recipient_email: req.body?.recipient_email ?? old.recipient_email,
    program_key: old.program_key,
    cohort: req.body?.cohort ?? old.cohort,
    start_date: req.body?.start_date ?? old.start_date,
    end_date: req.body?.end_date ?? old.end_date,
  });
  if ('error' in p) return fail(res, 400, p.error!);
  const fresh = await insertCertificate(p.value!, req.user?.id || null);
  await run(`UPDATE certificates SET status = 'revoked', revoked_reason = ?, revoked_at = CURRENT_TIMESTAMP, replaced_by = ? WHERE id = ?`,
    [`Replaced by ${fresh.code}`, fresh.code, old.id]);
  await logActivity(req.user?.id || null, req.user?.email || null, 'REISSUE_CERTIFICATE', 'certificates', `Reissued ${old.code} as ${fresh.code}`, clientIp(req));
  return ok(res, withProgram(fresh), 'Corrected certificate issued; the old one is revoked.', 201);
};

export const downloadCertificatePdf = async (req: AuthRequest, res: Response) => {
  const c = await getOne(`SELECT * FROM certificates WHERE id = ?`, [req.params.id]);
  if (!c) return fail(res, 404, 'Certificate not found.');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${certificateFileName(c)}"`);
  res.setHeader('Cache-Control', 'no-store');
  renderCertificate(c, res);
  if (req.query.download) {
    await logActivity(req.user?.id || null, req.user?.email || null, 'DOWNLOAD_CERTIFICATE', 'certificates', `Downloaded ${c.code}`, clientIp(req));
  }
};

export const downloadCertificatesZip = async (req: AuthRequest, res: Response) => {
  const ids: number[] = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
  if (!ids.length) return fail(res, 400, 'Select at least one certificate.');
  if (ids.length > 500) return fail(res, 400, 'Download at most 500 certificates at a time.');
  const certs = await query(`SELECT * FROM certificates WHERE id = ANY(?::int[])`, [ids]);
  if (!certs.length) return fail(res, 404, 'No certificates found.');

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="NilePixel-Certificates-${new Date().toISOString().slice(0, 10)}.zip"`);
  const zip = archiver('zip', { zlib: { level: 6 } });
  zip.on('error', (err: Error) => { console.error('zip failed', err); res.destroy(err); });
  zip.pipe(res);
  for (const c of certs) zip.append(await renderCertificateBuffer(c), { name: certificateFileName(c) });
  await zip.finalize();
  await logActivity(req.user?.id || null, req.user?.email || null, 'DOWNLOAD_CERTIFICATES', 'certificates', `Downloaded ${certs.length} certificates as zip`, clientIp(req));
};

// ---------- email ----------

const transport = () =>
  nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_PORT === '465',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

async function sendCertificateEmail(c: any) {
  const program = PROGRAMS[c.program_key]?.title || 'NilePixel programme';
  const first = c.recipient_name.split(' ')[0];
  const link = verifyUrl(c.code);
  const pdf = await renderCertificateBuffer(c);
  await transport().sendMail({
    from: process.env.SMTP_FROM || `"NilePixel Technologies" <${process.env.SMTP_USER}>`,
    to: c.recipient_email,
    subject: `Your Certificate of Completion: ${program}`,
    text: [
      `Hi ${first},`,
      '',
      `Congratulations on completing the ${program} (${c.cohort}). Your certificate of completion is attached.`,
      '',
      `Certificate ID: ${c.code}`,
      `Anyone can confirm it is genuine by scanning the QR code on the certificate or visiting: ${link}`,
      '',
      `Stay connected for future programmes and updates on our Telegram channel: ${TELEGRAM_URL}`,
      '',
      'Congratulations again,',
      `${SIGNER.name}`,
      `${SIGNER.title}, ${SIGNER.organization}`,
    ].join('\n'),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2a44;max-width:560px">
<p>Hi ${esc(first)},</p>
<p>Congratulations on completing the <b>${esc(program)}</b> (${esc(c.cohort)}). Your <b>Certificate of Completion</b> is attached to this email.</p>
<p style="background:#fff3e8;border-left:3px solid #f5821f;padding:12px 14px;margin:18px 0">
Certificate ID: <b>${esc(c.code)}</b><br>
Anyone can confirm it is genuine by scanning the QR code on the certificate or visiting
<a href="${esc(link)}" style="color:#dc6a12">${esc(link)}</a>.</p>
<p>Stay connected for future programmes and updates on our <a href="${TELEGRAM_URL}" style="color:#dc6a12">Telegram channel</a>.</p>
<p>Congratulations again,<br><b>${esc(SIGNER.name)}</b><br>${esc(SIGNER.title)}, ${esc(SIGNER.organization)}</p></div>`,
    attachments: [{ filename: certificateFileName(c), content: pdf, contentType: 'application/pdf' }],
  });
  await run(`UPDATE certificates SET emailed_at = CURRENT_TIMESTAMP WHERE id = ?`, [c.id]);
}

export const emailCertificate = async (req: AuthRequest, res: Response) => {
  if (!process.env.SMTP_HOST) return fail(res, 503, 'Email is not configured on the server (SMTP settings missing).');
  const c = await getOne(`SELECT * FROM certificates WHERE id = ?`, [req.params.id]);
  if (!c) return fail(res, 404, 'Certificate not found.');
  if (c.status !== 'valid') return fail(res, 409, 'Revoked certificates cannot be sent.');
  if (!c.recipient_email) return fail(res, 400, 'This certificate has no email address.');
  try {
    await sendCertificateEmail(c);
  } catch (err: any) {
    console.error('certificate email failed', err);
    return fail(res, 502, `Email could not be sent: ${err?.message || 'unknown error'}`);
  }
  await logActivity(req.user?.id || null, req.user?.email || null, 'EMAIL_CERTIFICATE', 'certificates', `Emailed ${c.code} to ${c.recipient_email}`, clientIp(req));
  return ok(res, withProgram(await getOne(`SELECT * FROM certificates WHERE id = ?`, [c.id])), 'Certificate emailed.');
};

// Bulk emails are sent one at a time in the background, so the request returns immediately.
const emailQueue: number[] = [];
let emailWorker: Promise<void> | null = null;
const emailProgress = { sent: 0, failed: 0, failures: [] as { code: string; reason: string }[] };

async function drainEmailQueue() {
  while (emailQueue.length) {
    const id = emailQueue.shift()!;
    const c = await getOne(`SELECT * FROM certificates WHERE id = ?`, [id]);
    if (!c || c.status !== 'valid' || !c.recipient_email) continue;
    try {
      await sendCertificateEmail(c);
      emailProgress.sent++;
    } catch (err: any) {
      emailProgress.failed++;
      emailProgress.failures.push({ code: c.code, reason: err?.message || 'unknown error' });
      if (emailProgress.failures.length > 50) emailProgress.failures.shift();
    }
    await new Promise((r) => setTimeout(r, 1500)); // stay well inside SMTP rate limits
  }
  emailWorker = null;
}

export const emailCertificatesBulk = async (req: AuthRequest, res: Response) => {
  if (!process.env.SMTP_HOST) return fail(res, 503, 'Email is not configured on the server (SMTP settings missing).');
  const ids: number[] = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
  if (!ids.length) return fail(res, 400, 'Select at least one certificate.');
  const eligible = await query(
    `SELECT id FROM certificates WHERE id = ANY(?::int[]) AND status = 'valid' AND recipient_email IS NOT NULL`, [ids]);
  const queued = eligible.map((r: any) => r.id).filter((id: number) => !emailQueue.includes(id));
  if (!emailWorker && !emailQueue.length) Object.assign(emailProgress, { sent: 0, failed: 0, failures: [] });
  emailQueue.push(...queued);
  if (!emailWorker) emailWorker = drainEmailQueue();
  await logActivity(req.user?.id || null, req.user?.email || null, 'EMAIL_CERTIFICATES', 'certificates', `Queued ${queued.length} certificate emails`, clientIp(req));
  return ok(res, { queued: queued.length, skipped: ids.length - queued.length }, `${queued.length} email(s) queued.`, 202);
};

export const emailQueueStatus = async (_req: AuthRequest, res: Response) =>
  ok(res, { pending: emailQueue.length, running: !!emailWorker, ...emailProgress });
