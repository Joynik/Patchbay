import { Archive, Eye, Pencil, Plug, Plus, Trash2, Undo2, Unplug } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { Snapshot } from "../app/api";
import { editHooks, type HookAction, type HooksDocument, readHooks } from "../app/resources";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HiddenItems } from "../components/ui/HiddenItems";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { Modal } from "../components/ui/Modal";
import { Switch } from "../components/ui/Switch";
import type { Messages } from "../i18n";
import { backendError } from "../i18n/errors";
import { AgentTabs } from "./resources/AgentTabs";
import { type Draft, HookEditor } from "./resources/HookEditor";

export function Hooks({
    data,
    t,
    onChange,
    project = null,
    refreshVersion = 0,
}: {
    data: Snapshot;
    t: Messages;
    onChange: () => Promise<boolean>;
    project?: string | null;
    refreshVersion?: number;
}) {
    const agents = useMemo(
        () =>
            data.agents.filter(
                (agent) => agent.enabled && agent.supports_hooks && (project || agent.folder),
            ),
        [data.agents, project],
    );
    return (
        <AgentTabs agents={agents} t={t}>
            {(agent) => (
                <HookPanel
                    key={`${agent.id}:${refreshVersion}`}
                    agent={agent.id}
                    project={project}
                    locale={data.locale}
                    onChange={onChange}
                    t={t}
                />
            )}
        </AgentTabs>
    );
}

function hookLabel(event: string, group: unknown) {
    if (
        group &&
        typeof group === "object" &&
        "matcher" in group &&
        typeof group.matcher === "string" &&
        group.matcher
    ) {
        return `${event} · ${group.matcher}`;
    }
    return event;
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
    const [library, setLibrary] = useState<HooksDocument["managed"]>();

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

    async function openLibrary() {
        setPending(true);
        try {
            setLibrary((await readHooks(agent, null)).managed);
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
            if (action.type !== "visibility") {
                await onChange();
            }
        } catch (cause) {
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    const managed = Object.entries(view?.managed ?? {});
    const found = Object.entries(view?.found ?? {}).flatMap(([event, groups]) =>
        groups.map((group, position) => ({
            event,
            group,
            key: `${event}:${position}`,
            hidden: view?.hidden?.[event]?.[position] ?? false,
        })),
    );
    const visible = found.filter((hook) => !hook.hidden);
    const hidden = found.filter((hook) => hook.hidden);

    function foundTable(hooks: typeof found) {
        return hooks.length ? (
            <div className="table-frame">
                <table>
                    <thead>
                        <tr>
                            <th scope="col">{t.name}</th>
                            <th scope="col">
                                <span className="sr-only">{t.actions}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {hooks.map(({ event, group, key, hidden: isHidden }) => (
                            <tr key={key}>
                                <th scope="row">{hookLabel(event, group)}</th>
                                <td>
                                    <div className="actions">
                                        <HookButton
                                            icon={Eye}
                                            label={t.hooksView}
                                            onClick={() =>
                                                setPreview(JSON.stringify(group, null, 2))
                                            }
                                        />
                                        {!isHidden && (
                                            <HookButton
                                                icon={Plug}
                                                label={t.hooksAdopt}
                                                disabled={pending}
                                                onClick={() =>
                                                    void act({ type: "adopt", event, group })
                                                }
                                            />
                                        )}
                                        <HookButton
                                            icon={Trash2}
                                            label={t.hooksRemove}
                                            disabled={pending}
                                            onClick={() => {
                                                if (window.confirm(t.hooksConfirmRemove)) {
                                                    void act({
                                                        type: "remove_found",
                                                        event,
                                                        group,
                                                    });
                                                }
                                            }}
                                        />
                                        <HookButton
                                            icon={isHidden ? Undo2 : Archive}
                                            label={isHidden ? t.hooksRestore : t.hooksHide}
                                            disabled={pending}
                                            onClick={() =>
                                                void act({
                                                    type: "visibility",
                                                    event,
                                                    group,
                                                    hidden: !isHidden,
                                                })
                                            }
                                        />
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        ) : (
            <p className="panel muted">{t.hooksEmpty}</p>
        );
    }

    return (
        <section className="stack">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="path muted break-all">{view?.path}</code>
                <div className="actions">
                    {project && (
                        <button
                            className="button"
                            type="button"
                            disabled={!view || pending}
                            onClick={() => void openLibrary()}
                        >
                            {t.hooksFromLibrary}
                        </button>
                    )}
                    <button
                        className="button primary"
                        type="button"
                        disabled={!view || pending}
                        onClick={() => setDraft({ id: null, event: "", group: {} })}
                    >
                        <Plus size={16} aria-hidden="true" /> {t.hooksAdd}
                    </button>
                </div>
            </div>
            {view && (
                <>
                    <section className="stack" aria-label={t.hooksManaged}>
                        <h2 className="section-heading">{t.hooksManaged}</h2>
                        {managed.length ? (
                            <div className="table-frame">
                                <table>
                                    <thead>
                                        <tr>
                                            <th scope="col">{t.name}</th>
                                            <th scope="col">{t.enabled}</th>
                                            <th scope="col">
                                                <span className="sr-only">{t.actions}</span>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {managed.map(([id, hook]) => (
                                            <tr key={id}>
                                                <th scope="row">
                                                    {hookLabel(hook.event, hook.group)}
                                                </th>
                                                <td>
                                                    <Switch
                                                        aria-label={`${t.enabled} · ${hookLabel(hook.event, hook.group)}`}
                                                        checked={hook.enabled}
                                                        disabled={pending}
                                                        onCheckedChange={(enabled) =>
                                                            void act({
                                                                type: "enable",
                                                                id,
                                                                enabled,
                                                            })
                                                        }
                                                    />
                                                </td>
                                                <td>
                                                    <div className="actions">
                                                        <HookButton
                                                            icon={Eye}
                                                            label={t.hooksView}
                                                            onClick={() =>
                                                                setPreview(
                                                                    JSON.stringify(
                                                                        hook.group,
                                                                        null,
                                                                        2,
                                                                    ),
                                                                )
                                                            }
                                                        />
                                                        <HookButton
                                                            icon={Pencil}
                                                            label={t.hooksEdit}
                                                            disabled={pending}
                                                            onClick={() =>
                                                                setDraft({
                                                                    id,
                                                                    event: hook.event,
                                                                    group: hook.group,
                                                                })
                                                            }
                                                        />
                                                        <HookButton
                                                            icon={Unplug}
                                                            label={t.hooksRelease}
                                                            disabled={pending}
                                                            onClick={() =>
                                                                void act({ type: "release", id })
                                                            }
                                                        />
                                                        <HookButton
                                                            icon={Trash2}
                                                            label={t.hooksRemove}
                                                            disabled={pending}
                                                            onClick={() => {
                                                                if (
                                                                    window.confirm(
                                                                        t.hooksConfirmRemove,
                                                                    )
                                                                ) {
                                                                    void act({
                                                                        type: "remove",
                                                                        id,
                                                                    });
                                                                }
                                                            }}
                                                        />
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <p className="panel muted">{t.hooksEmpty}</p>
                        )}
                    </section>
                    <section className="stack mt-4" aria-label={t.hooksFound}>
                        <h2 className="section-heading">{t.hooksFound}</h2>
                        {foundTable(visible)}
                    </section>
                    <HiddenItems label={t.hooksHidden} count={hidden.length}>
                        {hidden.length > 0 && foundTable(hidden)}
                    </HiddenItems>
                </>
            )}
            {library && (
                <Modal
                    open
                    title={t.hooksFromLibrary}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open) {
                            setLibrary(undefined);
                        }
                    }}
                >
                    <div className="stack mt-4">
                        {Object.keys(library).length === 0 && (
                            <p className="muted">{t.hooksEmpty}</p>
                        )}
                        {Object.entries(library).map(([id, hook]) => (
                            <button
                                type="button"
                                className="button"
                                key={id}
                                onClick={() => {
                                    setLibrary(undefined);
                                    setDraft({ id: null, event: hook.event, group: hook.group });
                                }}
                            >
                                {hookLabel(hook.event, hook.group)}
                            </button>
                        ))}
                    </div>
                </Modal>
            )}
            {draft && (
                <HookEditor
                    draft={draft}
                    agent={agent}
                    t={t}
                    pending={pending}
                    close={() => setDraft(undefined)}
                    save={(event, group) =>
                        void act({
                            type: "save",
                            id: draft.id,
                            event,
                            group,
                            ...(!project && draft.id === null ? { disabled: true } : {}),
                        })
                    }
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

function HookButton({
    icon: Icon,
    label,
    onClick,
    disabled,
}: {
    icon: typeof Eye;
    label: string;
    onClick: () => void;
    disabled?: boolean;
}) {
    return (
        <HoverTooltip content={label}>
            <button
                type="button"
                className="icon-button"
                aria-label={label}
                onClick={onClick}
                disabled={disabled}
            >
                <Icon size={16} aria-hidden="true" />
            </button>
        </HoverTooltip>
    );
}
