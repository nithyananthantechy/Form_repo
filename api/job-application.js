'use strict';

/**
 * Vercel serverless function: POST /api/job-application
 *
 * Receives the job application as JSON (resume included as base64) and sends
 * one email with the full details + resume attachment to every recipient.
 *
 * Required environment variables:
 *   RESEND_API_KEY  - API key from https://resend.com/api-keys
 *   MAIL_FROM       - verified sender, e.g. "NiteHire Careers <careers@nitechspark.site>"
 *
 * Optional environment variables:
 *   MAIL_TO         - comma-separated recipients (defaults to the two addresses below)
 *   ALLOWED_ORIGIN  - CORS origin if the form is hosted on a different domain
 *   RESEND_API_URL  - override for testing
 */

const ROLE = 'Field Verification & Data Validation Executive';
const DEFAULT_RECIPIENTS = [
  'nithyananthan@nitechspark.site',
  'akashakashkumarm@gmail.com'
];
const ALLOWED_EXTENSIONS = new Set(['pdf', 'doc', 'docx']);
const MAX_RESUME_BYTES = 2 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4.2 * 1024 * 1024;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function todayInIndia() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function formatDisplayDate(value) {
  const date = new Date(`${value}T00:00:00+05:30`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeFilename(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const safe = base
    .replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (safe.length <= 140) return safe;
  const dot = safe.lastIndexOf('.');
  const ext = dot > -1 ? safe.slice(dot) : '';
  return safe.slice(0, 140 - ext.length) + ext;
}

function hasValidSignature(buffer, ext) {
  if (ext === 'pdf') {
    return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === 'docx') {
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  }
  if (ext === 'doc') {
    const signature = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(signature);
  }
  return false;
}

function validateApplication(data) {
  const errors = [];
  const app = {};

  const take = (key, { required = false, max = 200, label = key } = {}) => {
    const value = clean(data[key]).replace(/\r\n/g, '\n');
    if (required && !value) errors.push(`${label} is required.`);
    if (value.length > max) errors.push(`${label} is too long.`);
    return value;
  };

  app.fullName = take('fullName', { required: true, max: 120, label: 'Full name' });
  app.phone = take('phone', { required: true, max: 30, label: 'Mobile number' });
  app.email = take('email', { required: true, max: 254, label: 'Email' });
  app.city = take('city', { required: true, max: 120, label: 'Current city' });
  app.relocate = take('relocate', { required: true, max: 10, label: 'Relocation' });
  app.joiningDate = take('joiningDate', { required: true, max: 10, label: 'Joining date' });
  app.personality = take('personality', { required: true, max: 30, label: 'Personality' });
  app.english = take('english', { required: true, max: 30, label: 'English level' });
  app.kannada = take('kannada', { required: true, max: 40, label: 'Kannada proficiency' });
  app.qualification = take('qualification', { required: true, max: 60, label: 'Qualification' });
  app.experience = take('experience', { required: true, max: 40, label: 'Experience' });
  app.fieldExperience = take('fieldExperience', { required: true, max: 10, label: 'Verification experience' });
  app.otherLanguages = take('otherLanguages', { max: 200, label: 'Other languages' });
  app.company = take('company', { max: 160, label: 'Current / previous company' });
  app.resumeUrl = take('resumeUrl', { max: 500, label: 'LinkedIn / portfolio link' });
  app.notes = take('notes', { max: 1000, label: 'Additional notes' });
  app.consent = data.consent === true;

  if (app.fullName && app.fullName.length < 2) errors.push('Full name is too short.');
  if (app.phone) {
    const digits = app.phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) errors.push('Mobile number is invalid.');
  }
  if (app.email && !isEmail(app.email)) errors.push('Email address is invalid.');
  if (app.relocate && app.relocate !== 'Yes') {
    errors.push('Candidates must be willing to relocate to Bangalore.');
  }
  if (app.joiningDate) {
    if (!isValidISODate(app.joiningDate)) errors.push('Joining date is invalid.');
    else if (app.joiningDate < todayInIndia()) errors.push('Joining date cannot be in the past.');
  }
  if (app.resumeUrl) {
    try {
      const url = new URL(app.resumeUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid protocol');
    } catch (err) {
      errors.push('LinkedIn / portfolio link is invalid.');
    }
  }
  if (!app.consent) errors.push('Consent is required.');

  let resume = null;
  const rawResume = data.resume;
  if (!rawResume || typeof rawResume !== 'object' || Array.isArray(rawResume)) {
    errors.push('Resume file is required.');
  } else {
    const filename = sanitizeFilename(clean(rawResume.filename));
    const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';

    if (!filename || !ALLOWED_EXTENSIONS.has(ext)) {
      errors.push('Resume must be a PDF, DOC, or DOCX file.');
    } else {
      const rawData = typeof rawResume.data === 'string' ? rawResume.data.replace(/\s+/g, '') : '';
      const maxBase64Length = Math.ceil(MAX_RESUME_BYTES / 3) * 4 + 8;

      if (!rawData) {
        errors.push('Resume file is empty.');
      } else if (rawData.length > maxBase64Length) {
        errors.push('Resume must be 2 MB or smaller.');
      } else if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawData) || rawData.length % 4 !== 0) {
        errors.push('Resume file is not valid.');
      } else {
        const buffer = Buffer.from(rawData, 'base64');
        if (!buffer.length) errors.push('Resume file is empty.');
        else if (buffer.length > MAX_RESUME_BYTES) errors.push('Resume must be 2 MB or smaller.');
        else if (!hasValidSignature(buffer, ext)) errors.push('Resume file does not match its extension.');
        else {
          resume = {
            filename,
            ext,
            size: buffer.length,
            base64: buffer.toString('base64')
          };
        }
      }
    }
  }

  return { errors, app, resume };
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function safeText(value) {
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

function buildEmail(app, applicationId, resume) {
  const receivedAt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date());

  const rows = [
    ['Application ID', applicationId],
    ['Role', ROLE],
    ['Received', `${receivedAt} IST`],
    ['Full name', app.fullName],
    ['Mobile number', app.phone],
    ['Email', app.email],
    ['Current city', app.city],
    ['Willing to relocate to Bangalore', app.relocate],
    ['Earliest joining date', formatDisplayDate(app.joiningDate)],
    ['Personality', app.personality],
    ['English communication', app.english],
    ['Kannada proficiency', app.kannada],
    ['Other languages', app.otherLanguages],
    ['Highest qualification', app.qualification],
    ['Total work experience', app.experience],
    ['Field verification / data validation experience', app.fieldExperience],
    ['Current / previous company', app.company],
    ['LinkedIn / portfolio link', app.resumeUrl],
    ['Resume attached', `${resume.filename} (${formatBytes(resume.size)})`],
    ['Additional notes', safeText(app.notes)]
  ];

  const safeName = safeText(app.fullName).replace(/[\r\n]+/g, ' ').trim();
  const subject = `New application: ${safeName} - ${ROLE}`;

  const rowsHtml = rows.map(([label, value]) => {
    const display = escapeHtml(safeText(value)).replace(/\n/g, '<br>') || '&mdash;';
    return `
      <tr>
        <td style="width:36%;padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;vertical-align:top;">${escapeHtml(label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:14px;line-height:1.55;vertical-align:top;overflow-wrap:anywhere;">${display}</td>
      </tr>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background:#0b1329;padding:24px 26px;color:#ffffff;">
              <div style="font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#67e8f9;">NiteHire Careers &middot; Verified</div>
              <h1 style="margin:8px 0 4px;font-size:22px;line-height:1.3;color:#ffffff;">New job application</h1>
              <div style="font-size:14px;line-height:1.5;color:#cbd5e1;">${escapeHtml(ROLE)} &middot; Bangalore (On-site)</div>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 18px 8px;">
              <p style="margin:0 18px 14px;font-size:14px;line-height:1.6;color:#334155;">
                A new application has been submitted through the careers form. The candidate&rsquo;s resume is attached to this email.
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;border-spacing:0;overflow:hidden;">
                ${rowsHtml}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 36px 24px;color:#64748b;font-size:12px;line-height:1.6;">
              Reply directly to this email to contact the candidate at
              <a href="mailto:${escapeHtml(app.email)}" style="color:#0284c7;text-decoration:none;">${escapeHtml(app.email)}</a>.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `New job application - ${ROLE}`,
    '',
    ...rows.map(([label, value]) => `${label}: ${safeText(value).trim() || '-'}`),
    '',
    `Resume file "${resume.filename}" (${formatBytes(resume.size)}) is attached to this email.`,
    '',
    'Reply directly to this email to contact the candidate.'
  ].join('\n');

  return { subject, html, text };
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8'));
    if (typeof req.body === 'string') return JSON.parse(req.body);
    return req.body;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_REQUEST_BYTES) {
      const error = new Error('Request body is too large.');
      error.code = 'TOO_LARGE';
      throw error;
    }
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!apiKey || !from) {
    console.error('Email service is not configured: set RESEND_API_KEY and MAIL_FROM.');
    return sendJson(res, 500, { ok: false, error: 'Email service is not configured yet.' });
  }

  const recipients = (process.env.MAIL_TO || DEFAULT_RECIPIENTS.join(','))
    .split(',')
    .map(value => value.trim())
    .filter(isEmail);
  if (!recipients.length) {
    console.error('No valid email recipients are configured in MAIL_TO.');
    return sendJson(res, 500, { ok: false, error: 'Email recipients are not configured.' });
  }

  const contentLength = Number(req.headers && req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return sendJson(res, 413, { ok: false, error: 'Request is too large.' });
  }

  let data;
  try {
    data = await readJsonBody(req);
  } catch (err) {
    if (err && err.code === 'TOO_LARGE') {
      return sendJson(res, 413, { ok: false, error: 'Request is too large.' });
    }
    return sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
  }

  const { errors, app, resume } = validateApplication(data);
  if (errors.length) {
    return sendJson(res, 400, { ok: false, error: errors[0], errors });
  }

  const requestedId = clean(data.id);
  const applicationId = /^APP-[A-Za-z0-9-]{4,40}$/.test(requestedId)
    ? requestedId
    : `APP-${Date.now()}`;

  const { subject, html, text } = buildEmail(app, applicationId, resume);
  const emailPayload = {
    from,
    to: recipients,
    reply_to: app.email,
    subject,
    html,
    text,
    attachments: [{ filename: resume.filename, content: resume.base64 }]
  };

  let emailResponse;
  try {
    emailResponse = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(emailPayload)
    });
  } catch (err) {
    console.error('Resend request failed:', err && err.message);
    return sendJson(res, 502, { ok: false, error: 'Email delivery failed. Please try again shortly.' });
  }

  const result = await emailResponse.json().catch(() => ({}));
  if (!emailResponse.ok) {
    console.error('Resend rejected the email:', emailResponse.status, result && (result.message || result.name));
    return sendJson(res, 502, { ok: false, error: 'Email delivery failed. Please try again shortly.' });
  }

  return sendJson(res, 200, {
    ok: true,
    id: result.id || null,
    applicationId
  });
};
