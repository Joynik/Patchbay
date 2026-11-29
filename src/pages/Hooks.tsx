import { useEffect, useMemo, useState } from "react";

import type { Snapshot } from "../app/api";
import { editHooks, type HookAction, type HooksDocument, readHooks } from "../app/resources";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { Modal } from "../components/ui/Modal";
import { Select } from "../components/ui/Select";
import type { Messages } from "../i18n";
import { backendError } from "../i18n/errors";
import { AgentTabs } from "./resources/AgentTabs";
import { type Draft, HookEditor } from "./resources/HookEditor";

const emptyProjects: NonNullable<Snapshot["projects"]> = [];

export function Hooks({
    data,
    t,
    onChange,
}: {
    data: Snapshot;
    t: Messages;
    onChange: () => Promise<boolean>;
}) {
    const [scope, setScope] = useState("");
    const projects = data.projects ?? emptyProjects;
    const project = projects.find(({ id }) => id === scope)?.id ?? null;
    const scopes = useMemo<[string, string][]>(
        () => [
            ["", t.hooksGlobal],
            ...projects.map(({ id, name }): [string, string] => [id, name]),
        ],
        [projects, t.hooksGlobal],
    );
    const agents = useMemo(
        () =>
            data.agents.filter(
                (agent) => agent.enabled && agent.supports_hooks && (project || agent.folder),
            ),
        [data.agents, project],
    );
    return (
        <section className="stack">
            <p className="muted">{t.hooksHint}</p>
            <div className="field max-w-sm">
                <label htmlFor="hook-scope">{t.hooksScope}</label>
                <Select
                    id="hook-scope"
                    value={project ?? ""}
                    options={scopes}
                    onChange={setScope}
                />
            </div>
            <AgentTabs agents={agents} t={t}>
                {(agent) => (
                    <HookPanel
                        key={`${agent.id}:${project ?? ""}`}
                        agent={agent.id}
                        project={project}
                        locale={data.locale}
                        onChange={onChange}
                        t={t}
                    />
                )}
            </AgentTabs>
        </section>
    );
}

function hookSummary(group: unknown): string {
    if (!group || typeof group !== "object" || !("hooks" in group) || !Array.isArray(group.hooks)) {
        return "";
    }
    return group.hooks
        .map((handler: unknown) => {
            if (handler && typeof handler === "object") {
                for (const field of ["name", "command", "type"]) {
                    const value: unknown = Reflect.get(handler, field);
                    if (typeof value === "string" && value) {
                        return value;
                    }
                }
            }
            return "";
        })
        .filter(Boolean)
        .join(", ");
}

function HookPanel({
    agent,
    project,
    locale,
    t,
    onChange,
}: {
    agent: string;
    project: string | null;
    locale: string;
    t: Messages;
    onChange: () => Promise<boolean>;
}) {
    const [view, setView] = useState<HooksDocument>();
    const [draft, setDraft] = useState<Draft>();
    const [preview, setPreview] = useState<string>();
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);

    useEffect(() => {
        let current = true;
        void readHooks(agent, project)
            .then((result) => {
                if (current) {
                    setView(result);
                }
                return result;
            })
            .catch((cause: unknown) => {
                if (current) {
                    setError(String(cause));
                }
            });
        return () => {
            current = false;
        };
    }, [agent, project]);

    async function refresh() {
        setPending(true);
        try {
            const result = await readHooks(agent, project);
            setView(result);
        } catch (cause) {
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    async function act(action: HookAction) {
        if (!view || pending) {
            return;
        }
        setPending(true);
        try {
            setView(await editHooks(agent, project, view.revision, action));
            setDraft(undefined);
            await onChange();
        } catch (cause) {
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    const managed = Object.entries(view?.managed ?? {});
    const found = Object.entries(view?.found ?? {}).flatMap(([event, groups]) =>
        groups.map((group, position) => ({ event, group, key: `${event}:${position}` })),
    );
    return (
        <section className="stack">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="muted break-all">{view?.path}</code>
                <div className="actions">
                    <button
                        className="button"
                        type="button"
                        disabled={pending}
                        onClick={() => void refresh()}
                    >
                        {t.refresh}
                    </button>
                    <button
                        className="button primary"
                        type="button"
                        disabled={!view || pending}
                        onClick={() => setDraft({ id: null, event: "", group: {} })}
                    >
                        {t.hooksAdd}
                    </button>
                </div>
            </div>
            {view && (
                <>
                    <h2>{t.hooksManaged}</h2>
                    <div className="stack">
                        {managed.length === 0 && <p className="muted">{t.hooksEmpty}</p>}
                        {managed.map(([id, hook]) => (
                            <div className="resource-row" key={id}>
                                <div className="min-w-0">
                                    <strong>{hook.event}</strong>
                                    {typeof hook.group.matcher === "string" && (
                                        <code className="muted ml-2">{hook.group.matcher}</code>
                                    )}
                                    <div className="muted break-all">{hookSummary(hook.group)}</div>
                                </div>
                                <div className="actions">
                                    <label className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            checked={hook.enabled}
                                            disabled={pending}
                                            onChange={(event) =>
                                                void act({
                                                    type: "enable",
                                                    id,
                                                    enabled: event.target.checked,
                                                })
                                            }
                                        />
                                        {t.enabled}
                                    </label>
                                    <button
                                        className="button"
                                        disabled={pending}
                                        onClick={() =>
                                            setDraft({ id, event: hook.event, group: hook.group })
                                        }
                                    >
                                        {t.hooksEdit}
                                    </button>
                                    <button
                                        className="button"
                                        disabled={pending}
                                        onClick={() => void act({ type: "release", id })}
                                    >
                                        {t.hooksRelease}
                                    </button>
                                    <button
                                        className="button"
                                        disabled={pending}
                                        onClick={() => {
                                            if (window.confirm(t.hooksConfirmRemove)) {
                                                void act({ type: "remove", id });
                                            }
                                        }}
                                    >
                                        {t.hooksRemove}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                    <h2>{t.hooksFound}</h2>
                    <div className="stack">
                        {found.length === 0 && <p className="muted">{t.hooksEmpty}</p>}
                        {found.map(({ event, group, key }) => (
                            <div className="resource-row" key={key}>
                                <div className="min-w-0">
                                    <strong>{event}</strong>
                                    <div className="muted break-all">{hookSummary(group)}</div>
                                </div>
                                <div className="actions">
                                    <button
                                        className="button"
                                        onClick={() => setPreview(JSON.stringify(group, null, 2))}
                                    >
                                        {t.hooksView}
                                    </button>
                                    <button
                                        className="button"
                                        disabled={pending}
                                        onClick={() => void act({ type: "adopt", event, group })}
                                    >
                                        {t.hooksAdopt}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}
            {draft && (
                <HookEditor
                    draft={draft}
                    agent={agent}
                    t={t}
                    pending={pending}
                    close={() => setDraft(undefined)}
                    save={(event, group) => void act({ type: "save", id: draft.id, event, group })}
                />
            )}
            {preview !== undefined && (
                <Modal
                    open
                    wide
                    title={t.hooksView}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open) {
                            setPreview(undefined);
                        }
                    }}
                >
                    <pre className="resource-preview">{preview}</pre>
                </Modal>
            )}
            {error && (
                <ErrorDialog t={t} close={() => setError("")}>
                    {backendError(error, t, locale)}
                </ErrorDialog>
            )}
        </section>
    );
}
