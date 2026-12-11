/**
 * Programmes NilePixel issues certificates for. The certificate text for each one is built here,
 * so wording changes need no database edits.
 */
export interface Segment {
  text: string;
  bold?: boolean;
}

export interface ProgramTemplate {
  key: string;
  title: string;
  defaultCohort: string;
  defaultStart: string; // YYYY-MM-DD
  defaultEnd: string; // YYYY-MM-DD
  /** Paragraphs of the certificate body; each is a list of plain and bold runs. */
  body: (c: { name: string; firstName: string; cohort: string; dates: string }) => Segment[][];
}

export const PROGRAMS: Record<string, ProgramTemplate> = {
  'ai-web-bootcamp': {
    key: 'ai-web-bootcamp',
    title: 'AI Web Development Bootcamp',
    defaultCohort: 'Cohort A',
    defaultStart: '2026-11-07',
    defaultEnd: '2026-11-09',
    body: ({ name, firstName, cohort, dates }) => [
      [
        { text: 'This certificate is awarded to ' },
        { text: name, bold: true },
        { text: ' in recognition of the successful completion of the free 3-day ' },
        { text: 'AI Web Development Bootcamp', bold: true },
        { text: ` (${cohort}), delivered live online by ` },
        { text: 'NilePixel Technologies', bold: true },
        { text: ` ${dates}.` },
      ],
      [
        { text: `Over three live sessions, ${firstName} learned how full-stack web applications are built, practised prompt engineering with AI tools including ` },
        { text: 'Bolt.new, Lovable and v0', bold: true },
        { text: ', and built and deployed a real website using ' },
        { text: 'Supabase and Vercel', bold: true },
        { text: '.' },
      ],
      [{ text: `We wish ${name} continued success in all future learning and professional endeavours.` }],
    ],
  },
};

export const DEFAULT_PROGRAM = 'ai-web-bootcamp';

/** Who signs every certificate. Put a transparent PNG at assets/signature.png to replace the typed signature. */
export const SIGNER = {
  name: 'Abdurehman Kero',
  title: 'General Manager',
  organization: 'NilePixel Technologies',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};

export const formatDate = (iso: string) => {
  const { y, m, d } = parts(iso);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

/** "from November 7 to 9, 2026", or the full form when months or years differ. */
export const formatRange = (start?: string | null, end?: string | null) => {
  if (!start && !end) return '';
  if (!start || !end || start === end) return `on ${formatDate((start || end)!)}`;
  const a = parts(start);
  const b = parts(end);
  if (a.y === b.y && a.m === b.m) return `from ${MONTHS[a.m - 1]} ${a.d} to ${b.d}, ${a.y}`;
  if (a.y === b.y) return `from ${MONTHS[a.m - 1]} ${a.d} to ${MONTHS[b.m - 1]} ${b.d}, ${a.y}`;
  return `from ${formatDate(start)} to ${formatDate(end)}`;
};
