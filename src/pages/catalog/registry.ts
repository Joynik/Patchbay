import { isRecord } from "@/lib/utils";

import type { Connection, Server } from "../../app/api";
import { validServerName } from "../library/server-validation";
import { type InstallOption, installOptions } from "./install-options";

export type Source = "official" | "github";
export type Draft = Omit<Server, "id" | "enabled" | "agents">;
type Release = Parameters<typeof installOptions>[0] & {
    name: string;
    title?: string;
    description?: string;
    status?: string;
    repository?: { url?: string };
    _meta?: Metadata;
};
type Metadata = {
    "io.modelcontextprotocol.registry/official"?: { status?: string };
    "io.modelcontextprotocol.registry/publisher-provided"?: {
        github?: { stargazer_count?: number };
    };
};
export type Entry = {
    name: string;
    title: string;
    description: string;
    repository?: string;
    stars?: number;
    source: Source;
    options: InstallOption[];
};

export const CATALOG_LIMIT = 10;

const endpoints = {
    official: "https://registry.modelcontextprotocol.io/v0.1/servers",
    github: "https://api.mcp.github.com/2025-09-15/v0/servers",
};

function httpsUrl(value: string | undefined) {
    try {
        const url = new URL(value ?? "");
        return url.protocol === "https:" && !url.username && !url.password ? url : undefined;
    } catch {
        return undefined;
    }
}

function githubRepository(value: string | undefined) {
    const url = httpsUrl(value);
    if (url?.origin === "https://github.com") {
        const match = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/?$/);
        if (match) {
            return `https://github.com/${match[1]}/${match[2].replace(/\.git$/, "")}`;
        }
    }
    return undefined;
}

export function draftFor(
    entry: Entry,
    connection: Connection = { type: "stdio", command: "", args: [] },
): Draft {
    const suffix = entry.name.split("/").at(-1) ?? entry.name;
    const name = suffix.replace(/[^a-z0-9_-]+/gi, "-");
    return {
        key: validServerName(name) ? name : "",
        name: entry.title === entry.name ? name : entry.title,
        connection,
    };
}

function isRelease(value: unknown): value is Release {
    return (
        isRecord(value) &&
        typeof value.name === "string" &&
        (value.title === undefined || typeof value.title === "string") &&
        (value.description === undefined || typeof value.description === "string") &&
        [value.packages, value.remotes].every(
            (items) =>
                items === undefined ||
                items === null ||
                (Array.isArray(items) && items.every(isRecord)),
        )
    );
}

export async function registryPage(
    source: Source,
    query: string,
    cursor: string,
    signal: AbortSignal,
    page?: number,
) {
    const url = new URL(endpoints[source]);
    url.searchParams.set("limit", String(page !== undefined || cursor ? 100 : CATALOG_LIMIT));
    if (source === "github" && page !== undefined) {
        url.searchParams.set("per_page", "100");
        url.searchParams.set("page", String(page));
    }
    if (source === "official") {
        url.searchParams.set("version", "latest");
        if (query) {
            url.searchParams.set("search", query);
        }
    }
    if (cursor) {
        url.searchParams.set("cursor", cursor);
    }
    const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) {
        throw new Error(String(response.status));
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.servers)) {
        throw new Error("Invalid catalog response");
    }
    const servers: unknown[] = payload.servers;
    const metadata = isRecord(payload.metadata) ? payload.metadata : {};
    const next = metadata.nextCursor ?? metadata.next_cursor;
    const pages = metadata.totalPages ?? metadata.total_pages;
    const entries = servers.flatMap((result): Entry[] => {
        if (!isRecord(result)) {
            return [];
        }
        const record = "server" in result ? result.server : result;
        if (!isRelease(record)) {
            return [];
        }
        const meta = isRecord(result["_meta"]) ? result["_meta"] : {};
        const official = meta["io.modelcontextprotocol.registry/official"];
        const publisher = meta["io.modelcontextprotocol.registry/publisher-provided"];
        const github = isRecord(publisher) ? publisher.github : null;
        const status = (isRecord(official) ? official.status : undefined) ?? record.status;
        if (!record.name || (status && status !== "active")) {
            return [];
        }
        return [
            {
                source,
                name: record.name,
                title: record.title || record.name,
                description: record.description ?? "",
                repository: githubRepository(record.repository?.url),
                stars:
                    isRecord(github) && typeof github.stargazer_count === "number"
                        ? github.stargazer_count
                        : undefined,
                options: installOptions(record),
            },
        ];
    });
    return {
        entries,
        cursor: typeof next === "string" ? next : "",
        totalPages: typeof pages === "number" ? pages : undefined,
    };
}

const githubCache = { entries: [] as Entry[], expires: 0 };

export function invalidateGithubCache() {
    githubCache.expires = 0;
}

export async function githubEntries(signal: AbortSignal) {
    if (githubCache.expires > Date.now()) {
        return githubCache.entries;
    }
    const first = await registryPage("github", "", "", signal, 1);
    const entries = [...first.entries];
    if (first.totalPages && Number.isSafeInteger(first.totalPages)) {
        const last = Math.min(first.totalPages, 100);
        for (let page = 2; page <= last; page += 4) {
            const requests = Array.from({ length: Math.min(4, last - page + 1) }, (_, index) =>
                registryPage("github", "", "", signal, page + index),
            );
            // eslint-disable-next-line no-await-in-loop -- limit concurrent requests to four pages.
            const batch = await Promise.all(requests);
            entries.push(...batch.flatMap((result) => result.entries));
        }
    } else {
        const visited = new Set<string>();
        let cursor = first.cursor;
        while (cursor && !visited.has(cursor) && visited.size < 99) {
            visited.add(cursor);
            // eslint-disable-next-line no-await-in-loop -- the next request requires this page's cursor.
            const page = await registryPage("github", "", cursor, signal);
            entries.push(...page.entries);
            cursor = page.cursor;
        }
    }
    githubCache.entries = entries;
    githubCache.expires = Date.now() + 15 * 60_000;
    return entries;
}

export async function fetchStars(repository: string, signal: AbortSignal) {
    const response = await fetch(
        `https://api.github.com/repos/${new URL(repository).pathname.slice(1)}`,
        { signal },
    );
    if (!response.ok) {
        return undefined;
    }
    const metadata: unknown = await response.json();
    return isRecord(metadata) && typeof metadata.stargazers_count === "number"
        ? metadata.stargazers_count
        : undefined;
}
