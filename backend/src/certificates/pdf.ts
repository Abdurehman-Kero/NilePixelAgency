import fs from 'fs';
import path from 'path';
import { Writable } from 'stream';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { PROGRAMS, SIGNERS, ORGANIZATION, formatRange, formatDate } from './programs.js';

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
const INK = '#1a2747';
const BODY = '#3f4a63';
const ACCENT = '#ef7a16';
const LINE = '#eba352'; // gold-orange frame and rules
const DIVIDER = '#8a93b5';
const PAPER = '#fdfaf4';
const WAVE = '#f1e9dc';
const SIGN_INK = '#1a2a6c';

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
  serif: 'PlayfairDisplay-Regular.ttf',
  serifBold: 'PlayfairDisplay-Bold.ttf',
  serifItalic: 'PlayfairDisplay-Italic.ttf',
  serifSemi: 'PlayfairDisplay-SemiBold.ttf',
} as const;

function drawMark(doc: PDFKit.PDFDocument, x: number, y: number, height: number, color = INK, accent = ACCENT) {
  const s = height / 515;
  doc.save().translate(x, y).scale(s).translate(-250, -380);
  for (const d of MARK_PATHS) doc.path(d).fill(color);
  doc.roundedRect(775, 754, 123, 127, 8).fill(accent);
  doc.restore();
  return (785 * s); // drawn width
}

/** Centred text with letter spacing (pdfkit's `characterSpacing` shifts the centre, so measure it ourselves). */
function spacedCentered(doc: PDFKit.PDFDocument, text: string, cx: number, y: number, spacing: number) {
  const w = doc.widthOfString(text, { characterSpacing: spacing }) - spacing;
  doc.text(text, cx - w / 2, y, { characterSpacing: spacing, lineBreak: false });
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

/** Fine wavy guilloche lines across the page, like security paper. */
function guilloche(doc: PDFKit.PDFDocument, W: number, H: number) {
  doc.save().lineWidth(0.35).strokeColor(WAVE);
  for (let y = -10, i = 0; y < H + 10; y += 7, i++) {
    for (let x = 0; x <= W; x += 6) {
      const py = y + 2.4 * Math.sin(x / 42 + i * 0.4) + 1.1 * Math.sin(x / 19 - i * 0.3);
      if (x === 0) doc.moveTo(x, py);
      else doc.lineTo(x, py);
    }
    doc.stroke();
  }
  doc.restore();
}

/** Scroll flourish for the top-left corner; other corners are drawn mirrored. */
function flourish(doc: PDFKit.PDFDocument, x: number, y: number, sx: 1 | -1, sy: 1 | -1) {
  doc.save().translate(x, y).scale(sx, sy).lineWidth(0.9).strokeColor(LINE).lineCap('round');
  const half = (swap: boolean) => {
    const P = (a: number, b: number): [number, number] => (swap ? [b, a] : [a, b]);
    const m = (...p: [number, number]) => doc.moveTo(...p);
    const c = (a: [number, number], b: [number, number], d: [number, number]) => doc.bezierCurveTo(a[0], a[1], b[0], b[1], d[0], d[1]);
    m(...P(7, 7));
    c(P(13, 3), P(22, 3), P(27, 7));
    c(P(31, 10.5), P(28, 15.5), P(24, 13.5));
    c(P(21.5, 12), P(22.5, 8.8), P(25, 9.2));
    doc.stroke();
    m(...P(27, 7));
    c(P(32, 4), P(38, 4.5), P(42, 6));
    doc.stroke();
    doc.circle(...P(45, 6.4), 0.9).fill(LINE);
  };
  half(false);
  half(true);
  // centre leaf
  doc.moveTo(7, 7).bezierCurveTo(10, 10, 15, 11, 18, 18).bezierCurveTo(11, 15, 10, 10, 7, 7).fillAndStroke(LINE, LINE);
  doc.circle(5, 5, 1.6).fill(LINE);
  doc.restore();
}

function star(doc: PDFKit.PDFDocument, cx: number, cy: number, r: number, color: string) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.42 : r;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  doc.polygon(...pts).fill(color);
}

/** Gold medal with ribbons, the NP mark, "CERTIFIED" and three stars. */
function medal(doc: PDFKit.PDFDocument, cx: number, cy: number, r: number) {
  const tail = (dir: 1 | -1) => {
    const x0 = cx + dir * r * 0.12;
    const yTop = cy + r * 0.35;
    const yBot = cy + r * 1.75;
    const xb = cx + dir * r * 0.95;
    const g = doc.linearGradient(x0, yTop, xb, yBot);
    g.stop(0, '#f2b35a').stop(1, '#d9821f');
    doc.polygon(
      [x0, yTop],
      [x0 + dir * r * 0.5, yTop - r * 0.05],
      [xb, yBot - r * 0.1],
      [xb - dir * r * 0.25, yBot - r * 0.32],
      [xb - dir * r * 0.5, yBot + r * 0.05],
    ).fill(g);
  };
  tail(-1);
  tail(1);

  const pts: [number, number][] = [];
  const n = 36;
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 ? r * 0.93 : r;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  const g = doc.radialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.05, cx, cy, r * 1.05);
  g.stop(0, '#ffe0a3').stop(0.5, '#f0a640').stop(1, '#c97614');
  doc.polygon(...pts).fill(g);
  const g2 = doc.radialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.05, cx, cy, r * 0.8);
  g2.stop(0, '#f3b457').stop(1, '#c97a1a');
  doc.circle(cx, cy, r * 0.8).fill(g2);
  doc.circle(cx, cy, r * 0.8).lineWidth(0.9).strokeColor('#fff4dc').stroke();
  doc.circle(cx, cy, r * 0.72).lineWidth(0.4).strokeColor('#fff4dc').stroke();
  const mh = r * 0.38;
  const mw = (785 / 515) * mh;
  drawMark(doc, cx - mw / 2, cy - r * 0.46, mh, '#ffffff', '#ffffff');
  doc.font('semibold').fontSize(r * 0.17).fillColor('#ffffff');
  spacedCentered(doc, 'CERTIFIED', cx, cy + r * 0.03, r * 0.02);
  for (const dx of [-1, 0, 1]) star(doc, cx + dx * r * 0.17, cy + r * 0.42, r * 0.06, '#ffffff');
}

function drawSigner(doc: PDFKit.PDFDocument, dir: string, s: (typeof SIGNERS)[number], x: number, lineY: number) {
  const file = path.join(dir, 'signatures', s.signatureFile);
  if (fs.existsSync(file)) {
    doc.image(file, x - 90, lineY - 82, { fit: [180, 78], align: 'center', valign: 'bottom' });
  } else {
    doc.font('script').fontSize(25).fillColor(SIGN_INK);
    doc.text(s.name, x - doc.widthOfString(s.name) / 2, lineY - 38, { lineBreak: false });
  }
  doc.moveTo(x - 98, lineY).lineTo(x + 98, lineY).lineWidth(0.8).strokeColor(LINE).stroke();
  doc.font('serifBold').fontSize(12).fillColor(INK);
  doc.text(s.name, x - doc.widthOfString(s.name) / 2, lineY + 7, { lineBreak: false });
  doc.font('serifItalic').fontSize(9.4).fillColor(BODY);
  doc.text(s.title, x - doc.widthOfString(s.title) / 2, lineY + 24, { lineBreak: false });
  doc.font('regular').fontSize(8.6).fillColor(INK);
  doc.text(ORGANIZATION, x - doc.widthOfString(ORGANIZATION) / 2, lineY + 39, { lineBreak: false });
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
      Author: ORGANIZATION,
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
  const centred = (text: string, y: number) => doc.text(text, cx - doc.widthOfString(text) / 2, y, { lineBreak: false });

  // Paper and frame
  doc.rect(0, 0, W, H).fill(PAPER);
  guilloche(doc, W, H);
  doc.rect(14, 14, W - 28, H - 28).lineWidth(1.6).strokeColor(LINE).stroke();
  doc.rect(20, 20, W - 40, H - 40).lineWidth(0.6).strokeColor(LINE).stroke();
  flourish(doc, 24, 24, 1, 1);
  flourish(doc, W - 24, 24, -1, 1);
  flourish(doc, 24, H - 24, 1, -1);
  flourish(doc, W - 24, H - 24, -1, -1);

  // Brand lock-up
  doc.font('semibold').fontSize(27);
  const wordW = doc.widthOfString('NilePixel');
  const markH = 40;
  const markW = (785 / 515) * markH;
  const groupW = markW + 12 + wordW;
  const gx = cx - groupW / 2;
  drawMark(doc, gx, 42, markH);
  doc.fillColor(INK).text('Nile', gx + markW + 12, 39, { continued: true, lineBreak: false }).fillColor(ACCENT).text('Pixel', { lineBreak: false });
  doc.font('medium').fontSize(8.6).fillColor(INK);
  doc.text('TECHNOLOGIES', gx + markW + 13, 71, { characterSpacing: 3.6, lineBreak: false });

  medal(doc, W - 100, 82, 39);

  // Title and divider
  doc.font('serifSemi').fontSize(41).fillColor(INK);
  centred('Certificate of Completion', 109);
  const dy = 174;
  doc.moveTo(cx - 205, dy).lineTo(cx - 12, dy).lineWidth(0.6).strokeColor(DIVIDER).stroke();
  doc.moveTo(cx + 12, dy).lineTo(cx + 205, dy).stroke();
  doc.polygon([cx, dy - 4.5], [cx + 4.5, dy], [cx, dy + 4.5], [cx - 4.5, dy]).fill(ACCENT);

  doc.font('regular').fontSize(14).fillColor(INK);
  centred('This is to certify that', 187);

  // Recipient
  let nameSize = 38;
  doc.font('script');
  while (nameSize > 24 && doc.fontSize(nameSize).widthOfString(cert.recipient_name) > 640) nameSize -= 1;
  doc.fontSize(nameSize).fillColor(ACCENT);
  centred(cert.recipient_name, 255 - nameSize * 1.1);
  doc.moveTo(cx - 323, 262).lineTo(cx + 323, 262).lineWidth(0.7).strokeColor(DIVIDER).stroke();

  doc.font('regular').fontSize(12.5).fillColor(INK);
  centred(program.completionLine, 277);

  doc.font('serifSemi').fontSize(29).fillColor(INK);
  centred(program.title, 293);

  // Cohort • month and year the programme ran (lining figures so "1" is full height)
  const held = cert.start_date || cert.end_date;
  const monthYear = held ? formatDate(held).replace(/ \d+,/, '') : '';
  const num = { lineBreak: false, features: ['lnum'] as PDFKit.Mixins.OpenTypeFeatures[] };
  doc.font('serifBold').fontSize(13).fillColor(INK);
  if (monthYear) {
    const gap = 22;
    const lw = doc.widthOfString(cert.cohort, num);
    const rw = doc.widthOfString(monthYear, num);
    const startX = cx - (lw + gap + rw) / 2;
    doc.text(cert.cohort, startX, 336, num);
    doc.circle(startX + lw + gap / 2, 345.5, 2).fill(ACCENT);
    doc.fillColor(INK).text(monthYear, startX + lw + gap, 336, num);
  } else {
    doc.text(cert.cohort, cx - doc.widthOfString(cert.cohort, num) / 2, 336, num);
  }

  // Short description
  const line = program.body({ name: cert.recipient_name, firstName: cert.recipient_name.split(/\s+/)[0], cohort: cert.cohort, dates: formatRange(cert.start_date, cert.end_date) })
    .map((r) => r.text)
    .join('');
  doc.font('serif').fontSize(11.5).fillColor(BODY);
  doc.text(line, 120, 372, { width: W - 240, align: 'center', lineGap: 3 });

  // Footer: signature | QR | signature, with thin dividers
  const lineY = 497;
  drawSigner(doc, dir, SIGNERS[0], 186, lineY);
  drawSigner(doc, dir, SIGNERS[1], W - 186, lineY);
  doc.lineWidth(0.6).strokeColor(LINE);
  doc.moveTo(319, 474).lineTo(319, 538).stroke();
  doc.moveTo(W - 319, 474).lineTo(W - 319, 538).stroke();

  const q = 50;
  const qy = 464;
  doc.roundedRect(cx - q / 2 - 6, qy - 6, q + 12, q + 12, 5).lineWidth(1.1).strokeColor(ACCENT).stroke();
  drawQr(doc, verifyUrl(cert.code), cx, qy + q / 2, q);
  doc.font('medium').fontSize(9).fillColor(INK);
  centred('Scan to Verify', qy + q + 12);
  doc.font('semibold').fontSize(9).fillColor(INK);
  centred(`ID ${cert.code}`, qy + q + 24);
  const issued = (cert.issued_at instanceof Date ? cert.issued_at.toISOString() : String(cert.issued_at)).slice(0, 10);
  doc.font('regular').fontSize(8.4).fillColor(BODY);
  centred(`Issued ${formatDate(issued)}`, qy + q + 37);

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
