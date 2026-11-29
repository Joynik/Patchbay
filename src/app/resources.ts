import { invoke } from "@tauri-apps/api/core";

export interface RuleDocument {
    display_path: string;
    text: string | null;
    revision: string;
}

export type HookGroup = Record<string, unknown>;

export interface ManagedHook {
    event: string;
    group: HookGroup;
    enabled: boolean;
}

export interface HooksDocument {
    path: string;
    revision: string;
    managed: Record<string, ManagedHook>;
    found: Record<string, unknown[]>;
}

export type HookAction =
    | { type: "adopt"; event: string; group: unknown }
    | { type: "save"; id: string | null; event: string; group: HookGroup }
    | { type: "enable"; id: string; enabled: boolean }
    | { type: "remove" | "release"; id: string };

export const readRules = (agent: string) => invoke<RuleDocument>("read_rules", { agent });

export const saveRules = (agent: string, revision: string, text: string) =>
    invoke<RuleDocument>("save_rules", { agent, revision, text });

export const readHooks = (agent: string, project: string | null) =>
    invoke<HooksDocument>("read_hooks", { agent, project });

export const editHooks = (
    agent: string,
    project: string | null,
    revision: string,
    action: HookAction,
) => invoke<HooksDocument>("edit_hooks", { agent, project, revision, action });
