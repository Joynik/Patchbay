import templates from "../../../src-tauri/resources/mcp-templates.json" with { type: "json" };
import type { Connection, EnvHeaders } from "../../app/api";
import { validArgument, validCommand, validServerName } from "./server-validation";

type Fields = {
    key?: string;
    name?: string;
    description?: string;
    transport: Connection["type"];
    command?: string;
    args?: string;
    url?: string;
    headers?: EnvHeaders;
};

function object(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error();
    }
    return value as Record<string, unknown>;
}

type Format = {
    transport: Connection["type"];
    fields: string[];
};

const jsonTemplates = templates.json;
const formats = new Map<string, Format>(
    Object.entries(jsonTemplates.formats) as [string, Format][],
);
const headerSyntaxes = new Map(Object.entries(templates.agents));
const nativeHeaderFields = new Map(
    jsonTemplates.nativeHeaderSources.map((agent) => {
        const template = headerSyntaxes.get(agent);
        if (!template) {
            throw new Error(`Unknown MCP template: ${agent}`);
        }
        return [template.headerField, template] as const;
    }),
);

export function parseServerJson(source: string): Fields {
    const text = source.trim();
    const root = object(JSON.parse(text.startsWith('"') ? `{${text}}` : text));
    const direct = typeof root.command === "string" || typeof root.url === "string";
    const container = jsonTemplates.container;
    const entries = Object.entries(container in root ? object(root[container]) : root);
    if (!direct && entries.length !== 1) {
        throw new Error();
    }

    const [key, input] = direct ? [undefined, root] : entries[0];
    const config = object(input);
    const { name, description, type, command, args, url, headers } = config;
    const defaultType =
        typeof url === "string"
            ? jsonTemplates.defaultTypes.remote
            : jsonTemplates.defaultTypes.local;
    const format = formats.get(
        type === undefined ? defaultType : typeof type === "string" ? type : "",
    );
    const sources = Object.keys(config).filter((field) => nativeHeaderFields.has(field));
    if (
        !format ||
        Object.keys(config).some(
            (field) =>
                field !== "type" &&
                !jsonTemplates.metadata.includes(field) &&
                !format.fields.includes(field) &&
                !(format.transport === "http" && nativeHeaderFields.has(field)),
        ) ||
        (sources.length > 0 && (sources.length > 1 || headers !== undefined)) ||
        jsonTemplates.falseFlags.some((field) => field in config && config[field] !== false) ||
        (key !== undefined && !validServerName(key)) ||
        (name !== undefined && typeof name !== "string") ||
        (description !== undefined && typeof description !== "string")
    ) {
        throw new Error();
    }

    const { transport } = format;
    if (transport !== "stdio" && typeof url === "string") {
        const endpoint = new URL(url);
        const field = sources[0];
        const references = field
            ? parseEnvHeaders(config[field], nativeHeaderFields.get(field))
            : headers === undefined
              ? undefined
              : parseEnvHeaders(headers);
        if (
            (endpoint.protocol === "https:" || endpoint.protocol === "http:") &&
            !endpoint.username &&
            !endpoint.password &&
            (!(jsonTemplates.headerFlag in config) || references)
        ) {
            return { key, name, description, transport, url, headers: references };
        }
    }
    if (
        transport === "stdio" &&
        typeof command === "string" &&
        validCommand(command) &&
        (args === undefined ||
            (Array.isArray(args) &&
                args.every((arg) => typeof arg === "string" && validArgument(arg))))
    ) {
        return { key, name, description, transport, command, args: args?.join("\n") };
    }
    throw new Error();
}

function unwrapReference(reference: string, template: { prefix: string; suffix: string }) {
    if (reference.startsWith(template.prefix) && reference.endsWith(template.suffix)) {
        return reference.slice(template.prefix.length, reference.length - template.suffix.length);
    }
    return undefined;
}

function readHeaderReference(reference: string) {
    for (const name of jsonTemplates.headerSyntaxes) {
        const template = headerSyntaxes.get(name);
        const env = template && unwrapReference(reference, template);
        if (env !== undefined) {
            return env;
        }
    }
    return undefined;
}

function parseEnvHeaders(
    value: unknown,
    template?: { prefix: string; suffix: string },
): EnvHeaders | undefined {
    const headers = parseHeaderEntries(Object.entries(object(value)), template);
    return Object.keys(headers).length ? headers : undefined;
}

export function parseHeaderEntries(
    input: [string, unknown][],
    template?: { prefix: string; suffix: string },
): EnvHeaders {
    const names = new Set<string>();
    const entries = input.map(([name, reference]) => {
        const field = jsonTemplates.headerReferenceField;
        const record =
            typeof reference === "string"
                ? {
                      [field]: template
                          ? unwrapReference(reference, template)
                          : readHeaderReference(reference),
                  }
                : object(reference);
        const { [field]: env, ...extra } = record;
        const lower = name.toLowerCase();
        if (
            !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
            names.has(lower) ||
            typeof env !== "string" ||
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(env) ||
            Object.keys(extra).length > 0
        ) {
            throw new Error();
        }
        names.add(lower);
        return [name, { env }] as const;
    });
    return Object.fromEntries(entries);
}

export function formatServerJson(key: string, connection: Connection) {
    const config = key ? { [jsonTemplates.container]: { [key]: connection } } : connection;
    return JSON.stringify(config, null, 2);
}
