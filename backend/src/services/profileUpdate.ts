export function hasOwnField(
    body: Record<string, unknown>,
    field: string
): boolean {
    return Object.prototype.hasOwnProperty.call(body, field);
}

export function normalizeNullableText(
    value: unknown
): string | null {
    return typeof value === "string" && value.trim().length > 0
        ? value.trim()
        : null;
}

export function normalizeNullableNumber(
    value: unknown
): number | null {
    if (value === null || value === "" || value === undefined) {
        return null;
    }

    const normalized = Number(value);
    return Number.isFinite(normalized) ? normalized : null;
}
