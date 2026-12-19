import { JobCollectionResult, JobCollector } from "../jobCollector";
import { NormalizedJob } from "../types";
import { extractExperience } from "../experienceUtils";
import { retryHttpRequest } from "../../utils/retry";

interface GreenhouseJob {
    id: number;
    title: string;
    updated_at: string;

    location?: {
        name?: string;
    };

    absolute_url: string;
    content?: string;

    departments?: {
        id: number;
        name: string;
    }[];

    offices?: {
        id: number;
        name: string;
        location?: string;
    }[];
}

interface GreenhouseResponse {
    jobs: GreenhouseJob[];
    meta: {
        total: number;
    };
}

export class GreenhouseApiError extends Error {
    constructor(
        public readonly status: number,
        statusText: string
    ) {
        super(`Greenhouse API failed: ${status} ${statusText}`);
        this.name = "GreenhouseApiError";
    }
}

function extractCountry(location?: string): string | undefined {
    if (!location) {
        return undefined;
    }

    const parts = location
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);

    if (parts.length === 0) {
        return undefined;
    }

    let country = parts[parts.length - 1];

    if (country.toLowerCase() === "remote") {
        country =
            parts.length > 1
                ? parts[parts.length - 2]
                : "";
    }

    const normalizedCountry =
        country.toLowerCase().trim();

    if (normalizedCountry === "india") {
        return "IN";
    }

    if (
        normalizedCountry === "united states" ||
        normalizedCountry === "usa" ||
        normalizedCountry === "us"
    ) {
        return "US";
    }

    if (normalizedCountry === "canada") {
        return "CA";
    }

    if (
        normalizedCountry === "united kingdom" ||
        normalizedCountry === "uk"
    ) {
        return "GB";
    }

    return country;
}

function normalizeEmploymentType(
    title?: string,
    description?: string
): string | undefined {
    const normalizedTitle =
        (title || "").toLowerCase();

    // Title is the strongest signal
    if (
        normalizedTitle.includes("intern") ||
        normalizedTitle.includes("internship")
    ) {
        return "Internship";
    }

    if (
        normalizedTitle.includes("part-time") ||
        normalizedTitle.includes("part time")
    ) {
        return "Part-time";
    }

    if (
        normalizedTitle.includes("full-time") ||
        normalizedTitle.includes("full time")
    ) {
        return "Full-time";
    }

    // Use description only when title does not specify it
    const normalizedDescription =
        (description || "").toLowerCase();

    if (
        normalizedDescription.includes("part-time") ||
        normalizedDescription.includes("part time")
    ) {
        return "Part-time";
    }

    if (
        normalizedDescription.includes("full-time") ||
        normalizedDescription.includes("full time")
    ) {
        return "Full-time";
    }

    return undefined;
}

function normalizeWorkplaceType(
    location?: string,
    description?: string
): string | undefined {
    const text =
        `${location || ""} ${description || ""}`.toLowerCase();

    if (text.includes("hybrid")) {
        return "Hybrid";
    }

    if (text.includes("remote")) {
        return "Remote";
    }

    if (
        text.includes("on-site") ||
        text.includes("onsite") ||
        text.includes("on site")
    ) {
        return "On-site";
    }

    return undefined;
}


class GreenhouseCollector implements JobCollector {
    private boardToken: string;

    constructor(boardToken: string) {
        this.boardToken = boardToken;
    }

    async collectJobs(): Promise<JobCollectionResult> {
        const url =
            `https://boards-api.greenhouse.io/v1/boards/` +
            `${this.boardToken}/jobs?content=true`;

        console.log(`Fetching jobs from: ${url}`);

        const { response, data } = await retryHttpRequest<GreenhouseResponse>(
            "Greenhouse jobs request",
            () => fetch(url),
            async (response) =>
                await response.json() as GreenhouseResponse
        );

        if (!response.ok) {
            throw new GreenhouseApiError(
                response.status,
                response.statusText
            );
        }

        if (!data || !Array.isArray(data.jobs)) {
            throw new Error(
                "Greenhouse API returned an invalid jobs list"
            );
        }

        const isComplete =
            Number.isInteger(data.meta?.total) &&
            data.meta.total >= 0 &&
            data.jobs.length === data.meta.total;

        if (!isComplete) {
            console.error(
                "Greenhouse snapshot is incomplete:",
                `received ${data.jobs.length} jobs, expected ${data.meta?.total}`
            );
        }

        const normalizedJobs: NormalizedJob[] =
            data.jobs.map((job) => {
                const experience =
                    extractExperience(
                        `${job.title}\n${job.content || ""}`
                    );

                return {
                    source: "greenhouse",

                    sourceJobId: String(job.id),

                    title: job.title,

                    description: job.content || "",

                    location: job.location?.name,

                    country:
                        extractCountry(
                            job.location?.name
                        ),

                    employmentType:
                        normalizeEmploymentType(
                            job.title,
                            job.content
                        ),

                    workplaceType:
                        normalizeWorkplaceType(
                            job.location?.name,
                            job.content
                        ),

                    experienceMin:
                        experience.min,

                    experienceMax:
                        experience.max,

                    postedAt: undefined,

                    updatedAt:
                        job.updated_at
                            ? new Date(job.updated_at)
                            : undefined,

                    applicationUrl:
                        job.absolute_url,
                };
            });

        return {
            jobs: normalizedJobs,
            isComplete,
        };
    }
}

export default GreenhouseCollector;