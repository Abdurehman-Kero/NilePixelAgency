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
  /** The line between the recipient's name and the programme title. */
  completionLine: string;
  /** The certificate's closing paragraph, as plain and bold runs. */
  body: (c: { name: string; firstName: string; cohort: string; dates: string }) => Segment[];
}

export const PROGRAMS: Record<string, ProgramTemplate> = {
  'ai-web-bootcamp': {
    key: 'ai-web-bootcamp',
    title: 'AI Web Development Bootcamp',
    defaultCohort: 'Cohort A',
    defaultStart: '2026-11-07',
    defaultEnd: '2026-11-09',
    completionLine: 'has successfully completed all live sessions of the',
    body: () => [
      { text: 'In recognition of successfully completing hands-on training in building\nand deploying full-stack web applications with modern AI tools.' },
    ],
  },
};

export const DEFAULT_PROGRAM = 'ai-web-bootcamp';

export interface Signer {
  name: string;
  title: string;
  /** Transparent PNG in assets/signatures; a typed signature is drawn when the file is missing. */
  signatureFile: string;
}

export const ORGANIZATION = 'NilePixel Technologies';

/** Who signs every certificate, left to right. */
export const SIGNERS: Signer[] = [
  {
    name: 'Abdurehman Kero',
    title: 'Co-Founder & General Manager',
    signatureFile: 'abdurehman-kero.png',
  },
  {
    name: 'Miftah Yebrahim',
    title: 'Co-Founder & Head of Marketing',
    signatureFile: 'miftah-yebrahim.png',
  },
];

/** The main signatory, used in emails. */
export const SIGNER = { name: SIGNERS[0].name, title: SIGNERS[0].title, organization: ORGANIZATION };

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
