import { strict as assert } from "node:assert";
import { test } from "node:test";
import { TokenPayload } from "google-auth-library";
import {
    canUsePasswordAuthentication,
    getGoogleWelcomeName,
    isGoogleSubUniqueViolation,
    resolveGoogleAccountMatch,
    shouldSendGoogleWelcomeEmail,
    validateGooglePayload,
    verifyGoogleIdToken,
} from "./googleAuthService";

function payload(overrides: Partial<TokenPayload> = {}): TokenPayload {
    return {
        iss: "https://accounts.google.com",
        aud: "test-client",
        sub: "google-subject-123",
        email: "User@Example.com",
        email_verified: true,
        iat: Math.floor(Date.now() / 1000) - 60,
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...overrides,
    };
}

test("accepts a valid verified Google identity", () => {
    assert.deepEqual(validateGooglePayload(payload()), {
        googleSub: "google-subject-123",
        email: "user@example.com",
        name: null,
    });
});

test("rejects an invalid issuer", () => {
    assert.throws(
        () => validateGooglePayload(payload({ iss: "https://evil.example" })),
        /Invalid Google token issuer/
    );
});

test("rejects an expired token", () => {
    assert.throws(
        () => validateGooglePayload(payload({
            exp: Math.floor(Date.now() / 1000) - 1,
        })),
        /expired/
    );
});

test("rejects a mismatched audience", () => {
    assert.throws(
        () => validateGooglePayload(
            payload({ aud: "wrong-client" }),
            "test-client"
        ),
        /audience/
    );
});

test("rejects an email longer than 255 characters", () => {
    assert.throws(
        () => validateGooglePayload(payload({
            email: `${"a".repeat(250)}@x.com`,
        })),
        /255/
    );
});

test("rejects an empty subject", () => {
    assert.throws(
        () => validateGooglePayload(payload({ sub: " " })),
        /subject/
    );
});

test("rejects an unverified or invalid email", () => {
    assert.throws(
        () => validateGooglePayload(payload({ email_verified: false })),
        /not verified/
    );
    assert.throws(
        () => validateGooglePayload(payload({ email: "not-an-email" })),
        /not verified/
    );
});

test("rejects a malformed Google credential before verification", async () => {
    const previousClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = "test-client";
    try {
        await assert.rejects(
            async () => {
                await verifyGoogleIdToken("");
            },
            /invalid|signature|jwt|token/i
        );
    } finally {
        if (previousClientId === undefined) {
            delete process.env.GOOGLE_CLIENT_ID;
        } else {
            process.env.GOOGLE_CLIENT_ID = previousClientId;
        }
    }
});

test("does not classify an existing email as a new account", () => {
    assert.equal(resolveGoogleAccountMatch(false, true), "linking_required");
    assert.equal(resolveGoogleAccountMatch(false, false), "new");
});

test("Google-only accounts cannot use password authentication or reset", () => {
    assert.equal(canUsePasswordAuthentication(null), false);
    assert.equal(canUsePasswordAuthentication(undefined), false);
    assert.equal(canUsePasswordAuthentication(""), false);
    assert.equal(canUsePasswordAuthentication("$2b$hash"), true);
    assert.equal(isGoogleSubUniqueViolation({
        code: "23505",
        constraint: "users_google_sub_key",
    }), true);
    assert.equal(isGoogleSubUniqueViolation({
        code: "23505",
        constraint: "users_email_key",
    }), false);
});

test("Google welcome email is sent only for a newly inserted account", () => {
    assert.equal(shouldSendGoogleWelcomeEmail("created"), true);
    assert.equal(shouldSendGoogleWelcomeEmail("existing"), false);
    assert.equal(shouldSendGoogleWelcomeEmail("linking_required"), false);
    assert.equal(shouldSendGoogleWelcomeEmail("google_sub_conflict"), false);
});

test("Google welcome email uses verified name or an email-based fallback", () => {
    assert.equal(
        getGoogleWelcomeName("  Verified Google Name  ", "user@example.com"),
        "Verified Google Name"
    );
    assert.equal(
        getGoogleWelcomeName(null, "alex.jordan@example.com"),
        "alex jordan"
    );
});
