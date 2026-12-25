import { Info } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Textarea } from "@/components/shadcn/textarea";
import { formText } from "@/lib/utils";

import type { SubagentDefinition, SubagentSettings } from "../../app/subagents";
import { AgentIcon } from "../../components/ui/AgentIcon";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { PermissionPicker } from "./PermissionPicker";
import { subagentTemplates, TemplateFields } from "./TemplateFields";

function inheritedSettings(value: SubagentDefinition | null, agent: string): SubagentSettings {
    const defaults = value?.settings ?? {};
    return Object.fromEntries(
        subagentTemplates[agent].flatMap(({ key }) => {
            const inherited = key === "color" ? value?.color : defaults[key];
            return inherited === null || inherited === undefined ? [] : [[key, inherited]];
        }),
    );
}

export function DefinitionEditor({
    value,
    importing = false,
    adapters,
    agentNames,
    t,
    busy,
    save,
    close,
}: {
    value: SubagentDefinition | null;
    importing?: boolean;
    agentNames: Record<string, string>;
    adapters: Record<string, Record<string, string[]>>;
    t: Messages;
    busy: boolean;
    save: (definition: SubagentDefinition) => Promise<boolean>;
    close: () => void;
}) {
    const agents = Object.entries(agentNames).filter(
        ([id]) => Object.hasOwn(adapters, id) && Object.hasOwn(subagentTemplates, id),
    );
    const [toolAgents, otherAgents]: [string[], string[]] = [[], []];
    for (const [id, name] of agents) {
        (Object.keys(adapters[id]).length ? toolAgents : otherAgents).push(name);
    }
    const agentId = useId();
    const [profile, setProfile] = useState(agents[0]?.[0] ?? "");
    const active = agents.some(([id]) => id === profile) ? profile : (agents[0]?.[0] ?? "");
    const [profiles, setProfiles] = useState(value?.profiles ?? {});
    const draft = (agent: string) => ({ ...inheritedSettings(value, agent), ...profiles[agent] });
    const [permissions, setPermissions] = useState(value?.permissions ?? null);
    const tools: Record<string, string[]> = {};
    for (const adapter of Object.values(adapters)) {
        for (const [permission, names] of Object.entries(adapter)) {
            tools[permission] = [...new Set([...(tools[permission] ?? []), ...names])];
        }
    }
    function updateProfile(agent: string, next: SubagentSettings) {
        const inherited = inheritedSettings(value, agent);
        const updated = { ...next };
        for (const key of Object.keys(inherited)) {
            if (!Object.hasOwn(next, key)) {
                updated[key] = null;
            }
        }
        setProfiles((previous) => {
            const all = { ...previous };
            if (Object.keys(updated).length) {
                all[agent] = updated;
            } else {
                delete all[agent];
            }
            return all;
        });
    }

    return (
        <Modal
            open
            wide
            className="subagent-editor"
            title={importing ? t.subagentImport : value ? t.subagentEditDefinition : t.subagentAdd}
            closeLabel={t.close}
            setOpen={(open) => !open && !busy && close()}
        >
            <form
                className="stack mt-4"
                onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    const field = (key: string) => formText(form, key).trim();
                    if (
                        await save({
                            id: field("id"),
                            name: field("name"),
                            description: field("description"),
                            instructions: field("instructions"),
                            permissions,
                            ...(value?.settings ? { settings: value.settings } : {}),
                            ...(Object.keys(profiles).length ? { profiles } : {}),
                            color: value?.color ?? null,
                        })
                    ) {
                        close();
                    }
                }}
            >
                {importing && <p className="muted">{t.subagentImportHint}</p>}
                <div className="server-field-row">
                    <label htmlFor={agentId} className="field">
                        ID
                        <Input
                            id={agentId}
                            name="id"
                            pattern="[a-z][a-z0-9\x2d]*"
                            maxLength={64}
                            required
                            defaultValue={value?.id}
                        />
                    </label>
                    <label className="field">
                        {t.name}
                        <Input name="name" required defaultValue={value?.name} />
                    </label>
                </div>
                <div className="field">
                    <div className="flex items-center gap-2">
                        <label htmlFor="subagent-description">{t.subagentWhen}</label>
                        <HoverTooltip content={t.subagentWhenHint}>
                            <Button
                                className="field-help"
                                type="button"
                                aria-label={t.subagentWhenHint}
                            >
                                <Info size={14} aria-hidden="true" />
                            </Button>
                        </HoverTooltip>
                    </div>
                    <Input
                        id="subagent-description"
                        name="description"
                        required
                        defaultValue={value?.description}
                    />
                </div>
                <div className="field">
                    <label htmlFor="subagent-instructions">{t.subagentInstructions}</label>
                    <Textarea
                        id="subagent-instructions"
                        name="instructions"
                        rows={10}
                        required
                        defaultValue={value?.instructions}
                    />
                </div>
                {agents.length > 0 && (
                    <section className="stack">
                        <h3 className="section-heading">{t.subagentAgentSettings}</h3>
                        <Tabs value={active} onValueChange={setProfile}>
                            <TabsList
                                className="server-editor-tabs subagent-tabs"
                                aria-label={t.subagentAgentSettings}
                            >
                                {agents.map(([agent, name]) => {
                                    const { model, effort } = draft(agent);
                                    return (
                                        <TabsTrigger
                                            className="button subagent-tab"
                                            key={agent}
                                            value={agent}
                                            aria-label={name}
                                        >
                                            <span className="flex items-center gap-2">
                                                <AgentIcon id={agent} />
                                                {name}
                                            </span>
                                            <small className="muted">
                                                {typeof model === "string"
                                                    ? model
                                                    : t.subagentDefaultValue}
                                                {typeof effort === "string" && ` · ${effort}`}
                                            </small>
                                        </TabsTrigger>
                                    );
                                })}
                            </TabsList>
                            {agents.map(([agent]) => (
                                <TabsContent
                                    key={agent}
                                    value={agent}
                                    forceMount
                                    className="subagent-tab-panel"
                                    onInvalidCapture={() => setProfile(agent)}
                                >
                                    <TemplateFields
                                        agent={agent}
                                        value={draft(agent)}
                                        change={(next) => updateProfile(agent, next)}
                                        t={t}
                                    />
                                </TabsContent>
                            ))}
                        </Tabs>
                    </section>
                )}
                {agents.length > 0 && (
                    <div className="subagent-tool-notice">
                        {toolAgents.length > 0 && (
                            <p>
                                {t.subagentToolsApplyTo.replace("{agents}", toolAgents.join(", "))}
                            </p>
                        )}
                        {otherAgents.length > 0 && (
                            <p>
                                {t.subagentToolsSkippedFor.replace(
                                    "{agents}",
                                    otherAgents.join(", "),
                                )}
                            </p>
                        )}
                    </div>
                )}
                <PermissionPicker {...{ permissions, setPermissions, tools, t, busy }} />
                {Object.values(profiles).some(
                    (saved) => saved.tools !== undefined || saved.permissions !== undefined,
                ) && <p className="muted">{t.subagentNativeToolsNote}</p>}
                <div className="actions">
                    <Button
                        variant="default"
                        type="submit"
                        disabled={busy || permissions?.length === 0}
                    >
                        {t.save}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
