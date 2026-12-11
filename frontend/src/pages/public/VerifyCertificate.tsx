import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ShieldCheck, ShieldAlert, ShieldX, Search, Loader2, Award, ArrowRight } from 'lucide-react';
import { api } from '../../services/api';
import { PageHeader } from '../../components/ui/PageHeader';

interface Verified {
  code: string;
  recipient_name: string;
  program_title: string;
  cohort: string;
  start_date: string | null;
  end_date: string | null;
  issued_at: string;
  status: 'valid' | 'revoked';
  replaced_by: string | null;
  issuer: string;
}

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'found'; cert: Verified }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (v?: string | null) => {
  if (!v) return '';
  const [y, m, d] = v.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};
const range = (a?: string | null, b?: string | null) => {
  if (!a || !b || a === b) return longDate(a || b);
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  if (ay === by && am === bm) return `${MONTHS[am - 1]} ${ad} to ${bd}, ${ay}`;
  return `${longDate(a)} to ${longDate(b)}`;
};

const Detail: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="border-t border-line py-3 sm:flex sm:items-baseline sm:justify-between sm:gap-6">
    <dt className="text-xs font-medium uppercase tracking-[0.12em] text-muted">{label}</dt>
    <dd className="mt-1 text-[15px] font-medium text-ink sm:mt-0 sm:text-right">{value}</dd>
  </div>
);

export const VerifyCertificate: React.FC = () => {
  const { code } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(code || '');
  const [state, setState] = useState<State>({ kind: code ? 'loading' : 'idle' });

  useEffect(() => {
    if (!code) {
      setState({ kind: 'idle' });
      return;
    }
    setInput(code);
    let active = true;
    setState({ kind: 'loading' });
    api
      .get(`/certificates/verify/${encodeURIComponent(code)}`)
      .then((res) => {
        if (!active) return;
        if (res.success) setState({ kind: 'found', cert: res.data });
        else if (res.status === 404) setState({ kind: 'missing' });
        else setState({ kind: 'error', message: res.message || 'We could not check this certificate right now.' });
      })
      .catch(() => active && setState({ kind: 'error', message: 'We could not reach the verification service. Please try again.' }));
    return () => {
      active = false;
    };
  }, [code]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim().toUpperCase();
    if (clean) navigate(`/verify/${encodeURIComponent(clean)}`);
  };

  return (
    <>
      <Helmet>
        <title>Verify a Certificate | NilePixel Technologies</title>
        <meta name="description" content="Check that a NilePixel Technologies certificate is genuine." />
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      <PageHeader
        eyebrow="Certificate verification"
        title="Verify a NilePixel certificate"
        description="Scan the QR code on a certificate, or enter its ID below, to confirm it was issued by NilePixel Technologies."
      />

      <section className="section pt-2 sm:pt-6">
        <div className="container-page max-w-3xl space-y-8">
          <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
            <label className="relative flex-1">
              <span className="sr-only">Certificate ID</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Certificate ID, e.g. NP-7K3M-9Q2F"
                className="field !pl-11 font-mono uppercase tracking-wide"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button type="submit" className="btn-primary !rounded-full sm:!px-7">Verify</button>
          </form>

          {state.kind === 'loading' && (
            <div className="card flex items-center justify-center gap-3 p-10 text-sm text-body">
              <Loader2 className="h-5 w-5 animate-spin text-accent" /> Checking certificate…
            </div>
          )}

          {state.kind === 'found' && state.cert.status === 'valid' && (
            <div className="overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-lift">
              <div className="flex items-center gap-3 bg-emerald-50 px-6 py-4 sm:px-8">
                <ShieldCheck className="h-7 w-7 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-base font-semibold text-emerald-800">Verified certificate</p>
                  <p className="text-sm text-emerald-700">This certificate is genuine and was issued by {state.cert.issuer}.</p>
                </div>
              </div>
              <div className="px-6 py-7 sm:px-8">
                <p className="eyebrow">Certificate of Completion</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{state.cert.recipient_name}</h2>
                <p className="mt-2 text-body">has successfully completed the {state.cert.program_title}.</p>
                <dl className="mt-6">
                  <Detail label="Programme" value={state.cert.program_title} />
                  <Detail label="Cohort" value={state.cert.cohort} />
                  {state.cert.start_date && <Detail label="Held" value={range(state.cert.start_date, state.cert.end_date)} />}
                  <Detail label="Issued" value={longDate(state.cert.issued_at)} />
                  <Detail label="Certificate ID" value={<span className="font-mono">{state.cert.code}</span>} />
                </dl>
              </div>
            </div>
          )}

          {state.kind === 'found' && state.cert.status === 'revoked' && (
            <div className="overflow-hidden rounded-3xl border border-red-200 bg-white shadow-card">
              <div className="flex items-center gap-3 bg-red-50 px-6 py-4 sm:px-8">
                <ShieldX className="h-7 w-7 shrink-0 text-red-600" />
                <div>
                  <p className="text-base font-semibold text-red-800">This certificate is no longer valid</p>
                  <p className="text-sm text-red-700">Certificate {state.cert.code} was revoked by {state.cert.issuer}.</p>
                </div>
              </div>
              {state.cert.replaced_by && (
                <div className="px-6 py-5 text-sm text-body sm:px-8">
                  It was replaced by a corrected certificate.{' '}
                  <Link to={`/verify/${state.cert.replaced_by}`} className="font-semibold text-accent hover:underline">
                    View {state.cert.replaced_by}
                  </Link>
                </div>
              )}
            </div>
          )}

          {state.kind === 'missing' && (
            <div className="card flex items-start gap-3 p-6">
              <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-red-500" />
              <div>
                <p className="font-semibold text-ink">No certificate found</p>
                <p className="mt-1 text-sm leading-relaxed text-body">
                  No NilePixel certificate has the ID <span className="font-mono font-semibold">{code}</span>. Check the ID on the certificate and try again.
                  A certificate that cannot be found here was not issued by NilePixel Technologies.
                </p>
              </div>
            </div>
          )}

          {state.kind === 'error' && (
            <div className="card p-6 text-sm text-body">{state.message}</div>
          )}

          {state.kind === 'idle' && (
            <div className="card flex items-start gap-3 p-6">
              <Award className="mt-0.5 h-6 w-6 shrink-0 text-accent" />
              <p className="text-sm leading-relaxed text-body">
                Every NilePixel certificate has a QR code and an ID such as <span className="font-mono">NP-7K3M-9Q2F</span>. Scanning the code opens this page with the
                result. Only certificates issued by NilePixel Technologies are shown as verified.
              </p>
            </div>
          )}

          <p className="text-center text-sm text-muted">
            Questions about a certificate?{' '}
            <Link to="/contact" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              Contact us <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </p>
        </div>
      </section>
    </>
  );
};

export default VerifyCertificate;
