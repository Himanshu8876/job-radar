import { createServer, Server } from "http";
import { spawn } from "child_process";
import { randomBytes } from "crypto";
import dotenv = require("dotenv");
import { google } from "googleapis";

dotenv.config();

const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

type OAuthTokenExchangeError = {
    response?: {
        status?: unknown;
        data?: {
            error?: unknown;
            error_description?: unknown;
        };
    };
};

function safeErrorDescription(
    description: unknown,
    authorizationCode: string
): string {
    if (typeof description !== "string") {
        return "No safe error description provided.";
    }

    let safeDescription = description;
    const sensitiveValues = [
        authorizationCode,
        process.env.GMAIL_CLIENT_ID,
        process.env.GMAIL_CLIENT_SECRET,
        process.env.GMAIL_REFRESH_TOKEN,
        process.env.GMAIL_ACCESS_TOKEN,
    ].filter((value): value is string => Boolean(value));

    for (const value of sensitiveValues) {
        safeDescription = safeDescription.split(value).join("[REDACTED]");
    }

    return safeDescription
        .replace(
            /(client[_\s-]?secret|authorization[_\s-]?code|access[_\s-]?token|refresh[_\s-]?token)\s*[:=]\s*["']?[^"'\s,;&]+/gi,
            "$1=[REDACTED]"
        )
        .slice(0, 200);
}

function requiredEnvironmentValue(name: string): string {
    const value = process.env[name];
    if (!value) {
        throw new Error(
            `Set ${name} in your local environment before running this script.`
        );
    }
    return value;
}

function getLocalRedirectAddress(redirectUri: string) {
    const uri = new URL(redirectUri);
    const hostname = uri.hostname.replace(/^\[|\]$/g, "");

    if (
        uri.protocol !== "http:"
        || !["localhost", "127.0.0.1", "::1"].includes(hostname)
        || uri.username
        || uri.password
        || uri.search
        || uri.hash
    ) {
        throw new Error(
            "GMAIL_REDIRECT_URI must be a registered local HTTP redirect URI."
        );
    }

    return {
        hostname: hostname === "localhost" ? "127.0.0.1" : hostname,
        port: Number(uri.port || 80),
        pathname: uri.pathname,
    };
}

function openAuthorizationUrl(url: string): Promise<void> {
    const command = process.platform === "win32"
        ? "rundll32.exe"
        : process.platform === "darwin"
            ? "open"
            : "xdg-open";
    const args = process.platform === "win32"
        ? ["url.dll,FileProtocolHandler", url]
        : [url];
    return new Promise((resolve, reject) => {
        const browser = spawn(command, args, {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
        });

        browser.once("error", () => {
            reject(new Error("Could not open the Google authorization page."));
        });
        browser.once("spawn", () => {
            browser.unref();
            resolve();
        });
    });
}

async function listen(server: Server, hostname: string, port: number) {
    await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        server.once("error", onError);
        server.listen(port, hostname, () => {
            server.removeListener("error", onError);
            resolve();
        });
    });
}

function waitForAuthorizationCode(
    server: Server,
    redirectUri: string,
    state: string
): Promise<string> {
    return new Promise((resolve, reject) => {
        const callback = new URL(redirectUri);
        const timeout = setTimeout(() => {
            reject(new Error("Timed out waiting for Google authorization."));
        }, 5 * 60 * 1000);

        server.on("request", (request, response) => {
            let requestUrl: URL;
            try {
                requestUrl = new URL(request.url ?? "/", redirectUri);
            } catch {
                response.writeHead(400);
                response.end("Invalid authorization callback.");
                return;
            }
            if (
                request.method !== "GET"
                || requestUrl.pathname !== callback.pathname
            ) {
                response.writeHead(404);
                response.end("Not found");
                return;
            }

            if (requestUrl.searchParams.get("state") !== state) {
                response.writeHead(400);
                response.end("Authorization state did not match.");
                return;
            }

            const authorizationError = requestUrl.searchParams.get("error");
            if (authorizationError) {
                response.writeHead(400);
                response.end("Google authorization was not completed.");
                clearTimeout(timeout);
                reject(new Error("Google authorization was not completed."));
                return;
            }

            const code = requestUrl.searchParams.get("code");
            if (!code) {
                response.writeHead(400);
                response.end("Authorization code was missing.");
                clearTimeout(timeout);
                reject(new Error("Google authorization code was missing."));
                return;
            }

            response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
            response.end("Authorization complete. Return to the terminal.");
            clearTimeout(timeout);
            resolve(code);
        });
    });
}

async function main(): Promise<void> {
    const clientId = requiredEnvironmentValue("GMAIL_CLIENT_ID");
    const clientSecret = requiredEnvironmentValue("GMAIL_CLIENT_SECRET");
    const redirectUri = requiredEnvironmentValue("GMAIL_REDIRECT_URI");
    const redirectAddress = getLocalRedirectAddress(redirectUri);
    const auth = new google.auth.OAuth2(
        clientId,
        clientSecret,
        redirectUri
    );
    const state = randomBytes(32).toString("hex");
    const authorizationUrl = auth.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: [GMAIL_SEND_SCOPE],
        state,
    });
    const server = createServer();

    await listen(server, redirectAddress.hostname, redirectAddress.port);
    try {
        const codePromise = waitForAuthorizationCode(
            server,
            redirectUri,
            state
        );
        console.log("Opening Google authorization in your browser...");
        await openAuthorizationUrl(authorizationUrl);
        const code = await codePromise;
        const { tokens } = await auth.getToken(code).catch((error: unknown) => {
            const details = error as OAuthTokenExchangeError;
            const googleErrorCode = typeof details?.response?.data?.error === "string"
                ? details.response.data.error
                : "unknown";
            const httpStatus = typeof details?.response?.status === "number"
                ? details.response.status
                : "unknown";
            const description = safeErrorDescription(
                details?.response?.data?.error_description,
                code
            );

            console.error("Google authorization code exchange failed:", {
                code: googleErrorCode,
                status: httpStatus,
                description,
            });
            throw new Error("Google authorization code exchange failed.");
        });
        if (!tokens.refresh_token) {
            throw new Error(
                "Google did not return a refresh token. Revoke prior consent and try again."
            );
        }

        console.log("\nGmail refresh token (store it in your secret manager):");
        console.log(tokens.refresh_token);
    } finally {
        server.close();
    }
}

main().catch((error: unknown) => {
    const message = error instanceof Error
        ? error.message
        : "Gmail OAuth setup failed.";
    console.error(`Gmail OAuth setup failed: ${message}`);
    process.exitCode = 1;
});
