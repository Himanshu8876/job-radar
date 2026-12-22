import { Router, Request, Response } from "express";
import {
    createHash,
    createHmac,
    randomBytes,
    randomInt,
    timingSafeEqual,
} from "crypto";
import bcrypt = require("bcrypt");
import pool from "../config/db";
import type { PoolClient } from "pg";
import jwt = require("jsonwebtoken");
import { authenticateToken, AuthRequest } from "../middleware/authMiddleware";
import { sendEmail } from "../services/emailService";
import {
    createOtpEmailHtml,
    createPasswordResetOtpEmailHtml,
    createWelcomeEmailHtml,
} from "../services/emailTemplateService";
import {
    canUsePasswordAuthentication,
    getGoogleWelcomeName,
    resolveGoogleAccountMatch,
    shouldSendGoogleWelcomeEmail,
    verifyGoogleIdToken,
} from "../services/googleAuthService";

const router = Router();

const signupOtpLifetimeSeconds = 10 * 60;
const signupResendCooldownSeconds = 60;
const signupMaxAttempts = 5;
const signupMaxResends = 3;
const resetOtpLifetimeSeconds = 10 * 60;
const resetOtpResendCooldownSeconds = 60;
const resetOtpMaxAttempts = 5;
const resetOtpMaxResends = 3;
const resetTokenLifetimeMinutes = 15;
const genericResetMessage =
    "If this email is associated with an account, enter the code to continue.";
const genericVerificationMessage =
    "If this address can be registered, a verification code will be sent.";

function isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPassword(password: string): boolean {
    return password.length >= 8
        && /[A-Z]/.test(password)
        && /[a-z]/.test(password)
        && /[0-9]/.test(password)
        && /[^A-Za-z0-9]/.test(password);
}

function createOtpHash(
    email: string,
    otp: string,
    purpose: "signup" | "password-reset" = "signup"
): string {
    const secret = process.env.OTP_HASH_SECRET || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error("OTP_HASH_SECRET or JWT_SECRET must be configured.");
    }

    return createHmac("sha256", secret)
        .update(`job-radar-${purpose}:${email}:${otp}`)
        .digest("hex");
}

function createResetTokenHash(token: string): string {
    return createHash("sha256")
        .update(`job-radar-verified-reset:${token}`)
        .digest("hex");
}

function createJwt(user: { id: number | string; email: string }): string {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
        throw new Error("JWT_SECRET is not configured.");
    }

    return jwt.sign(
        { userId: user.id, email: user.email },
        jwtSecret,
        { expiresIn: "7d" }
    );
}

async function withTransaction<T>(
    callback: (client: PoolClient) => Promise<T>
): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await callback(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function incrementRateLimit(
    client: PoolClient,
    action: string,
    subject: string,
    windowSeconds: number
): Promise<number> {
    const subjectHash = createHash("sha256").update(subject).digest("hex");
    const result = await client.query<{ request_count: number }>(
        `INSERT INTO auth_request_limits (
             action, subject_hash, window_started_at, request_count
         )
         VALUES ($1, $2, NOW(), 1)
         ON CONFLICT (action, subject_hash)
         DO UPDATE SET
             window_started_at = CASE
                 WHEN auth_request_limits.window_started_at
                     <= NOW() - ($3 * INTERVAL '1 second')
                 THEN NOW()
                 ELSE auth_request_limits.window_started_at
             END,
             request_count = CASE
                 WHEN auth_request_limits.window_started_at
                     <= NOW() - ($3 * INTERVAL '1 second')
                 THEN 1
                 ELSE auth_request_limits.request_count + 1
             END
         RETURNING request_count`,
        [action, subjectHash, windowSeconds]
    );
    return Number(result.rows[0].request_count);
}


router.post("/auth/signup", async (req: Request, res: Response) => {
    try {
        const { email, password, confirmPassword, name } = req.body ?? {};
        const trimmedName = typeof name === "string" ? name.trim() : "";
        const normalizedEmail =
            typeof email === "string" ? email.trim().toLowerCase() : "";

        if (
            trimmedName.length < 2
            || trimmedName.length > 100
            || !isValidEmail(normalizedEmail)
            || normalizedEmail.length > 255
            || typeof password !== "string"
            || !isValidPassword(password)
            || password !== confirmPassword
        ) {
            return res.status(400).json({
                message: "Enter a valid name and email, a matching confirmation, and a password that meets every requirement.",
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");
        const otpHash = createOtpHash(normalizedEmail, otp);
        const clientIp = req.ip || req.socket.remoteAddress || "unknown";

        const shouldSendOtp = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [normalizedEmail]
            );
            const existingUser = await client.query(
                "SELECT id FROM users WHERE LOWER(email) = $1",
                [normalizedEmail]
            );
            if (existingUser.rows.length > 0) {
                return false;
            }

            const pendingResult = await client.query<{
                expires_at: Date;
            }>(
                `SELECT expires_at
                 FROM pending_signups
                 WHERE email = $1
                 FOR UPDATE`,
                [normalizedEmail]
            );
            const pending = pendingResult.rows[0];
            if (pending && new Date(pending.expires_at).getTime() > Date.now()) {
                return false;
            }

            const ipRequestCount = await incrementRateLimit(
                client,
                "signup_ip",
                clientIp,
                60 * 60
            );
            if (ipRequestCount > 10) {
                return false;
            }

            await client.query(
                `INSERT INTO pending_signups (
                     email, name, password_hash, otp_hash, expires_at,
                     attempts, resend_count, last_sent_at
                 )
                 VALUES ($1, $2, $3, $4, NOW() + INTERVAL '10 minutes', 0, 0, NOW())
                 ON CONFLICT (email)
                 DO UPDATE SET
                     name = EXCLUDED.name,
                     password_hash = EXCLUDED.password_hash,
                     otp_hash = EXCLUDED.otp_hash,
                     expires_at = EXCLUDED.expires_at,
                     attempts = 0,
                     resend_count = 0,
                     last_sent_at = NOW()`,
                [normalizedEmail, trimmedName, passwordHash, otpHash]
            );
            return true;
        });

        let emailSent = false;
        if (shouldSendOtp) {
            await sendEmail(
                normalizedEmail,
                "Your Job Radar verification code",
                createOtpEmailHtml(otp)
            );
            emailSent = true;
        }

        return res.status(202).json({
            message: genericVerificationMessage,
            emailSent,
            expiresInSeconds: signupOtpLifetimeSeconds,
            resendAfterSeconds: signupResendCooldownSeconds,
        });
    } catch (error) {
        console.error(
            "Signup verification could not be started:",
            error instanceof Error ? error.message : "Unknown error"
        );

        return res.status(500).json({
            message: "Unable to start email verification. Please try again.",
        });
    }
});

router.post("/auth/signup/resend", async (req: Request, res: Response) => {
    try {
        const email = typeof req.body?.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";
        if (!isValidEmail(email) || email.length > 255) {
            return res.status(200).json({
                message: genericVerificationMessage,
                resendAfterSeconds: signupResendCooldownSeconds,
            });
        }

        const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");
        const otpHash = createOtpHash(email, otp);
        const shouldSendOtp = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [email]
            );
            const pendingResult = await client.query<{
                expires_at: Date;
                attempts: number;
                resend_count: number;
                last_sent_at: Date;
            }>(
                `SELECT expires_at, attempts, resend_count, last_sent_at
                 FROM pending_signups
                 WHERE email = $1
                 FOR UPDATE`,
                [email]
            );
            const pending = pendingResult.rows[0];
            if (
                !pending
                || pending.resend_count >= signupMaxResends
                || new Date(pending.last_sent_at).getTime()
                    > Date.now() - signupResendCooldownSeconds * 1000
            ) {
                return false;
            }

            await client.query(
                `UPDATE pending_signups
                 SET otp_hash = $2,
                     expires_at = NOW() + INTERVAL '10 minutes',
                     attempts = 0,
                     resend_count = resend_count + 1,
                     last_sent_at = NOW()
                 WHERE email = $1`,
                [email, otpHash]
            );
            return true;
        });

        let emailSent = false;
        if (shouldSendOtp) {
            await sendEmail(
                email,
                "Your Job Radar verification code",
                createOtpEmailHtml(otp)
            );
            emailSent = true;
        }

        return res.status(200).json({
            message: genericVerificationMessage,
            emailSent,
            resendAfterSeconds: signupResendCooldownSeconds,
        });
    } catch (error) {
        console.error(
            "Signup verification resend failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(500).json({
            message: "Unable to resend the verification code. Please try again.",
        });
    }
});

router.post("/auth/signup/verify", async (req: Request, res: Response) => {
    try {
        const email = typeof req.body?.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";
        const otp = typeof req.body?.otp === "string" ? req.body.otp : "";
        if (!isValidEmail(email) || email.length > 255 || !/^\d{6}$/.test(otp)) {
            return res.status(400).json({
                message: "Invalid or expired verification code.",
            });
        }

        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
            console.error("JWT_SECRET is not configured");
            return res.status(500).json({
                message: "Authentication configuration error",
            });
        }

        const outcome = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [email]
            );
            const pendingResult = await client.query<{
                email: string;
                name: string;
                password_hash: string;
                otp_hash: string;
                expires_at: Date;
                attempts: number;
            }>(
                `SELECT email, name, password_hash, otp_hash, expires_at, attempts
                 FROM pending_signups
                 WHERE email = $1
                 FOR UPDATE`,
                [email]
            );
            const pending = pendingResult.rows[0];
            if (
                !pending
                || new Date(pending.expires_at).getTime() <= Date.now()
                || pending.attempts >= signupMaxAttempts
            ) {
                if (pending && new Date(pending.expires_at).getTime() <= Date.now()) {
                    await client.query(
                        "DELETE FROM pending_signups WHERE email = $1",
                        [email]
                    );
                }
                return { status: "invalid" as const };
            }

            const candidateHash = Buffer.from(createOtpHash(email, otp), "hex");
            const storedHash = Buffer.from(pending.otp_hash, "hex");
            const otpMatches = candidateHash.length === storedHash.length
                && timingSafeEqual(candidateHash, storedHash);
            if (!otpMatches) {
                await client.query(
                    `UPDATE pending_signups
                     SET attempts = attempts + 1
                     WHERE email = $1`,
                    [email]
                );
                return { status: "invalid" as const };
            }

            const existingUser = await client.query(
                "SELECT id FROM users WHERE LOWER(email) = $1",
                [email]
            );
            if (existingUser.rows.length > 0) {
                await client.query(
                    "DELETE FROM pending_signups WHERE email = $1",
                    [email]
                );
                return { status: "duplicate" as const };
            }

            const userResult = await client.query<{
                id: number;
                email: string;
                created_at: Date;
            }>(
                `INSERT INTO users (email, password_hash, email_verified)
                 VALUES ($1, $2, TRUE)
                 RETURNING id, email, created_at`,
                [email, pending.password_hash]
            );
            await client.query(
                "DELETE FROM pending_signups WHERE email = $1",
                [email]
            );
            return {
                status: "created" as const,
                user: userResult.rows[0],
                name: pending.name,
            };
        });

        if (outcome.status !== "created") {
            return res.status(outcome.status === "duplicate" ? 409 : 400).json({
                message: outcome.status === "duplicate"
                    ? "Unable to complete verification. Please sign in or try again."
                    : "Invalid or expired verification code.",
            });
        }

        const token = createJwt(outcome.user);
        let welcomeEmailSent = false;
        try {
            await sendEmail(
                outcome.user.email,
                "Welcome to Job Radar!",
                createWelcomeEmailHtml(outcome.name)
            );
            welcomeEmailSent = true;
        } catch (error) {
            console.error(
                "Welcome email failed after account creation:",
                error instanceof Error ? error.message : "Unknown error"
            );
        }

        return res.status(200).json({
            message: "Email verified successfully",
            user: outcome.user,
            token,
            welcomeEmailSent,
        });
    } catch (error) {
        console.error(
            "Signup verification failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(500).json({
            message: "Unable to verify your email. Please try again.",
        });
    }
});

router.post("/auth/forgot-password", async (req: Request, res: Response) => {
    const email = typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (!isValidEmail(email) || email.length > 255) {
        return res.status(400).json({
            message: "Enter a valid email address.",
        });
    }

    const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const otpHash = createOtpHash(email, otp, "password-reset");
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    try {
        const challengeState = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [email]
            );
            const emailCount = await incrementRateLimit(
                client,
                "password_reset_otp_email",
                email,
                60 * 60
            );
            const ipCount = await incrementRateLimit(
                client,
                "password_reset_otp_ip",
                clientIp,
                60 * 60
            );
            if (emailCount > 4 || ipCount > 10) {
                return { limited: true as const };
            }

            const existingChallengeResult = await client.query<{
                expires_at: Date;
                last_sent_at: Date;
            }>(
                `SELECT expires_at, last_sent_at
                 FROM password_reset_otp_challenges
                 WHERE email = $1
                 FOR UPDATE`,
                [email]
            );
            const existingChallenge = existingChallengeResult.rows[0];
            if (
                existingChallenge
                && new Date(existingChallenge.expires_at).getTime() > Date.now()
            ) {
                return {
                    limited: false as const,
                    shouldSend: false,
                    ...existingChallenge,
                };
            }

            const userResult = await client.query<{ id: number; password_hash: string | null }>(
                `SELECT id, password_hash
                 FROM users
                 WHERE LOWER(email) = $1 AND email_verified = TRUE`,
                [email]
            );
            const userId = userResult.rows[0]?.id ?? null;
            const canResetPassword = canUsePasswordAuthentication(
                userResult.rows[0]?.password_hash
            );
            if (!canResetPassword) {
                await client.query(
                    "DELETE FROM password_reset_otp_challenges WHERE email = $1",
                    [email]
                );
                return {
                    limited: false as const,
                    shouldSend: false,
                    expires_at: new Date(),
                    last_sent_at: new Date(),
                };
            }
            const insertedChallenge = await client.query<{
                expires_at: Date;
                last_sent_at: Date;
            }>(
                `INSERT INTO password_reset_otp_challenges (
                     email, user_id, otp_hash, expires_at, attempts,
                     resend_count, last_sent_at
                 )
                 VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes', 0, 0, NOW())
                 ON CONFLICT (email)
                 DO UPDATE SET
                     user_id = EXCLUDED.user_id,
                     otp_hash = EXCLUDED.otp_hash,
                     expires_at = EXCLUDED.expires_at,
                     attempts = 0,
                     resend_count = 0,
                     last_sent_at = NOW()
                 RETURNING expires_at, last_sent_at`,
                [email, userId, otpHash]
            );
            return {
                limited: false as const,
                shouldSend: true,
                ...insertedChallenge.rows[0],
            };
        });

        if (challengeState.limited) {
            return res.status(429).json({
                message: "Unable to send a code right now. Please try again later.",
                emailSent: false,
            });
        }

        let emailSent = false;
        if (challengeState.shouldSend) {
            try {
                await sendEmail(
                    email,
                    "Your Job Radar password reset code",
                    createPasswordResetOtpEmailHtml(otp)
                );
                emailSent = true;
            } catch (error) {
                console.error(
                    "Password reset verification email failed:",
                    error instanceof Error ? error.message : "Unknown error"
                );
                return res.status(503).json({
                    message: "Unable to send the code. Please try again.",
                    emailSent: false,
                    challengeActive: true,
                    expiresInSeconds: resetOtpLifetimeSeconds,
                    resendAfterSeconds: resetOtpResendCooldownSeconds,
                });
            }
        }
        const expiresInSeconds = Math.max(
            0,
            Math.ceil((new Date(challengeState.expires_at).getTime() - Date.now()) / 1000)
        );
        const resendAfterSeconds = Math.max(
            0,
            Math.ceil(
                (new Date(challengeState.last_sent_at).getTime()
                    + resetOtpResendCooldownSeconds * 1000
                    - Date.now()) / 1000
            )
        );
        return res.status(200).json({
            message: genericResetMessage,
            emailSent,
            challengeActive: true,
            expiresInSeconds,
            resendAfterSeconds,
        });
    } catch (error) {
        console.error(
            "Password reset OTP request failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(500).json({
            message: "Unable to process the request. Please try again.",
        });
    }
});

router.post("/auth/forgot-password/resend", async (req: Request, res: Response) => {
    const email = typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (!isValidEmail(email) || email.length > 255) {
        return res.status(400).json({
            message: "Enter a valid email address.",
        });
    }

    const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const otpHash = createOtpHash(email, otp, "password-reset");
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    try {
        const shouldSendOtp = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [email]
            );
            const emailCount = await incrementRateLimit(
                client,
                "password_reset_otp_email",
                email,
                60 * 60
            );
            const ipCount = await incrementRateLimit(
                client,
                "password_reset_otp_ip",
                clientIp,
                60 * 60
            );
            if (emailCount > 4 || ipCount > 10) {
                return false;
            }

            const challengeResult = await client.query<{
                expires_at: Date;
                resend_count: number;
                last_sent_at: Date;
            }>(
                `SELECT expires_at, resend_count, last_sent_at
                 FROM password_reset_otp_challenges
                 WHERE email = $1
                 FOR UPDATE`,
                [email]
            );
            const challenge = challengeResult.rows[0];
            const userResult = await client.query<{ password_hash: string | null }>(
                `SELECT password_hash
                 FROM users
                 WHERE LOWER(email) = $1 AND email_verified = TRUE`,
                [email]
            );
            if (!canUsePasswordAuthentication(userResult.rows[0]?.password_hash)) {
                await client.query(
                    "DELETE FROM password_reset_otp_challenges WHERE email = $1",
                    [email]
                );
                return false;
            }
            if (
                !challenge
                || challenge.resend_count >= resetOtpMaxResends
                || new Date(challenge.last_sent_at).getTime()
                    > Date.now() - resetOtpResendCooldownSeconds * 1000
            ) {
                return false;
            }

            await client.query(
                `UPDATE password_reset_otp_challenges
                 SET otp_hash = $2,
                     expires_at = NOW() + INTERVAL '10 minutes',
                     attempts = 0,
                     resend_count = resend_count + 1,
                     last_sent_at = NOW()
                 WHERE email = $1`,
                [email, otpHash]
            );
            return true;
        });

        if (!shouldSendOtp) {
            return res.status(429).json({
                message: "Unable to resend the code right now. Please wait and try again.",
                emailSent: false,
            });
        }

        await sendEmail(
            email,
            "Your Job Radar password reset code",
            createPasswordResetOtpEmailHtml(otp)
        );
        return res.status(200).json({
            message: genericResetMessage,
            emailSent: true,
            expiresInSeconds: resetOtpLifetimeSeconds,
            resendAfterSeconds: resetOtpResendCooldownSeconds,
        });
    } catch (error) {
        console.error(
            "Password reset verification email resend failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(503).json({
            message: "Unable to resend the code. Please try again.",
            emailSent: false,
            resendAfterSeconds: resetOtpResendCooldownSeconds,
        });
    }
});

router.post("/auth/forgot-password/verify", async (req: Request, res: Response) => {
    const email = typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    const otp = typeof req.body?.otp === "string" ? req.body.otp : "";
    if (!isValidEmail(email) || email.length > 255 || !/^\d{6}$/.test(otp)) {
        return res.status(400).json({
            message: "Invalid or expired verification code.",
        });
    }

    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    try {
        const verification = await withTransaction(async (client) => {
            const emailCount = await incrementRateLimit(
                client,
                "password_reset_otp_verify_email",
                email,
                60 * 60
            );
            const ipCount = await incrementRateLimit(
                client,
                "password_reset_otp_verify_ip",
                clientIp,
                60 * 60
            );
            if (emailCount > 10 || ipCount > 30) {
                return { status: "invalid" as const, limited: true };
            }

            const challengeResult = await client.query<{
                user_id: number | null;
                otp_hash: string;
                expires_at: Date;
                attempts: number;
                password_hash: string | null;
            }>(
                `SELECT c.user_id, c.otp_hash, c.expires_at, c.attempts,
                        u.password_hash
                 FROM password_reset_otp_challenges c
                 LEFT JOIN users u ON u.id = c.user_id
                 WHERE c.email = $1
                 FOR UPDATE OF c`,
                [email]
            );
            const challenge = challengeResult.rows[0];
            if (
                !challenge
                || new Date(challenge.expires_at).getTime() <= Date.now()
                || challenge.attempts >= resetOtpMaxAttempts
                || !canUsePasswordAuthentication(challenge.password_hash)
            ) {
                if (
                    challenge
                    && (
                        !canUsePasswordAuthentication(challenge.password_hash)
                    )
                ) {
                    await client.query(
                        "DELETE FROM password_reset_otp_challenges WHERE email = $1",
                        [email]
                    );
                }
                if (
                    challenge
                    && new Date(challenge.expires_at).getTime() <= Date.now()
                ) {
                    await client.query(
                        "DELETE FROM password_reset_otp_challenges WHERE email = $1",
                        [email]
                    );
                }
                return { status: "invalid" as const, limited: false };
            }

            const candidateHash = Buffer.from(
                createOtpHash(email, otp, "password-reset"),
                "hex"
            );
            const storedHash = Buffer.from(challenge.otp_hash, "hex");
            const otpMatches = candidateHash.length === storedHash.length
                && timingSafeEqual(candidateHash, storedHash);
            if (!otpMatches) {
                await client.query(
                    `UPDATE password_reset_otp_challenges
                     SET attempts = attempts + 1
                     WHERE email = $1`,
                    [email]
                );
                return { status: "invalid" as const, limited: false };
            }

            await client.query(
                "DELETE FROM password_reset_otp_challenges WHERE email = $1",
                [email]
            );
            if (challenge.user_id === null) {
                return { status: "invalid" as const, limited: false };
            }

            const token = randomBytes(32).toString("hex");
            await client.query(
                "DELETE FROM password_reset_tokens WHERE user_id = $1",
                [challenge.user_id]
            );
            await client.query(
                `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
                 VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 minute'))`,
                [
                    challenge.user_id,
                    createResetTokenHash(token),
                    resetTokenLifetimeMinutes,
                ]
            );
            return { status: "verified" as const, token };
        });

        if (verification.status !== "verified") {
            return res.status(verification.limited ? 429 : 400).json({
                message: "Invalid or expired verification code.",
            });
        }

        return res.status(200).json({
            message: "Email verification successful.",
            token: verification.token,
        });
    } catch (error) {
        console.error(
            "Password reset OTP verification failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(500).json({
            message: "Unable to verify the code. Please try again.",
        });
    }
});

router.post("/auth/reset-password", async (req: Request, res: Response) => {
    try {
        const { token, password, confirmPassword } = req.body ?? {};
        if (
            typeof token !== "string"
            || !/^[a-f0-9]{64}$/i.test(token)
            || typeof password !== "string"
            || !isValidPassword(password)
            || password !== confirmPassword
        ) {
            return res.status(400).json({
                message: "Enter a valid token, a matching confirmation, and a password that meets every requirement.",
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const tokenHash = createResetTokenHash(token);
        const updated = await withTransaction(async (client) => {
            const resetResult = await client.query<{ user_id: number }>(
                `SELECT user_id
                 FROM password_reset_tokens
                 WHERE token_hash = $1 AND expires_at > NOW()
                 FOR UPDATE`,
                [tokenHash]
            );
            if (resetResult.rows.length === 0) {
                return false;
            }

            const userId = resetResult.rows[0].user_id;
            const updateResult = await client.query(
                `UPDATE users
                 SET password_hash = $2, updated_at = NOW()
                 WHERE id = $1 AND password_hash IS NOT NULL`,
                [userId, passwordHash]
            );
            if (updateResult.rowCount === 0) {
                await client.query(
                    "DELETE FROM password_reset_tokens WHERE user_id = $1",
                    [userId]
                );
                return false;
            }
            await client.query(
                "DELETE FROM password_reset_tokens WHERE user_id = $1",
                [userId]
            );
            return true;
        });

        if (!updated) {
            return res.status(400).json({
                message: "This password reset link is invalid or has expired.",
            });
        }

        return res.status(200).json({
            message: "Password reset successfully. You can now sign in.",
        });
    } catch (error) {
        console.error(
            "Password reset failed:",
            error instanceof Error ? error.message : "Unknown error"
        );
        return res.status(500).json({
            message: "Unable to reset your password. Please try again.",
        });
    }
});

router.post("/auth/google", async (req: Request, res: Response) => {
    try {
        const credential = typeof req.body?.credential === "string"
            ? req.body.credential.trim()
            : "";
        if (!credential) {
            return res.status(400).json({
                message: "Google credential is required.",
            });
        }

        const identity = await verifyGoogleIdToken(credential);

        const outcome = await withTransaction(async (client) => {
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [identity.googleSub]
            );
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [identity.email]
            );

            const subResult = await client.query<{
                id: number;
                email: string;
            }>(
                "SELECT id, email FROM users WHERE google_sub = $1",
                [identity.googleSub]
            );
            const accountStatus = resolveGoogleAccountMatch(
                subResult.rows.length > 0,
                false
            );
            if (accountStatus === "existing") {
                return {
                    status: "existing" as const,
                    user: subResult.rows[0],
                };
            }

            const emailResult = await client.query<{
                id: number;
                email: string;
            }>(
                "SELECT id, email FROM users WHERE LOWER(email) = $1",
                [identity.email]
            );
            const emailAccountStatus = resolveGoogleAccountMatch(
                false,
                emailResult.rows.length > 0
            );
            if (emailAccountStatus === "linking_required") {
                return {
                    status: "linking_required" as const,
                    user: emailResult.rows[0],
                };
            }

            const insertResult = await client.query<{
                id: number;
                email: string;
            }>(
                `INSERT INTO users (
                     email, password_hash, google_sub, email_verified
                 )
                 VALUES ($1, NULL, $2, TRUE)
                 ON CONFLICT (google_sub) DO NOTHING
                 RETURNING id, email`,
                [identity.email, identity.googleSub]
            );
            if (insertResult.rows.length === 0) {
                return {
                    status: "google_sub_conflict" as const,
                    user: null,
                };
            }
            return {
                status: "created" as const,
                user: insertResult.rows[0],
            };
        });

        if (outcome.status === "google_sub_conflict") {
            const existingResult = await pool.query<{
                id: number;
                email: string;
            }>(
                "SELECT id, email FROM users WHERE google_sub = $1",
                [identity.googleSub]
            );
            if (existingResult.rows.length === 0) {
                throw new Error("Google account conflict could not be resolved.");
            }
            const token = createJwt(existingResult.rows[0]);
            return res.status(200).json({
                message: "Google login successful",
                user: {
                    ...existingResult.rows[0],
                    name: identity.name,
                },
                token,
                isNewAccount: false,
                welcomeEmailSent: false,
            });
        }

        if (outcome.status === "linking_required") {
            return res.status(409).json({
                code: "ACCOUNT_LINKING_REQUIRED",
                message: "An account already exists for this email. Link Google Sign-In from account settings after signing in.",
            });
        }

        const token = createJwt(outcome.user);
        let welcomeEmailSent = false;
        if (shouldSendGoogleWelcomeEmail(outcome.status)) {
            try {
                await sendEmail(
                    outcome.user.email,
                    "Welcome to Job Radar!",
                    createWelcomeEmailHtml(
                        getGoogleWelcomeName(identity.name, outcome.user.email)
                    )
                );
                welcomeEmailSent = true;
            } catch (error) {
                console.error(
                    "Welcome email failed after Google account creation:",
                    error instanceof Error ? error.message : "Unknown error"
                );
            }
        }
        return res.status(200).json({
            message: outcome.status === "created"
                ? "Google account created successfully"
                : "Google login successful",
            user: {
                ...outcome.user,
                name: identity.name,
            },
            token,
            isNewAccount: outcome.status === "created",
            welcomeEmailSent,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (
            message === "GOOGLE_CLIENT_ID is not configured."
        ) {
            console.error("Google authentication configuration error:", message);
            return res.status(500).json({
                message: "Authentication configuration error",
            });
        }

        console.error(
            "Google authentication failed:",
            message || "Unknown error"
        );
        return res.status(401).json({
            message: "Google authentication failed.",
        });
    }
});

router.post("/auth/login", async (req: Request, res: Response) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required",
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        const result = await pool.query(
            `SELECT id, email, password_hash
             FROM users
             WHERE LOWER(email) = $1
               AND email_verified = TRUE`,
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }

        const user = result.rows[0];

        if (!canUsePasswordAuthentication(user.password_hash)) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }

        if (!process.env.JWT_SECRET) {
            console.error("JWT_SECRET is not configured");

            return res.status(500).json({
                message: "Authentication configuration error",
            });
        }

        const token = createJwt(user);

        return res.status(200).json({
            message: "Login successful",
            user: {
                id: user.id,
                email: user.email,
            },
            token,
        });
    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            message: "Internal server error",
        });
    }
});

router.get(
    "/auth/me",
    authenticateToken,
    async (req: AuthRequest, res: Response) => {
        try {
            const userId = req.user?.userId;

            if (!userId) {
                return res.status(401).json({
                    message: "Unauthorized",
                });
            }

            const result = await pool.query(
                `SELECT id, email, created_at
                 FROM users
                 WHERE id = $1`,
                [userId]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    message: "User not found",
                });
            }

            return res.status(200).json({
                user: result.rows[0],
            });
        } catch (error) {
            console.error("Auth me error:", error);

            return res.status(500).json({
                message: "Internal server error",
            });
        }
    }
);

export default router;