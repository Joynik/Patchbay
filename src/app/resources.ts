import { invoke } from "@tauri-apps/api/core";

export interface RuleDocument {
    display_path: string;
    text: string | null;
    revision: string;
}

export type RuleDrafts = Map<
    string,
    { document: RuleDocument; text: string; saving?: Promise<RuleDocument> }
>;

export type HookGroup = Record<string, unknown>;

interface ManagedHook {
    event: string;
    group: HookGroup;
    enabled: boolean;
}

export interface HooksDocument {
    path: string;
    revision: string;
    managed: Record<string, ManagedHook>;
    found: Record<string, unknown[]>;
    hidden: Record<string, boolean[]>;
}

export type HookAction =
    | { type: "remove_found"; event: string; group: unknown }
    | { type: "visibility"; event: string; group: unknown; hidden: boolean }
    | { type: "adopt"; event: string; group: unknown }
    | { type: "save"; id: string | null; disabled?: boolean; event: string; group: HookGroup }
    | { type: "enable"; id: string; enabled: boolean }
    | { type: "remove" | "release"; id: string };

export const readRules = (agent: string | null, project?: string) =>
    invoke<RuleDocument>("read_rules", { agent, ...(project ? { project } : {}) });

export const saveRules = (
    agent: string | null,
    revision: string,
    text: string,
    project?: string,
    skipFormat = false,
) =>
    invoke<RuleDocument>("save_rules", {
        agent,
        revision,
        text,
        ...(skipFormat ? { skipFormat } : {}),
        ...(project ? { project } : {}),
    });

export const readHooks = (agent: string, project: string | null) =>
    invoke<HooksDocument>("read_hooks", { agent, project });

export const editHooks = (
    agent: string,
    project: string | null,
    revision: string,
    action: HookAction,
) => invoke<HooksDocument>("edit_hooks", { agent, project, revision, action });
