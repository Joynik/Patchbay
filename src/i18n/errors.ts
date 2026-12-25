import type { Messages } from "./index";

const backendErrors: [RegExp, keyof Messages][] = [
    [/preview expired|undo unavailable/i, "errorConfigChanged"],
    [/this entry is not managed|profile already exists/i, "errorConfigConflict"],
    [/enable .+ first/i, "projectAgentDisabled"],
    [/unsupported (connection|external)|change bb MCP Gateway separately/i, "unsupported"],
    [/rumdl is not installed/i, "formatterMissing"],
    [/rumdl could not format|Markdown formatting timed out/i, "formatterFailed"],
    [/invalid hook group/i, "hooksInvalid"],
    [/project.s managed hooks first/i, "errorProjectHooks"],
    [/hook was changed on disk/i, "errorConfigChanged"],
    [/duplicate hook|matching hook group already exists/i, "errorConfigConflict"],
    [/invalid (generated )?subagent setting/i, "subagentInvalid"],
    [
        /invalid subagent definition|invalid subagent permission|select at least one subagent tool|unknown subagent/i,
        "subagentInvalid",
    ],
    [
        /subagent ID .*catalog|subagent file (already (exists|assigned)|is already assigned)/i,
        "errorConfigConflict",
    ],
    [/subagent (permissions are|assignment is) unsupported/i, "subagentPermissionsUnsupported"],
    [/subagent has unsupported native settings/i, "subagentNativeUnsupported"],
    [
        /this server name is already in the library|this key belongs to a different library server/i,
        "errorDuplicateServer",
    ],
    [/the imported server has additional settings/i, "errorImportedDestination"],
    [/configuration changes are pending/i, "errorConfigPending"],
    [
        /MCP ID exists in .*configuration file|different settings for this MCP ID/i,
        "errorMcpDuplicate",
    ],
    [
        /configuration conflict|changed outside Patchbay|configuration entry already exists|a different global connection uses this MCP name/i,
        "errorConfigConflict",
    ],
    [
        /configuration changed|entry changed|connection changed|entry no longer exists|assignment changed since/i,
        "errorConfigChanged",
    ],
    [/not permitted|permission denied|access denied/i, "errorAccess"],
    [
        /agent folder is unavailable|settings folder not found|configuration was not found|folder is missing|choose an existing .*folder|no such file/i,
        "errorMissingFolder",
    ],
    [
        /assigned globally|belongs to project|project.*assignment|overlaps.*global configuration/i,
        "errorProjectConflict",
    ],
    [
        /transport.*(unsupported|unavailable)|does not support.*(mcp|transport)|unsupported configuration/i,
        "unsupported",
    ],
    [
        /invalid .*configuration|invalid (toml|json|yaml)|expected .*object|symbolic link|cannot safely|would change other MCP entries|did not preserve/i,
        "errorConfigInvalid",
    ],
    [/enter a valid URL|enter an HTTP\(S\) URL/i, "errorInvalidUrl"],
    [/use only latin letters/i, "invalidServerName"],
    [/enter an executable name or path/i, "invalidServerCommand"],
    [/enter one non-blank argument/i, "invalidServerArgs"],
];

export function backendError(message: string, t: Messages, locale: string) {
    const projectFiles = /^(?:Error: )?Configuration conflict: (\/.*opencode\.jsonc?)$/i.exec(
        message,
    );
    if (projectFiles) {
        return `${t.projectConflict} · ${projectFiles[1]}`;
    }
    const envHeaders =
        /^(?:Error:\s*)?(.+) does not support HTTP headers from environment variables$/.exec(
            message,
        );
    if (envHeaders) {
        return t.errorAgentEnvHeaders.replace("{agent}", () => envHeaders[1]);
    }
    if (locale.split("-")[0] === "en") {
        return message.replace(/^Error:\s*/, "");
    }
    const mismatch =
        /MCP ID ([A-Za-z0-9_-]+)(?: differs between|: .*contain different settings)/i.exec(message);
    if (mismatch) {
        return t.errorMcpMismatch.replace("{id}", mismatch[1]);
    }
    const match = backendErrors.find(([pattern]) => pattern.test(message));
    return match ? t[match[1]] : t.errorUnknown;
}

export function inputError(input: HTMLInputElement | HTMLTextAreaElement, t: Messages) {
    if (input.validity.valueMissing) {
        return t.errorRequired;
    }
    if (input.validity.patternMismatch && input.name === "key") {
        return t.invalidServerName;
    }
    return input instanceof HTMLInputElement && input.type === "url"
        ? t.errorInvalidUrl
        : t.errorUnknown;
}
