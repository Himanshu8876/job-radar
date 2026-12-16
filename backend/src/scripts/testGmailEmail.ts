import dotenv = require("dotenv");
import { sendEmail } from "../services/emailService";

dotenv.config({ quiet: true });

async function main(): Promise<void> {
    const recipient = process.env.TEST_EMAIL?.trim();
    if (!recipient || /[\r\n]/.test(recipient)) {
        throw new Error("Set TEST_EMAIL to a valid test recipient.");
    }

    if (process.env.EMAIL_PROVIDER?.toLowerCase() !== "gmail") {
        throw new Error("Set EMAIL_PROVIDER=gmail before running this test.");
    }

    const requiredGmailSettings = [
        "GMAIL_CLIENT_ID",
        "GMAIL_CLIENT_SECRET",
        "GMAIL_REDIRECT_URI",
        "GMAIL_REFRESH_TOKEN",
        "GMAIL_SENDER",
    ];
    const missingSetting = requiredGmailSettings.find(
        (setting) => !process.env[setting]
    );
    if (missingSetting) {
        throw new Error(`Missing required Gmail setting: ${missingSetting}.`);
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    try {
        await sendEmail(
            recipient,
            `Job Radar Gmail test ${new Date().toISOString()}`,
            "<p>This is a one-time Gmail delivery test for Job Radar.</p>"
        );
        console.log("Gmail test email delivered successfully.");
    } finally {
        if (resendApiKey !== undefined) {
            process.env.RESEND_API_KEY = resendApiKey;
        }
    }
}

main().catch((error: unknown) => {
    const message = error instanceof Error
        ? error.message
        : "Unexpected Gmail test failure.";
    console.error(`Gmail test email failed: ${message}`);
    process.exitCode = 1;
});
