import { useMemo, useState } from "react";

import type { SubagentDefinition } from "../../app/subagents";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import type { Messages } from "../../i18n";
import { PermissionPicker } from "./PermissionPicker";
import { subagentTemplates, TemplateFields } from "./TemplateFields";

const colors = ["red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan"];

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
    const [color, setColor] = useState(value?.color ?? "");
    const [settings, setSettings] = useState(value?.settings ?? {});
    const [profiles, setProfiles] = useState(value?.profiles ?? {});
    const [profile, setProfile] = useState(() => Object.keys(value?.profiles ?? {})[0] ?? "");
    const [permissions, setPermissions] = useState(value?.permissions ?? null);
    const tools: Record<string, string[]> = {};
    for (const adapter of Object.values(adapters)) {
        for (const [permission, names] of Object.entries(adapter)) {
            tools[permission] = [...new Set([...(tools[permission] ?? []), ...names])];
        }
    }
    const colorOptions = useMemo<[string, string][]>(() => {
        const names = t.subagentColors.split("|");
        return [
            ["", t.noLocalServers],
            ...colors.map<[string, string]>((id, index) => [id, names[index]]),
        ];
    }, [t.subagentColors, t.noLocalServers]);
    const profileOptions = useMemo<[string, string][]>(
        () => [
            ["", t.subagentDefaultValue],
            ...Object.keys(subagentTemplates).map<[string, string]>((id) => [
                id,
                agentNames[id] ?? id,
            ]),
        ],
        [agentNames, t.subagentDefaultValue],
    );
    return (
        <Modal
            open
            wide
            title={importing ? t.subagentImport : value ? t.subagentEditDefinition : t.subagentAdd}
            closeLabel={t.close}
            setOpen={(open) => !open && !busy && close()}
        >
            <form
                className="stack mt-4"
                onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    const field = (key: string) => String(form.get(key) ?? "").trim();
                    if (
                        await save({
                            id: field("id"),
                            name: field("name"),
                            description: field("description"),
                            instructions: field("instructions"),
                            permissions,
                            ...(Object.keys(settings).length ? { settings } : {}),
                            ...(Object.keys(profiles).length ? { profiles } : {}),
                            color: color || null,
                        })
                    ) {
                        close();
                    }
                }}
            >
                {importing && <p className="muted">{t.subagentImportHint}</p>}
                <label className="field">
                    ID
                    <input
                        name="id"
                        pattern="[a-z][a-z0-9\x2d]*"
                        maxLength={64}
                        required
                        defaultValue={value?.id}
                    />
                </label>
                <label className="field">
                    {t.name}
                    <input name="name" required defaultValue={value?.name} />
                </label>
                <label className="field">
                    {t.subagentWhen}
                    <input name="description" required defaultValue={value?.description} />
                </label>
                <div className="field">
                    <label htmlFor="subagent-instructions">{t.subagentInstructions}</label>
                    <textarea
                        id="subagent-instructions"
                        name="instructions"
                        rows={10}
                        required
                        defaultValue={value?.instructions}
                    />
                </div>
                <div className="field">
                    <label id="subagent-color-label" htmlFor="subagent-color">
                        {t.subagentColor}
                    </label>
                    <Select
                        id="subagent-color"
                        labelledBy="subagent-color-label"
                        value={color}
                        options={colorOptions}
                        onChange={setColor}
                        disabled={busy}
                    />
                </div>
                <details open>
                    <summary>{t.subagentRuntimeSettings}</summary>
                    <div className="stack mt-4">
                        <TemplateFields value={settings} change={setSettings} t={t} />
                        <div className="field">
                            <label id="subagent-profile-label" htmlFor="subagent-profile">
                                {t.subagentAgentSettings}
                            </label>
                            <Select
                                id="subagent-profile"
                                labelledBy="subagent-profile-label"
                                value={profile}
                                options={profileOptions}
                                onChange={setProfile}
                                disabled={busy}
                            />
                        </div>
                        {profile && (
                            <TemplateFields
                                key={profile}
                                agent={profile}
                                value={profiles[profile]}
                                change={(next) =>
                                    setProfiles((previous) => {
                                        const updated = { ...previous };
                                        if (Object.keys(next).length) {
                                            updated[profile] = next;
                                        } else {
                                            delete updated[profile];
                                        }
                                        return updated;
                                    })
                                }
                                t={t}
                            />
                        )}
                    </div>
                </details>
                <PermissionPicker {...{ permissions, setPermissions, tools, t, busy }} />
                <div className="actions">
                    <button
                        className="button primary"
                        type="submit"
                        disabled={busy || permissions?.length === 0}
                    >
                        {t.save}
                    </button>
                </div>
            </form>
        </Modal>
    );
}
