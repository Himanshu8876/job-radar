import { Router, Request, Response } from "express";
import bcrypt = require("bcrypt");
import pool from "../config/db";
import jwt = require("jsonwebtoken");
import { authenticateToken, AuthRequest } from "../middleware/authMiddleware";
import { sendEmail } from "../services/emailService";

const router = Router();
const frontendUrl = (
    process.env.FRONTEND_URL || "https://jobraadar.netlify.app"
).replace(/\/+$/, "");

function escapeHtml(value: string): string {
    const replacements: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
    };

    return value.replace(/[&<>"']/g, (character) => replacements[character]);
}

function createWelcomeEmailHtml(name: string): string {
    const safeName = escapeHtml(name || "there");
    const exploreJobsUrl = escapeHtml(`${frontendUrl}/jobs`);

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Welcome to Job Radar!</title>
    <style type="text/css">
        @media only screen and (max-width: 620px) {
            .email-container { width: 100% !important; }
            .email-content { padding: 30px 22px !important; }
            .email-footer { padding: 18px 22px !important; }
            .email-heading { font-size: 26px !important; }
        }
    </style>
</head>
<body style="margin:0;padding:0;background:#ffffff;color:#000000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#ffffff;">
        <tr>
            <td align="center" style="padding:32px 12px;">
                <table role="presentation" class="email-container" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e5e5;border-radius:8px;">
                    <tr>
                        <td class="email-content" style="padding:42px 44px 38px;">
                            <p style="margin:0 0 22px;color:#000000;font-size:12px;font-weight:700;letter-spacing:1.8px;line-height:1.4;">JOB RADAR</p>
                            <h1 class="email-heading" style="margin:0 0 24px;color:#000000;font-size:30px;font-weight:700;line-height:1.2;">Welcome to Job Radar!</h1>
                            <p style="margin:0 0 12px;color:#000000;font-size:16px;font-weight:600;line-height:1.6;">Hi ${safeName},</p>
                            <p style="margin:0;color:#000000;font-size:16px;line-height:1.7;">Thanks for joining Job Radar! We're excited to help you find opportunities that fit your goals.</p>
                            <h2 style="margin:30px 0 14px;color:#000000;font-size:17px;font-weight:700;line-height:1.4;">Get started in three steps</h2>
                            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                                <tr>
                                    <td width="42" valign="top" style="width:42px;padding:13px 0;border-top:1px solid #e5e5e5;color:#000000;font-size:13px;font-weight:700;line-height:1.6;">01</td>
                                    <td valign="top" style="padding:13px 0;border-top:1px solid #e5e5e5;color:#000000;font-size:15px;line-height:1.6;">Complete your profile and job preferences.</td>
                                </tr>
                                <tr>
                                    <td width="42" valign="top" style="width:42px;padding:13px 0;border-top:1px solid #e5e5e5;color:#000000;font-size:13px;font-weight:700;line-height:1.6;">02</td>
                                    <td valign="top" style="padding:13px 0;border-top:1px solid #e5e5e5;color:#000000;font-size:15px;line-height:1.6;">Explore roles that match your goals.</td>
                                </tr>
                                <tr>
                                    <td width="42" valign="top" style="width:42px;padding:13px 0;border-top:1px solid #e5e5e5;color:#000000;font-size:13px;font-weight:700;line-height:1.6;">03</td>
                                    <td valign="top" style="padding:13px 0;border-top:1px solid #e5e5e5;border-bottom:1px solid #e5e5e5;color:#000000;font-size:15px;line-height:1.6;">Save jobs and keep track of your applications.</td>
                                </tr>
                            </table>
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:30px 0 0;">
                                <tr>
                                    <td align="center" bgcolor="#000000" style="background:#000000;border-radius:6px;">
                                        <a href="${exploreJobsUrl}" style="display:inline-block;padding:14px 24px;border:1px solid #000000;border-radius:6px;background:#000000;color:#ffffff;font-size:15px;font-weight:700;line-height:1.2;text-decoration:none;">Explore Jobs</a>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    <tr>
                        <td class="email-footer" style="padding:18px 44px;border-top:1px solid #e5e5e5;color:#000000;font-size:13px;line-height:1.5;">
                            Team Job Radar
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
}

router.post("/auth/signup", async (req: Request, res: Response) => {
    try {
        const { email, password, name } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required",
            });
        }

        if (password.length < 6) {
            return res.status(400).json({
                message: "Password must be at least 6 characters",
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        const existingUser = await pool.query(
            "SELECT id FROM users WHERE email = $1",
            [normalizedEmail]
        );

        if (existingUser.rows.length > 0) {
            return res.status(409).json({
                message: "Email already registered",
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        const result = await pool.query(
            `INSERT INTO users (email, password_hash)
             VALUES ($1, $2)
             RETURNING id, email, created_at`,
            [normalizedEmail, passwordHash]
        );

        const welcomeName = typeof name === "string"
            ? name.trim().slice(0, 100)
            : "";
        try {
            await sendEmail(
                normalizedEmail,
                "Welcome to Job Radar!",
                createWelcomeEmailHtml(welcomeName)
            );
        } catch {
            console.error("Welcome email failed after account creation.");
        }

        return res.status(201).json({
            message: "User registered successfully",
            user: result.rows[0],
        });
    } catch (error) {
        console.error("Signup error:", error);

        return res.status(500).json({
            message: "Internal server error",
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
             WHERE email = $1`,
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }

        const user = result.rows[0];

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }

        const jwtSecret = process.env.JWT_SECRET;

        if (!jwtSecret) {
            console.error("JWT_SECRET is not configured");

            return res.status(500).json({
                message: "Authentication configuration error",
            });
        }

        const token = jwt.sign(
            {
                userId: user.id,
                email: user.email,
            },
            jwtSecret,
            {
                expiresIn: "7d",
            }
        );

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