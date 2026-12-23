# Field Verification & Data Validation Executive — Application Form

A responsive job application form for the **Field Verification & Data Validation Executive** role in Bangalore, with resume upload and automatic email delivery to the hiring team.

## Files

- `verification-data-validation-executive-form.html` — the complete form (HTML + CSS + JS in one file)
- `api/job-application.js` — Vercel serverless function that validates the submission and emails the details + resume
- `vercel.json` — serves the form at `/` on Vercel

## How a submission works

1. The candidate fills the form and uploads a resume (**PDF, DOC, or DOCX, max 2 MB**).
2. The browser validates everything and sends the form data plus the resume (base64) to `POST /api/job-application`.
3. The serverless function validates the data and resume again.
4. It sends **one email with all details and the resume attached** to both addresses:
   - `nithyananthan@nitechspark.site`
   - `akashakashkumarm@gmail.com`
5. The candidate's email is set as **Reply-To**, so either recipient can reply directly to the candidate.
6. The success screen confirms the application and resume were emailed.

If automatic email delivery is unavailable, the form falls back to the existing WhatsApp / Email / Download copy options and asks the candidate to attach their resume manually.

## Where the data is stored

- **Primary record:** The full application and resume attachment are delivered to and stored in the two email inboxes above.
- **Browser copy:** A copy without the resume file contents is saved in the candidate's browser under `localStorage` key `nitehire_job_applications` (for the "Download copy" feature).
- **No database:** This project does not currently store submissions in a database or dashboard. The serverless function only holds the request in memory while sending the email.
- **Resume privacy:** The resume is stored in the recipient mailboxes (and as an attachment in email provider systems), not in browser storage. Only the resume file name, type, and size are kept in the local browser copy.

## Setup (Vercel + Resend)

1. Import this repository into Vercel. The form will be available at `/`.
2. Create a free [Resend](https://resend.com) account.
3. Your sending domain is already verified in Resend: **`career.nitechspark.site`**. Use a sender on that domain, such as `NiteHire Careers <careers@career.nitechspark.site>`.
4. Create an API key in Resend → **API Keys**.
5. Add these environment variables in Vercel → Project → **Settings → Environment Variables**:

   | Variable | Value |
   | --- | --- |
   | `RESEND_API_KEY` | `re_...` from Resend |
   | `MAIL_FROM` | `NiteHire Careers <careers@career.nitechspark.site>` |
   | `MAIL_TO` | Optional — defaults to both email addresses above |
   | `ALLOWED_ORIGIN` | Optional — only needed if the form is hosted on a different domain |

6. Redeploy the project after adding the variables.

> **Important:** `MAIL_FROM` must use the verified domain `career.nitechspark.site` (not `nitechspark.site`), otherwise Resend rejects the email. Do not commit `.env` — it contains your API key and is already listed in `.gitignore`.

## Hosting the form somewhere else

If the HTML is hosted separately (for example on GitHub Pages), change `CONFIG.endpoint` in the HTML from `/api/job-application` to the full URL of the deployed function, such as:

```js
endpoint: 'https://your-project.vercel.app/api/job-application',
```

Then set `ALLOWED_ORIGIN` in Vercel to the origin where the form is hosted (or leave it unset to allow any origin).

## Testing locally

```bash
# Serve the folder on http://localhost:3000
npx serve .

# Test the serverless function with Vercel CLI
npx vercel dev
```

For local email testing, copy `.env.example` to `.env` and add your Resend key.

Opening the HTML directly with `file://` will not reach `/api/job-application`; the form will fall back to WhatsApp / Email.

## Limits

- Resume: PDF, DOC, or DOCX; maximum 2 MB; file signature checked on the server
- Request: maximum 4.2 MB (Vercel's request body limit is about 4.5 MB)
- Email sending timeout: 20 seconds on the browser, Vercel function limit applies on the server
