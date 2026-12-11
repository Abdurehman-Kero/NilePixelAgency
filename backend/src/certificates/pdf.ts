import fs from 'fs';
import path from 'path';
import { Writable } from 'stream';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { PROGRAMS, SIGNER, formatDate, formatRange, type Segment } from './programs.js';

export interface CertificateData {
  code: string;
  recipient_name: string;
  program_key: string;
  cohort: string;
  start_date?: string | null;
  end_date?: string | null;
  issued_at: string | Date;
}

export const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://nilepixel.et').replace(/\/+$/, '');
export const verifyUrl = (code: string) => `${PUBLIC_SITE_URL}/verify/${encodeURIComponent(code)}`;

// Brand colours, matching the public site
const INK = '#1f2a44';
const BODY = '#46506a';
const MUTED = '#8791a7';
const ACCENT = '#f5821f';
const ACCENT_DARK = '#b8580f';
const NIGHT = '#14161b';
const RING = '#eef1f7';

// The NilePixel "NP" monogram (same paths as the site logo), drawn in a 785 x 515 box
const MARK_PATHS = [
  'M275 391H458Q474 391 486 404L735 662Q750 678 750 700V880H725Q700 880 683 860L318 465 268 420Q258 408 275 391Z',
  'M262 525Q262 515 272 523L432 681Q447 696 447 715V870Q447 881 436 881H325Q262 881 262 822Z',
  'M625 391H855C950 391 1025 465 1025 560C1025 660 950 727 860 727H790Q775 727 775 712V630Q775 618 790 618H840C865 618 880 595 880 568C880 545 865 526 840 526H755Q750 526 745 521L630 403Q620 394 625 391Z',
];

const ASSET_DIRS = [path.resolve(process.cwd(), 'assets'), path.resolve(process.cwd(), 'backend', 'assets')];
const assetsDir = () => ASSET_DIRS.find((d) => fs.existsSync(path.join(d, 'fonts'))) || ASSET_DIRS[0];

const FONTS = {
  regular: 'Poppins-Regular.ttf',
  medium: 'Poppins-Medium.ttf',
  semibold: 'Poppins-SemiBold.ttf',
  bold: 'Poppins-Bold.ttf',
  extrabold: 'Poppins-ExtraBold.ttf',
  script: 'GreatVibes-Regular.ttf',
} as const;

const toIsoDate = (v: string | Date) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

function drawMark(doc: PDFKit.PDFDocument, x: number, y: number, height: number) {
  const s = height / 515;
  doc.save().translate(x, y).scale(s).translate(-250, -380);
  for (const d of MARK_PATHS) doc.path(d).fill(INK);
  doc.roundedRect(775, 754, 123, 127, 8).fill(ACCENT);
  doc.restore();
  return (785 * s); // drawn width
}

/** Centred text with letter spacing (pdfkit's `characterSpacing` shifts the centre, so measure it ourselves). */
function spacedCentered(doc: PDFKit.PDFDocument, text: string, cx: number, y: number, spacing: number) {
  const w = doc.widthOfString(text, { characterSpacing: spacing }) - spacing;
  doc.text(text, cx - w / 2, y, { characterSpacing: spacing, lineBreak: false });
}

/**
 * Centred paragraph with mixed regular and bold words. pdfkit's own `continued` text misplaces
 * runs when centred lines change font, so words are measured, wrapped and drawn here.
 */
function paragraph(doc: PDFKit.PDFDocument, runs: Segment[], x: number, y: number, width: number, size: number) {
  const lineHeight = size * 1.62;
  const words: { text: string; bold: boolean; w: number }[] = [];
  for (const r of runs) {
    doc.font(r.bold ? 'semibold' : 'regular').fontSize(size);
    for (const piece of r.text.split(/(?<= )/)) {
      if (!piece) continue;
            words.push({ text: piece, bold: !!r.bold, w: doc.widthOfString(piece) });
    }
  }
  const spaceW = () => doc.font('regular').fontSize(size).widthOfString(' ');
  const lines: typeof words[] = [];
  let line: typeof words = [];
  let lineW = 0;
  for (const w of words) {
    const trimmedW = w.text.endsWith(' ') ? w.w - spaceW() : w.w;
    if (line.length && lineW + trimmedW > width) {
      lines.push(line);
      line = [];
      lineW = 0;
    }
    line.push(w);
    lineW += w.w;
  }
  if (line.length) lines.push(line);

  for (const l of lines) {
    const last = l[l.length - 1];
    const total = l.reduce((sum, w) => sum + w.w, 0) - (last.text.endsWith(' ') ? spaceW() : 0);
    let cx = x + (width - total) / 2;
    for (const w of l) {
      doc.font(w.bold ? 'semibold' : 'regular').fontSize(size).fillColor(w.bold ? INK : BODY);
      doc.text(w.text, cx, y, { lineBreak: false });
      cx += w.w;
    }
    y += lineHeight;
  }
  return y;
}

/** Text placed character by character around a circle, reading clockwise from the top. */
function ringText(doc: PDFKit.PDFDocument, text: string, cx: number, cy: number, r: number, size: number) {
  doc.font('semibold').fontSize(size).fillColor(INK);
  const total = doc.widthOfString(text);
  const circumference = 2 * Math.PI * r;
  const spare = Math.max(0, circumference - total) / text.length;
  let angle = -Math.PI / 2;
  for (const ch of text) {
    const w = doc.widthOfString(ch) + spare;
    const mid = angle + (w / 2) / r;
    const px = cx + r * Math.cos(mid);
    const py = cy + r * Math.sin(mid);
    doc.save().translate(px, py).rotate((mid * 180) / Math.PI + 90);
    doc.text(ch, -doc.widthOfString(ch) / 2, -size * 0.75, { lineBreak: false });
    doc.restore();
    angle += w / r;
  }
}

function drawQr(doc: PDFKit.PDFDocument, text: string, cx: number, cy: number, size: number) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const cell = size / n;
  const x0 = cx - size / 2;
  const y0 = cy - size / 2;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(x0 + c * cell, y0 + r * cell, cell + 0.15, cell + 0.15);
    }
  }
  doc.fill(INK);
}

/** Writes a certificate PDF to `out` and returns the document so callers can await 'end'. */
export function renderCertificate(cert: CertificateData, out: NodeJS.WritableStream) {
  const program = PROGRAMS[cert.program_key];
  if (!program) throw new Error(`Unknown programme: ${cert.program_key}`);

  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 0,
    info: {
      Title: `Certificate of Completion – ${cert.recipient_name}`,
      Author: SIGNER.organization,
      Subject: `${program.title}, ${cert.cohort}`,
      Keywords: cert.code,
    },
  });
  doc.pipe(out);

  const dir = assetsDir();
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(dir, 'fonts', file));

  const W = doc.page.width; // 841.89
  const H = doc.page.height; // 595.28
  const cx = W / 2;

  // Background: faint concentric rings, echoing the site's hero
  doc.lineWidth(0.6).strokeColor(RING);
  for (let r = 40; r < 900; r += 14) doc.circle(W * 0.86, H * 0.18, r).stroke();
  for (let r = 40; r < 700; r += 14) doc.circle(W * 0.1, H * 0.95, r).stroke();
  doc.rect(0, 0, W, H).fillOpacity(0.55).fill('#ffffff').fillOpacity(1);

  // Top and bottom bands: night with an orange stripe
  doc.rect(0, 0, W, 26).fill(NIGHT);
  doc.rect(0, 26, W, 6).fill(ACCENT);
  doc.rect(0, H - 32, W, 6).fill(ACCENT);
  doc.rect(0, H - 26, W, 26).fill(NIGHT);

  // Brand lock-up
  doc.font('semibold').fontSize(15);
  const wordW = doc.widthOfString('NilePixel');
  const markH = 24;
  const markW = (785 / 515) * markH;
  const groupW = markW + 8 + wordW;
  const gx = cx - groupW / 2;
  drawMark(doc, gx, 50, markH);
  doc.fillColor(INK).text('Nile', gx + markW + 8, 49, { continued: true, lineBreak: false }).fillColor(ACCENT).text('Pixel', { lineBreak: false });
  doc.font('medium').fontSize(5.6).fillColor(MUTED);
  doc.text('TECHNOLOGIES', gx + markW + 8.5, 67, { characterSpacing: 2.2, lineBreak: false });

  // Title
  doc.font('extrabold').fontSize(60).fillColor(INK);
  spacedCentered(doc, 'CERTIFICATE', cx, 86, 3);

  // Ribbon: "OF COMPLETION"
  const rw = 300, rh = 32, ry = 168;
  const rx = cx - rw / 2;
  doc.polygon([rx - 26, ry + 8], [rx + 4, ry + 8], [rx + 4, ry + rh + 8], [rx - 26, ry + rh + 8], [rx - 14, ry + rh / 2 + 8]).fill(ACCENT_DARK);
  doc.polygon([rx + rw + 26, ry + 8], [rx + rw - 4, ry + 8], [rx + rw - 4, ry + rh + 8], [rx + rw + 26, ry + rh + 8], [rx + rw + 14, ry + rh / 2 + 8]).fill(ACCENT_DARK);
  doc.polygon([rx, ry + rh], [rx + 4, ry + rh + 8], [rx + 4, ry + rh]).fill('#7a3a08');
  doc.polygon([rx + rw, ry + rh], [rx + rw - 4, ry + rh + 8], [rx + rw - 4, ry + rh]).fill('#7a3a08');
  const grad = doc.linearGradient(rx, ry, rx + rw, ry);
  grad.stop(0, '#f08a2c').stop(0.5, '#fbb065').stop(1, '#f08a2c');
  doc.rect(rx, ry, rw, rh).fill(grad);
  doc.font('bold').fontSize(16).fillColor(INK);
  spacedCentered(doc, 'OF COMPLETION', cx, ry + 6, 1.5);

  // Recipient
  doc.font('semibold').fontSize(10.5).fillColor(INK);
  spacedCentered(doc, 'PROUDLY PRESENTED TO', cx, 222, 1.6);

  let nameSize = 46;
  doc.font('script');
  while (nameSize > 26 && doc.fontSize(nameSize).widthOfString(cert.recipient_name) > 520) nameSize -= 2;
  doc.fontSize(nameSize).fillColor(INK);
  const nameW = doc.widthOfString(cert.recipient_name);
  doc.text(cert.recipient_name, cx - nameW / 2, 286 - nameSize * 1.05, { lineBreak: false });
  doc.moveTo(cx - 210, 292).lineTo(cx + 210, 292).lineWidth(0.8).strokeColor(INK).stroke();

  // Body
  const firstName = cert.recipient_name.split(/\s+/)[0];
  // non-breaking spaces keep the date phrase on one line
  const dates = formatRange(cert.start_date, cert.end_date).replace(/ /g, '\u00a0');
  const paragraphs = program.body({ name: cert.recipient_name, firstName, cohort: cert.cohort, dates });
  let y = 306;
  for (const p of paragraphs) y = paragraph(doc, p, 110, y, W - 220, 10.5) + 7;

  // Footer row: date | verification seal | signature
  const baseY = 498;
  const leftX = 196;
  const rightX = W - 196;

  doc.font('medium').fontSize(12).fillColor(INK);
  const issued = formatDate(toIsoDate(cert.issued_at));
  doc.text(issued, leftX - doc.widthOfString(issued) / 2, baseY - 20, { lineBreak: false });
  doc.moveTo(leftX - 100, baseY).lineTo(leftX + 100, baseY).lineWidth(0.8).strokeColor(INK).stroke();
  doc.font('semibold').fontSize(9.5).fillColor(INK);
  spacedCentered(doc, 'DATE OF ISSUE', leftX, baseY + 8, 1.2);

  const signature = path.join(dir, 'signature.png');
  if (fs.existsSync(signature)) {
    doc.image(signature, rightX - 70, baseY - 52, { fit: [140, 48], align: 'center', valign: 'bottom' });
  } else {
    doc.font('script').fontSize(30).fillColor(INK);
    const sw = doc.widthOfString(SIGNER.name);
    doc.text(SIGNER.name, rightX - sw / 2, baseY - 40, { lineBreak: false });
  }
  doc.moveTo(rightX - 100, baseY).lineTo(rightX + 100, baseY).lineWidth(0.8).strokeColor(INK).stroke();
  doc.font('semibold').fontSize(9.5).fillColor(INK);
  spacedCentered(doc, SIGNER.name.toUpperCase(), rightX, baseY + 8, 1.2);
  doc.font('regular').fontSize(8.5).fillColor(BODY);
  const role = `${SIGNER.title}, ${SIGNER.organization}`;
  doc.text(role, rightX - doc.widthOfString(role) / 2, baseY + 22, { lineBreak: false });

  // Verification seal with the QR code
  const sy = 484;
  doc.circle(cx, sy, 52).lineWidth(2).strokeColor(ACCENT).stroke();
  doc.circle(cx, sy, 49.5).fill('#ffffff');
  doc.circle(cx, sy, 37).lineWidth(0.8).strokeColor(ACCENT).stroke();
  ringText(doc, '• SCAN TO VERIFY • NILEPIXEL TECHNOLOGIES ', cx, sy, 40.5, 5.8);
  drawQr(doc, verifyUrl(cert.code), cx, sy, 48);
  doc.font('semibold').fontSize(8).fillColor(INK);
  spacedCentered(doc, `ID ${cert.code}`, cx, sy + 56, 0.8);
  doc.font('regular').fontSize(6.8).fillColor(MUTED);
  const site = `Verify at ${PUBLIC_SITE_URL.replace(/^https?:\/\//, '')}/verify`;
  doc.text(site, cx - doc.widthOfString(site) / 2, sy + 66, { lineBreak: false });

  doc.end();
  return doc;
}

/** Renders a certificate into memory (for email attachments and zip files). */
export function renderCertificateBuffer(cert: CertificateData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) { chunks.push(chunk); cb(); },
    });
    sink.on('finish', () => resolve(Buffer.concat(chunks)));
    sink.on('error', reject);
    try { renderCertificate(cert, sink); } catch (e) { reject(e); }
  });
}

export const certificateFileName = (cert: Pick<CertificateData, 'recipient_name' | 'code'>) =>
  `NilePixel-Certificate-${cert.recipient_name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${cert.code}.pdf`;
