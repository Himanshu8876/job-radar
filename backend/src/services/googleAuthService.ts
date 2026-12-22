import { OAuth2Client, TokenPayload } from "google-auth-library";

export type VerifiedGoogleIdentity = {
    googleSub: string;
    email: string;
    name: string | null;
};

export function validateGooglePayload(
    payload: TokenPayload,
    expectedAudience?: string
): VerifiedGoogleIdentity {
    if (payload.iss !== "accounts.google.com" && payload.iss !== "https://accounts.google.com") {
        throw new Error("Invalid Google token issuer.");
    }

    const expiresAt = Number(payload.exp);
    if (!Number.isSafeInteger(expiresAt) || expiresAt * 1000 <= Date.now()) {
        throw new Error("Google token has expired.");
    }

    if (
        expectedAudience
        && (
            typeof payload.aud !== "string"
            || payload.aud !== expectedAudience
        )
    ) {
        throw new Error("Invalid Google token audience.");
    }

    if (typeof payload.sub !== "string" || payload.sub.trim() === "") {
        throw new Error("Google token subject is missing.");
    }

    if (
        typeof payload.email !== "string"
        || payload.email.trim() === ""
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())
        || payload.email.trim().length > 255
        || payload.email_verified !== true
    ) {
        if (typeof payload.email === "string" && payload.email.trim().length > 255) {
            throw new Error("Google email exceeds 255 characters.");
        }
        throw new Error("Google email is missing or not verified.");
    }

    return {
        googleSub: payload.sub,
        email: payload.email.trim().toLowerCase(),
        name: typeof payload.name === "string" && payload.name.trim().length > 0
            ? payload.name.trim().slice(0, 100)
            : null,
    };
}

export async function verifyGoogleIdToken(
    credential: string
): Promise<VerifiedGoogleIdentity> {
    if (typeof credential !== "string" || credential.trim() === "") {
        throw new Error("Google credential is invalid.");
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
        throw new Error("GOOGLE_CLIENT_ID is not configured.");
    }

    const client = new OAuth2Client(clientId);
    const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: clientId,
    });

    const payload = ticket.getPayload();
    if (!payload) {
        throw new Error("Google token payload is missing.");
    }

    return validateGooglePayload(payload, clientId);
}

export function canUsePasswordAuthentication(
    passwordHash: string | null | undefined
): passwordHash is string {
    return typeof passwordHash === "string" && passwordHash.length > 0;
}

export function isGoogleSubUniqueViolation(error: unknown): boolean {
    if (typeof error !== "object" || error === null) {
        return false;
    }
    const databaseError = error as {
        code?: unknown;
        constraint?: unknown;
    };
    return databaseError.code === "23505"
        && databaseError.constraint === "users_google_sub_key";
}

export function resolveGoogleAccountMatch(
    hasGoogleSubMatch: boolean,
    hasEmailMatch: boolean
): "existing" | "linking_required" | "new" {
    if (hasGoogleSubMatch) {
        return "existing";
    }
    if (hasEmailMatch) {
        return "linking_required";
    }
    return "new";
}

export function shouldSendGoogleWelcomeEmail(
    status: "created" | "existing" | "linking_required" | "google_sub_conflict"
): boolean {
    return status === "created";
}

export function getGoogleWelcomeName(
    verifiedName: string | null,
    email: string
): string {
    const name = verifiedName?.trim();
    if (name) {
        return name.slice(0, 100);
    }
    const emailName = email.split("@")[0]?.replace(/[._-]+/g, " ").trim();
    return emailName ? emailName.slice(0, 100) : "there";
}
