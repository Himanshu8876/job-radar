const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_INITIAL_DELAY_MS = 5_000;
const DEFAULT_MAX_DELAY_MS = 60_000;

const TRANSIENT_NETWORK_CODES = new Set([
    "ECONNRESET",
    "ECONNREFUSED",
    "ECONNABORTED",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "ENOTFOUND",
    "EHOSTUNREACH",
    "EHOSTDOWN",
    "ENETDOWN",
    "ENETUNREACH",
    "EPIPE",
    "ESOCKETTIMEDOUT",
    "CONNECT_TIMEOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_SOCKET",
    "08000",
    "08001",
    "08003",
    "08004",
    "08006",
    "57P01",
    "57P02",
    "57P03",
]);

class RetryableHttpStatusError extends Error {
    constructor(
        public readonly status: number,
        statusText: string
    ) {
        super(`HTTP ${status} ${statusText}`);
        this.name = "RetryableHttpStatusError";
    }
}

export interface HttpRetryResult<T> {
    response: Response;
    data?: T;
}

function getIntegerSetting(
    name: string,
    fallback: number,
    minimum: number
): number {
    const rawValue = process.env[name];
    if (rawValue === undefined || rawValue.trim() === "") {
        return fallback;
    }

    const value = Number(rawValue);
    if (!Number.isInteger(value) || value < minimum) {
        throw new Error(
            `${name} must be an integer greater than or equal to ${minimum}`
        );
    }

    return value;
}

const MAX_RETRIES = getIntegerSetting(
    "NETWORK_RETRY_MAX_RETRIES",
    DEFAULT_MAX_RETRIES,
    0
);
const INITIAL_DELAY_MS = getIntegerSetting(
    "NETWORK_RETRY_INITIAL_DELAY_MS",
    DEFAULT_INITIAL_DELAY_MS,
    1
);
const MAX_DELAY_MS = getIntegerSetting(
    "NETWORK_RETRY_MAX_DELAY_MS",
    DEFAULT_MAX_DELAY_MS,
    1
);

function getErrorChain(error: unknown): unknown[] {
    const chain: unknown[] = [];
    const visited = new Set<object>();
    let current = error;

    while (
        current !== null &&
        typeof current === "object" &&
        !visited.has(current)
    ) {
        chain.push(current);
        visited.add(current);
        current = "cause" in current
            ? current.cause
            : undefined;
    }

    return chain;
}

function getErrorText(error: unknown): string {
    return getErrorChain(error)
        .map((item) => {
            if (item instanceof Error) {
                return `${item.name}: ${item.message}`;
            }
            return String(item);
        })
        .join(" | ");
}

export function isTransientNetworkError(error: unknown): boolean {
    const chain = getErrorChain(error);

    for (const item of chain) {
        if (typeof item !== "object" || item === null) {
            continue;
        }

        if (
            "code" in item &&
            typeof item.code === "string" &&
            TRANSIENT_NETWORK_CODES.has(item.code)
        ) {
            return true;
        }

        if (
            "name" in item &&
            (
                item.name === "TimeoutError" ||
                item.name === "LeverRequestTimeoutError"
            )
        ) {
            return true;
        }

        if (
            item instanceof TypeError &&
            /fetch failed|failed to fetch|network error/i.test(item.message)
        ) {
            return true;
        }
    }

    return /connection terminated unexpectedly|timeout exceeded when trying to connect|connection timed out|socket hang up/i
        .test(getErrorText(error));
}

function isRetryableHttpStatus(status: number): boolean {
    return status === 408 ||
        status === 425 ||
        status === 429 ||
        (status >= 500 && status <= 599);
}

export async function retryOperation<T>(
    operation: string,
    run: () => Promise<T>,
    shouldRetry: (error: unknown) => boolean = isTransientNetworkError
): Promise<T> {
    let retryNumber = 0;

    while (true) {
        try {
            return await run();
        } catch (error) {
            if (!shouldRetry(error) || retryNumber >= MAX_RETRIES) {
                throw error;
            }

            retryNumber++;
            const delayMs = Math.min(
                INITIAL_DELAY_MS * 2 ** (retryNumber - 1),
                MAX_DELAY_MS
            );
            console.warn(
                `[RETRY] attempt=${retryNumber}/${MAX_RETRIES} ` +
                `operation="${operation}" error="${getErrorText(error)}" ` +
                `nextDelayMs=${delayMs}`
            );
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
}

export function retryHttpRequest<T>(
    operation: string,
    request: () => Promise<Response>,
    parseResponse: (response: Response) => Promise<T>
): Promise<HttpRetryResult<T>> {
    return retryOperation(
        operation,
        async () => {
            const response = await request();
            if (isRetryableHttpStatus(response.status)) {
                await response.body?.cancel();
                throw new RetryableHttpStatusError(
                    response.status,
                    response.statusText
                );
            }
            if (!response.ok) {
                return { response };
            }
            return {
                response,
                data: await parseResponse(response),
            };
        },
        (error) =>
            error instanceof RetryableHttpStatusError ||
            isTransientNetworkError(error)
    );
}

export function retryDatabaseOperation<T>(
    operation: string,
    run: () => Promise<T>
): Promise<T> {
    return retryOperation(operation, run);
}
