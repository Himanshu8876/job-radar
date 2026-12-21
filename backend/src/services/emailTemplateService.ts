export function escapeEmailHtml(value: unknown): string {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getFrontendUrl(): string {
    return (
        process.env.FRONTEND_URL ||
        "https://jobraadar.netlify.app"
    ).replace(/\/+$/, "");
}

export function renderEmailLayout(
    title: string,
    content: string,
    options?: { footer?: string }
): string {
    const safeTitle = escapeEmailHtml(title);
    const footer = escapeEmailHtml(options?.footer || "Team Job Radar");

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;color:#111827;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#ffffff;">
    <tr>
      <td align="center" style="padding:32px 12px;">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
          <tr>
            <td style="padding:38px 44px 36px;">
              <p style="margin:0 0 20px;color:#111827;font-size:12px;font-weight:700;letter-spacing:1.8px;line-height:1.5;">JOB RADAR</p>
              <h1 style="margin:0 0 22px;color:#111827;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:700;line-height:1.5;">${safeTitle}</h1>
              ${content}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 44px;border-top:1px solid #e5e7eb;color:#4b5563;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;">
              ${footer}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buttonHtml(label: string, url: string): string {
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0 0;">
<tr><td align="center" bgcolor="#111827" style="background:#111827;border-radius:6px;">
<a href="${escapeEmailHtml(url)}" style="display:inline-block;padding:13px 22px;border:1px solid #111827;border-radius:6px;background:#111827;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:700;line-height:1.5;text-decoration:none;">${escapeEmailHtml(label)}</a>
</td></tr></table>`;
}

export function createOtpEmailHtml(otp: string): string {
    const code = escapeEmailHtml(otp);
    return renderEmailLayout(
        "Verify your email",
        `<p style="margin:0 0 14px;color:#111827;font-size:16px;line-height:1.6;">Enter this verification code to finish creating your account:</p>
<p style="margin:20px 0;color:#111827;font-size:32px;font-weight:700;letter-spacing:8px;line-height:1.5;">${code}</p>
<p style="margin:0;color:#4b5563;font-size:15px;line-height:1.6;">This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>`
    );
}

export function createPasswordResetOtpEmailHtml(otp: string): string {
    const code = escapeEmailHtml(otp);
    return renderEmailLayout(
        "Password reset verification",
        `<p style="margin:0 0 14px;color:#111827;font-size:16px;line-height:1.6;">Enter this code to continue your password reset request:</p>
<p style="margin:20px 0;color:#111827;font-size:32px;font-weight:700;letter-spacing:8px;line-height:1.5;">${code}</p>
<p style="margin:0;color:#4b5563;font-size:15px;line-height:1.6;">This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>`
    );
}

export function createWelcomeEmailHtml(name: string): string {
    const safeName = escapeEmailHtml(name || "there");
    const url = `${getFrontendUrl()}/jobs`;
    return renderEmailLayout(
        "Welcome to Job Radar",
        `<p style="margin:0 0 12px;color:#111827;font-size:16px;font-weight:600;line-height:1.6;">Hi ${safeName},</p>
<p style="margin:0;color:#111827;font-size:16px;line-height:1.6;">Thanks for joining Job Radar! We're excited to help you find opportunities that fit your goals.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:24px 0 0;">
<tr><td style="padding:16px 18px;border:1px solid #d1d5db;border-radius:6px;background:#f9fafb;color:#111827;font-size:15px;line-height:1.6;"><strong>Important:</strong> Complete your profile and job preferences to receive personalized daily job updates directly in your email.</td></tr>
</table>
<h2 style="margin:28px 0 12px;color:#111827;font-size:22px;font-weight:700;line-height:1.5;">Get started</h2>
<p style="margin:0 0 8px;color:#111827;font-size:16px;line-height:1.6;">1. Complete your profile and job preferences.</p>
<p style="margin:0 0 8px;color:#111827;font-size:16px;line-height:1.6;">2. Explore roles that match your goals.</p>
<p style="margin:0;color:#111827;font-size:16px;line-height:1.6;">3. Save jobs and keep track of your applications.</p>
${buttonHtml("Explore Jobs", url)}`
    );
}

export function createMatchingCompletionEmailHtml(newMatchCount: number): string {
    const safeCount = Number.isFinite(newMatchCount) ? Math.max(0, Math.floor(newMatchCount)) : 0;
    const matchesUrl = `${getFrontendUrl()}/matches`;
    const summary = safeCount === 0
        ? "Your matching job completed successfully, but no current matches were found."
        : `Your matching job completed successfully and found ${safeCount} new ${safeCount === 1 ? "match" : "matches"}.`;

    return renderEmailLayout(
        "Matching complete",
        `<p style="margin:0;color:#111827;font-size:16px;line-height:1.6;">${escapeEmailHtml(summary)}</p>
${buttonHtml("View Matches", matchesUrl)}
<p style="margin:22px 0 0;color:#4b5563;font-size:15px;line-height:1.6;">You can review your matches at any time on your Matches page.</p>`
    );
}

export interface JobMatchEmailItem {
    title: string;
    companyName: string;
    location: string | null;
    workplaceType: string | null;
    score: string | number;
    applicationUrl: string;
}

export function createJobMatchEmailHtml(jobs: JobMatchEmailItem[]): string {
    const safeJobs = jobs.map((job) => ({
        title: escapeEmailHtml(job.title),
        companyName: escapeEmailHtml(job.companyName),
        location: escapeEmailHtml(job.location || "Not specified"),
        workplaceType: escapeEmailHtml(job.workplaceType || "Not specified"),
        score: escapeEmailHtml(job.score),
        applicationUrl: escapeEmailHtml(job.applicationUrl),
    }));

    const jobCards = safeJobs.map((job) => `
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:18px 0;border:1px solid #e5e7eb;border-radius:8px;">
<tr><td style="padding:18px;">
<h2 style="margin:0 0 10px;color:#111827;font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:1.5;">${job.title}</h2>
<p style="margin:0 0 5px;color:#111827;font-size:15px;line-height:1.6;"><strong>Company:</strong> ${job.companyName}</p>
<p style="margin:0 0 5px;color:#111827;font-size:15px;line-height:1.6;"><strong>Location:</strong> ${job.location}</p>
<p style="margin:0 0 5px;color:#111827;font-size:15px;line-height:1.6;"><strong>Workplace:</strong> ${job.workplaceType}</p>
<p style="margin:0 0 16px;color:#111827;font-size:15px;line-height:1.6;"><strong>Match Score:</strong> ${job.score}%</p>
${buttonHtml("Apply Now", job.applicationUrl)}
</td></tr></table>`).join("");

    const count = safeJobs.length;
    return renderEmailLayout(
        "Your Job Radar matches",
        `<p style="margin:0;color:#111827;font-size:16px;line-height:1.6;">You have <strong>${count}</strong> new ${count === 1 ? "job match" : "job matches"} today.</p>
${jobCards}`
    );
}
