import { isRecord } from "@/lib/utils";

import templates from "../../../src-tauri/resources/mcp-templates.json" with { type: "json" };
import type { Connection, EnvHeaders } from "../../app/api";
import { validArgument, validCommand, validServerName } from "./server-validation";

type Fields = {
    key?: string;
    name?: string;
    transport: Connection["type"];
    command?: string;
    args?: string;
    url?: string;
    headers?: EnvHeaders;
};

function object(value: unknown): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new Error();
    }
    return value;
}

type Format = {
    transport: Connection["type"];
    fields: string[];
};

const jsonTemplates = templates.json;
const formats = new Map<string, Format>(
    Object.entries(jsonTemplates.formats).map(([name, { transport, fields }]): [string, Format] => {
        if (transport !== "http" && transport !== "stdio" && transport !== "sse") {
            throw new Error("Unknown transport");
        }
        return [name, { transport, fields }];
    }),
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

// JSON.parse validates syntax but discards all except the last value for a repeated key.
// Scan validated tokens so braces inside strings and escaped key spellings stay unambiguous.
function parseUniqueObject(text: string) {
    const root = object(JSON.parse(text));
    const scopes: Set<string>[] = [];
    for (const [token, colon] of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/gu)) {
        if (token === "{") {
            scopes.push(new Set());
        } else if (token === "}") {
            scopes.pop();
        } else if (colon) {
            const key: unknown = JSON.parse(token.slice(0, -colon.length));
            if (typeof key !== "string") {
                throw new Error("Invalid property name");
            }
            const keys = scopes[scopes.length - 1];
            if (keys.has(key)) {
                throw new Error("Duplicate JSON key");
            }
            keys.add(key);
        }
    }
    return root;
}

export function parseServerJson(source: string): Fields {
    const text = source.trim();
    const root = parseUniqueObject(text.startsWith('"') ? `{${text}}` : text);
    const direct =
        typeof root.command === "string" ||
        Array.isArray(root.command) ||
        typeof root.url === "string" ||
        jsonTemplates.httpAliases.some((field) => typeof root[field] === "string");
    const containers = jsonTemplates.containers.filter((field) => field in root);
    if (containers.length > 1 || (direct && containers.length)) {
        throw new Error();
    }
    const container = containers[0];
    let servers = container ? object(root[container]) : root;
    if (
        container === "mcp" &&
        "servers" in servers &&
        Object.keys(servers).length === 1 &&
        !("type" in object(servers.servers))
    ) {
        servers = object(servers.servers);
    }
    const entries = Object.entries(servers);
    if (!direct && entries.length !== 1) {
        throw new Error();
    }

    const [entryKey, input] = direct ? [undefined, root] : entries[0];
    const config = { ...object(input) };
    let key = entryKey;
    if ("transport" in config) {
        if (
            "type" in config ||
            (config.transport !== "stdio" && config.transport !== "streamable-http")
        ) {
            throw new Error();
        }
        config.type = config.transport;
        delete config.transport;
        if ("serverName" in config) {
            if (typeof config.serverName !== "string" || (key && config.serverName !== key)) {
                throw new Error();
            }
            key = config.serverName;
            delete config.serverName;
        }
    }
    for (const alias of jsonTemplates.httpAliases) {
        if (alias in config) {
            if ("url" in config || ("type" in config && config.type !== "http")) {
                throw new Error();
            }
            config.url = config[alias];
            delete config[alias];
        }
    }
    if (config.disabled === false) {
        delete config.disabled;
    }
    if (config.enabled === true) {
        delete config.enabled;
    }
    const { name, type, url, headers } = config;
    let { command, args } = config;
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
        (name !== undefined && typeof name !== "string")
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
            return { key, name, transport, url, headers: references };
        }
    }
    if (type === "local") {
        if (!Array.isArray(command)) {
            throw new Error();
        }
        const parts: unknown[] = command;
        [command, ...args] = parts;
    }
    if (
        transport === "stdio" &&
        typeof command === "string" &&
        validCommand(command) &&
        (args === undefined ||
            (Array.isArray(args) &&
                args.every((arg) => typeof arg === "string" && validArgument(arg))))
    ) {
        return { key, name, transport, command, args: args?.join("\n") };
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

export function parseEnvHeaders(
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
