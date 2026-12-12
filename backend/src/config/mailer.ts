import nodemailer from 'nodemailer';

/**
 * Outgoing email.
 *
 * Render's free plan blocks outbound SMTP (ports 25, 465 and 587), so on the live server mail goes
 * through Brevo's HTTPS API when BREVO_API_KEY is set. SMTP remains as a fallback for local runs and
 * paid hosting, with short timeouts so a blocked port fails fast instead of hanging the request.
 *
 *   BREVO_API_KEY      Brevo API key (Brevo > SMTP & API > API keys)
 *   MAIL_FROM_EMAIL    sender address, verified in Brevo (defaults to SMTP_USER)
 *   MAIL_FROM_NAME     sender name (defaults to "NilePixel Technologies")
 */

export interface MailAttachment {
  filename: string;
  content: Buffer;
}

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: MailAttachment[];
}

const fromEmail = () => process.env.MAIL_FROM_EMAIL || process.env.SMTP_USER || '';
const fromName = () => process.env.MAIL_FROM_NAME || 'NilePixel Technologies';

export const emailProvider = (): 'brevo' | 'smtp' | null => {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  return null;
};

export const isEmailConfigured = () => emailProvider() !== null && !!fromEmail();

async function sendWithBrevo(mail: Mail) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY!, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: fromName(), email: fromEmail() },
      to: [{ email: mail.to }],
      subject: mail.subject,
      htmlContent: mail.html,
      ...(mail.text ? { textContent: mail.text } : {}),
      ...(mail.replyTo ? { replyTo: { email: mail.replyTo } } : {}),
      ...(mail.attachments?.length
        ? { attachment: mail.attachments.map((a) => ({ name: a.filename, content: a.content.toString('base64') })) }
        : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    throw new Error(`Brevo rejected the email (${res.status}): ${body?.message || res.statusText}`);
  }
}

async function sendWithSmtp(mail: Mail) {
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  await transporter.sendMail({
    from: `"${fromName()}" <${fromEmail()}>`,
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    replyTo: mail.replyTo,
    attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: a.content })),
  });
}

export async function sendMail(mail: Mail) {
  const provider = emailProvider();
  if (!provider || !fromEmail()) throw new Error('Email is not configured on the server.');
  if (provider === 'brevo') return sendWithBrevo(mail);
  try {
    return await sendWithSmtp(mail);
  } catch (err: any) {
    if (['ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'ENETUNREACH'].includes(err?.code)) {
      throw new Error('Could not reach the SMTP server. If the backend runs on Render\'s free plan, SMTP is blocked: set BREVO_API_KEY instead.');
    }
    throw err;
  }
}
