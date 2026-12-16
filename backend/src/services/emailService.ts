import { google } from "googleapis";
import { Resend } from "resend";

type GmailErrorDetails = {
    code?: unknown;
    response?: {
        status?: unknown;
        data?: {
            error?: string | {
                errors?: Array<{ reason?: unknown }>;
            };
            errors?: Array<{ reason?: unknown }>;
        };
    };
};

function hasGmailConfiguration(): boolean {
    return Boolean(
        process.env.GMAIL_CLIENT_ID
        && process.env.GMAIL_CLIENT_SECRET
        && process.env.GMAIL_REDIRECT_URI
        && process.env.GMAIL_REFRESH_TOKEN
        && process.env.GMAIL_SENDER
    );
}

function safeGmailErrorMessage(error: unknown): string {
    const details = error as GmailErrorDetails;
    const status = details?.response?.status;
    const responseError = details?.response?.data?.error;
    const nestedReasons = typeof responseError === "object"
        && responseError !== null
        ? responseError.errors?.map((item) => item.reason)
        : [];
    const reasons = [
        ...(details?.response?.data?.errors?.map((item) => item.reason) ?? []),
        ...(nestedReasons ?? []),
    ]
        .filter((reason): reason is string => typeof reason === "string");

    if (
        status === 401
        || details?.code === "invalid_grant"
        || responseError === "invalid_grant"
    ) {
        return "Gmail authentication failed. Re-authorize the Gmail account.";
    }

    if (
        status === 429
        || reasons.some((reason) =>
            /quota|rate.?limit|daily.?limit/i.test(reason)
        )
    ) {
        return "Gmail quota or rate limit was reached.";
    }

    if (status === 403) {
        return "Gmail access was denied. Check the Gmail API and gmail.send authorization.";
    }

    return "Gmail email delivery failed.";
}

async function sendWithGmail(
    to: string,
    subject: string,
    html: string
) {
    const sender = process.env.GMAIL_SENDER!;
    if (/[\r\n]/.test(to) || /[\r\n]/.test(sender)) {
        throw new Error("Email address contains an invalid header value.");
    }

    const auth = new google.auth.OAuth2(
        process.env.GMAIL_CLIENT_ID,
        process.env.GMAIL_CLIENT_SECRET,
        process.env.GMAIL_REDIRECT_URI
    );
    auth.setCredentials({
        refresh_token: process.env.GMAIL_REFRESH_TOKEN,
    });

    const encodedSubject = Buffer.from(subject, "utf8").toString("base64");
    const encodedHtml = Buffer.from(html, "utf8")
        .toString("base64")
        .match(/.{1,76}/g)
        ?.join("\r\n") ?? "";
    const message = [
        `To: ${to}`,
        `From: ${sender}`,
        `Subject: =?UTF-8?B?${encodedSubject}?=`,
        "MIME-Version: 1.0",
        "Content-Type: text/html; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        encodedHtml,
    ].join("\r\n");
    const raw = Buffer.from(message, "utf8").toString("base64url");

    try {
        return await google.gmail({ version: "v1", auth }).users.messages.send({
            userId: "me",
            requestBody: { raw },
        });
    } catch (error) {
        throw new Error(safeGmailErrorMessage(error));
    }
}

async function sendWithResend(
    to: string,
    subject: string,
    html: string
) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
        throw new Error("Resend email delivery is not configured.");
    }

    const resend = new Resend(apiKey);
    const result = await resend.emails.send({
        from: "Job Radar <onboarding@resend.dev>",
        to,
        subject,
        html,
    });

    if (result.error) {
        throw new Error("Resend email delivery failed.");
    }

    return result;
}

export async function sendEmail(
    to: string,
    subject: string,
    html: string
) {
    const provider = process.env.EMAIL_PROVIDER?.toLowerCase();

    if (provider && provider !== "gmail" && provider !== "resend") {
        throw new Error("EMAIL_PROVIDER must be gmail or resend.");
    }

    const useGmail = provider === "gmail"
        || (provider !== "resend" && hasGmailConfiguration());

    if (!useGmail || !hasGmailConfiguration()) {
        return sendWithResend(to, subject, html);
    }

    try {
        return await sendWithGmail(to, subject, html);
    } catch (error) {
        if (!process.env.RESEND_API_KEY) {
            throw error;
        }

        console.warn("Gmail delivery failed; attempting Resend fallback.");
        try {
            return await sendWithResend(to, subject, html);
        } catch {
            throw new Error(
                "Email delivery failed through Gmail and Resend."
            );
        }
    }
}
