import type { Connection, EnvHeaders } from "../../app/api";
import { parseHeaderEntries } from "../library/server-json";
import { validArgument } from "../library/server-validation";

type Input = {
    name?: string;
    value?: string;
    default?: string;
    format?: string;
    type?: string;
    isRequired?: boolean;
    is_required?: boolean;
    isSecret?: boolean;
    is_secret?: boolean;
};

type Package = {
    identifier: string;
    version?: string;
    registryType?: string;
    registry_type?: string;
    registryBaseUrl?: string;
    registry_base_url?: string;
    runtimeHint?: string;
    runtime_hint?: string;
    transport?: { type: string };
    environmentVariables?: Input[];
    environment_variables?: Input[];
    packageArguments?: Input[];
    package_arguments?: Input[];
    runtimeArguments?: Input[];
    runtime_arguments?: Input[];
};

type Remote = { type?: string; transport_type?: string; url: string; headers?: Input[] };
export type InstallOption = { connection: Connection; environment: string[] };

const npmName = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/i;
const pythonName = /^[a-z0-9][a-z0-9_.-]*$/i;
const imageName =
    /^(?:[a-z0-9][a-z0-9.-]*(?::[0-9]+)?\/)*[a-z0-9][a-z0-9._-]*(?::[\w.-]+)?(?:@sha256:[a-f0-9]{64})?$/;
const envName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const placeholder = /\{[^{}]+\}/;
const required = (input: Input) => input.isRequired ?? input.is_required ?? false;
const secret = (input: Input) => input.isSecret ?? input.is_secret ?? false;

function argumentsFor(inputs: Input[]) {
    const args: string[] = [];
    for (const [index, input] of inputs.entries()) {
        const value = input.value ?? input.default;
        if (secret(input) || (value && placeholder.test(value))) {
            if (required(input)) {
                return undefined;
            }
            continue;
        }
        if (input.type === "named") {
            if (!input.name || !/^-{1,2}[a-zA-Z0-9][\w-]*$/.test(input.name)) {
                return undefined;
            }
            // Older registry entries may publish a flag and its value as separate records.
            const next = inputs[index + 1];
            const hasSeparateValue =
                next?.type === "positional" &&
                Boolean(next.value ?? next.default) &&
                !secret(next) &&
                !placeholder.test(next.value ?? next.default ?? "");
            if (value || input.format === "boolean" || hasSeparateValue) {
                if (input.format !== "boolean" || value !== "false") {
                    args.push(input.name);
                }
                if (value && input.format !== "boolean") {
                    args.push(value);
                }
            } else if (required(input)) {
                return undefined;
            }
        } else if (value) {
            args.push(value);
        } else if (required(input)) {
            return undefined;
        }
    }
    return args.every(validArgument) ? args : undefined;
}

function packageOption(pkg: Package): InstallOption | undefined {
    if (!pkg.identifier || (pkg.transport && pkg.transport.type !== "stdio")) {
        return undefined;
    }
    const { identifier } = pkg;
    const base = pkg.registryBaseUrl ?? pkg.registry_base_url;
    const hint = pkg.runtimeHint ?? pkg.runtime_hint;
    const declared = pkg.registryType ?? pkg.registry_type;
    const kind =
        declared ??
        (hint === "uvx" || (base && /^https:\/\/pypi\.org(?:\/simple)?\/?$/.test(base))
            ? "pypi"
            : hint === "docker" ||
                (/^[\w.-]+\.[\w.-]+\//.test(identifier) && imageName.test(identifier))
              ? "oci"
              : (!hint || hint === "npx") && npmName.test(identifier)
                ? "npm"
                : undefined);
    const version = pkg.version === "latest" ? undefined : pkg.version;
    if (version && !/^[a-z0-9][\w.+-]*$/i.test(version)) {
        return undefined;
    }
    const runtime = argumentsFor(pkg.runtimeArguments ?? pkg.runtime_arguments ?? []);
    const args = argumentsFor(pkg.packageArguments ?? pkg.package_arguments ?? []);
    if (!runtime || !args) {
        return undefined;
    }
    const inputs = pkg.environmentVariables ?? pkg.environment_variables ?? [];
    if (inputs.some((input) => required(input) && !envName.test(input.name ?? ""))) {
        return undefined;
    }
    const environment = [
        ...new Set(inputs.flatMap(({ name }) => (name && envName.test(name) ? [name] : []))),
    ];
    if (
        kind === "npm" &&
        npmName.test(identifier) &&
        (!base || /^https:\/\/registry\.npmjs\.org\/?$/.test(base))
    ) {
        const spec = version ? `${identifier}@${version}` : identifier;
        return {
            environment,
            connection: { type: "stdio", command: "npx", args: ["-y", ...runtime, spec, ...args] },
        };
    }
    if (
        kind === "pypi" &&
        pythonName.test(identifier) &&
        (!base || /^https:\/\/pypi\.org(?:\/simple)?\/?$/.test(base))
    ) {
        const spec = version ? `${identifier}==${version}` : identifier;
        const invocation =
            runtime.includes("--from") && runtime.includes(identifier)
                ? runtime
                : [...runtime, spec];
        return {
            environment,
            connection: { type: "stdio", command: "uvx", args: [...invocation, ...args] },
        };
    }
    if (kind === "oci" && imageName.test(identifier) && !identifier.startsWith("-")) {
        // Some registries publish a separate OCI host, others include it in the identifier.
        const host = base && /^https:\/\/([a-z0-9.-]+(?::[0-9]+)?)\/?$/i.exec(base)?.[1];
        if (base && !host) {
            return undefined;
        }
        const first = identifier.split("/")[0];
        const qualified =
            identifier.includes("/") &&
            (first.includes(".") || first.includes(":") || first === "localhost");
        const image = host && !qualified ? `${host}/${identifier}` : identifier;
        const last = image.split("/").at(-1) ?? "";
        const tag = version && !/[:@]/.test(last) ? `:${version}` : "";
        if (tag && !/^:[\w.-]+$/.test(tag)) {
            return undefined;
        }
        return {
            environment,
            connection: {
                type: "stdio",
                command: "docker",
                args: [
                    "run",
                    "-i",
                    "--rm",
                    ...runtime,
                    ...environment.flatMap((name) => ["-e", name]),
                    image + tag,
                    ...args,
                ],
            },
        };
    }
    return undefined;
}

function remoteOption(remote: Remote): InstallOption | undefined {
    const type = remote.type ?? remote.transport_type ?? "streamable-http";
    if (type !== "streamable-http" && type !== "http" && type !== "sse") {
        return undefined;
    }
    try {
        const url = new URL(remote.url);
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            /[{}]|%7B|%7D/i.test(remote.url)
        ) {
            return undefined;
        }
        const headers = remote.headers ?? [];
        if (type === "sse") {
            if (headers.some(required)) {
                return undefined;
            }
            return { connection: { type: "sse", url: remote.url }, environment: [] };
        }
        const refs: EnvHeaders = parseHeaderEntries(
            headers.map((header) => {
                const name = header.name ?? "";
                const variable = header.value?.match(/\{([A-Za-z_][A-Za-z0-9_]*)\}/)?.[1];
                const env = variable ?? name.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
                return [name, { env }];
            }),
        );
        return {
            connection: {
                type: "http",
                url: remote.url,
                ...(headers.length ? { headers: refs } : {}),
            },
            environment: [...new Set(Object.values(refs).map(({ env }) => env))],
        };
    } catch {
        return undefined;
    }
}

export function installOptions(record: {
    packages?: Package[];
    remotes?: Remote[];
}): InstallOption[] {
    const results = [
        ...(record.remotes ?? []).map(remoteOption),
        ...(record.packages ?? []).map(packageOption),
    ].filter((option) => option !== undefined);
    return [...new Map(results.map((option) => [JSON.stringify(option), option])).values()];
}
