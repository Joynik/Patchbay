import { FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import {
    type Action,
    pickProjectFolder,
    type Project,
    type ProjectHook,
    type Snapshot,
} from "../app/api";
import { AgentIcon } from "../components/ui/AgentIcon";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { Modal } from "../components/ui/Modal";
import type { Messages } from "../i18n";
import { backendError, inputError } from "../i18n/errors";
import { Hooks } from "./Hooks";
import { ProjectServers } from "./projects/ProjectServers";
import { Rules } from "./Rules";
import { SubagentTable } from "./subagents/SubagentTable";

function localServerNames(project: Project, servers: Snapshot["servers"]) {
    const enabled = new Set<string>();
    for (const agent of Object.values(project.agents)) {
        for (const [id, status] of Object.entries(agent.servers)) {
            if (status.state === "local") {
                enabled.add(id);
            }
        }
    }
    return servers
        .filter((server) => enabled.has(server.id))
        .map((server) => server.name)
        .join(", ");
}

function hookLabel(hook: ProjectHook) {
    return hook.matcher ? `${hook.event} · ${hook.matcher}` : hook.event;
}

export function Projects({
    data,
    t,
    busy,
    act,
    initialProject,
    onHooksChange,
}: {
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
    initialProject?: string;
    onHooksChange: () => Promise<boolean>;
}) {
    const [editingHooks, setEditingHooks] = useState(false);
    const [selected, setSelected] = useState(initialProject);
    const [editing, setEditing] = useState<Project | null>();
    const folderId = useId();
    const [folder, setFolder] = useState("");
    const [picking, setPicking] = useState(false);
    const [pickerError, setPickerError] = useState("");

    function edit(project: Project | null) {
        setFolder(project?.folder ?? "");
        setPickerError("");
        setEditing(project);
    }

    async function chooseFolder() {
        setPicking(true);
        setPickerError("");
        try {
            const chosen = await pickProjectFolder();
            if (chosen) {
                setFolder(chosen);
            }
        } catch (cause) {
            setPickerError(backendError(String(cause), t, data.locale));
        } finally {
            setPicking(false);
        }
    }
    const [removing, setRemoving] = useState<Project>();
    const [dismissedProjectErrors, setDismissedProjectErrors] = useState("");
    const project = data.projects.find(({ id }) => id === selected);

    if (project) {
        const errors = Object.entries(project.agents).filter(([, scope]) => scope.error);
        const key = JSON.stringify([project.id, errors.map(([id, scope]) => [id, scope.error])]);
        return (
            <>
                <ProjectServers
                    project={project}
                    back={() => setSelected(undefined)}
                    {...{ data, t, busy, act }}
                />
                {data.sections.hooks && (
                    <section className="stack mt-6" aria-label={t.projectLocalHooks}>
                        <div className="flex items-center justify-between gap-3">
                            <h3 className="section-heading">{t.projectLocalHooks}</h3>
                            <button
                                type="button"
                                className="button"
                                onClick={() => setEditingHooks(true)}
                            >
                                <Pencil size={16} aria-hidden="true" /> {t.hooksEditProject}
                            </button>
                        </div>
                        <div className="table-frame">
                            <table>
                                <thead>
                                    <tr>
                                        <th scope="col">{t.hooksEvent}</th>
                                        <th scope="col">{t.agents}</th>
                                        <th scope="col">{t.enabled}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(data.hook_counts?.projects[project.id] ?? []).map((hook) => (
                                        <tr key={`${hook.agent}:${hook.id}`}>
                                            <th scope="row">{hookLabel(hook)}</th>
                                            <td>
                                                <span className="flex items-center gap-2">
                                                    <AgentIcon id={hook.agent} />
                                                    {data.agents.find(({ id }) => id === hook.agent)
                                                        ?.name ?? hook.agent}
                                                </span>
                                            </td>
                                            <td>
                                                {hook.applied
                                                    ? t.enabled
                                                    : hook.enabled
                                                      ? t.errorConfigPending
                                                      : t.disabled}
                                            </td>
                                        </tr>
                                    ))}
                                    {!data.hook_counts?.projects[project.id]?.length && (
                                        <tr>
                                            <td colSpan={3}>
                                                {data.hook_counts ? t.hooksEmpty : "—"}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}
                {data.sections.hooks && editingHooks && (
                    <Modal
                        open
                        title={t.projectLocalHooks}
                        closeLabel={t.close}
                        setOpen={setEditingHooks}
                        className="project-hooks-modal"
                    >
                        <div className="mt-4">
                            <Hooks
                                key={project.id}
                                data={data}
                                t={t}
                                project={project.id}
                                onChange={onHooksChange}
                            />
                        </div>
                    </Modal>
                )}
                {data.agents.some((agent) => agent.project_rules_file) && (
                    <section className="stack mt-6" aria-label={t.projectRules}>
                        <h3 className="section-heading">{t.projectRules}</h3>
                        <Rules key={project.id} data={data} t={t} project={project.id} />
                    </section>
                )}
                {data.sections.subagents && (
                    <section className="stack mt-6" aria-label={t.projectLocalSubagents}>
                        <h3 className="section-heading">{t.projectLocalSubagents}</h3>
                        <SubagentTable project={project.id} {...{ data, t, busy, act }} />
                    </section>
                )}
                {errors.length > 0 && key !== dismissedProjectErrors && (
                    <ErrorDialog t={t} close={() => setDismissedProjectErrors(key)}>
                        <ul>
                            {errors.map(([id, scope]) => (
                                <li key={id}>
                                    {data.agents.find((agent) => agent.id === id)?.name} ·{" "}
                                    {backendError(scope.error ?? "", t, data.locale)}
                                </li>
                            ))}
                        </ul>
                    </ErrorDialog>
                )}
            </>
        );
    }

    return (
        <section className="stack">
            <div className="actions">
                <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() => edit(null)}
                >
                    <Plus size={16} aria-hidden="true" /> {t.addProject}
                </button>
            </div>
            {data.projects.length === 0 ? (
                <p className="panel muted">{t.noProjects}</p>
            ) : (
                <div className="table-frame">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">{t.name}</th>
                                <th scope="col">{t.projectLocalServers}</th>
                                {data.sections.hooks && <th scope="col">{t.projectLocalHooks}</th>}
                                {data.sections.subagents && (
                                    <th scope="col">{t.projectLocalSubagents}</th>
                                )}
                                <th scope="col">
                                    <span className="sr-only">{t.actions}</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.projects.map((item) => (
                                <tr key={item.id}>
                                    <th scope="row" aria-label={item.name}>
                                        <HoverTooltip content={item.folder}>
                                            <button
                                                type="button"
                                                className="project-link"
                                                onClick={() => setSelected(item.id)}
                                            >
                                                {item.name}
                                            </button>
                                        </HoverTooltip>
                                    </th>
                                    <td>
                                        {localServerNames(item, data.servers) || t.noLocalServers}
                                    </td>
                                    {data.sections.hooks && (
                                        <td>
                                            {[
                                                ...new Set(
                                                    data.hook_counts?.projects[item.id]
                                                        ?.filter((hook) => hook.applied)
                                                        .map(hookLabel),
                                                ),
                                            ].join(", ") || t.noLocalServers}
                                        </td>
                                    )}
                                    {data.sections.subagents && (
                                        <td>
                                            {data.subagents?.entries
                                                .filter((entry) =>
                                                    entry.assignments.some(
                                                        ({ target, active }) =>
                                                            active && target.project === item.id,
                                                    ),
                                                )
                                                .map(({ definition }) => definition.name)
                                                .join(", ") || t.noLocalServers}
                                        </td>
                                    )}
                                    <td>
                                        <div className="flex justify-end gap-1">
                                            <button
                                                type="button"
                                                className="icon-button"
                                                disabled={busy}
                                                title={t.editProject}
                                                aria-label={`${t.editProject} · ${item.name}`}
                                                onClick={() => edit(item)}
                                            >
                                                <Pencil size={15} aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                className="icon-button"
                                                disabled={busy}
                                                title={t.removeProject}
                                                aria-label={`${t.removeProject} · ${item.name}`}
                                                onClick={() => setRemoving(item)}
                                            >
                                                <Trash2 size={15} aria-hidden="true" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {editing !== undefined && (
                <Modal
                    open
                    title={editing ? t.editProject : t.addProject}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open && !busy && !picking) {
                            setEditing(undefined);
                        }
                    }}
                >
                    <form
                        className="stack mt-4"
                        onInvalid={(event) => {
                            event.preventDefault();
                            if (event.target instanceof HTMLInputElement) {
                                setPickerError(inputError(event.target, t));
                            }
                        }}
                        onSubmit={async (event) => {
                            event.preventDefault();
                            const fields = new FormData(event.currentTarget);
                            if (
                                await act({
                                    type: "save_project",
                                    id: editing?.id ?? null,
                                    name: String(fields.get("name") ?? ""),
                                    folder: String(fields.get("folder") ?? ""),
                                })
                            ) {
                                setEditing(undefined);
                            }
                        }}
                    >
                        <label className="field">
                            {t.name}
                            <input
                                name="name"
                                defaultValue={editing?.name}
                                required
                                disabled={busy}
                            />
                        </label>
                        <div className="field">
                            <label htmlFor={folderId}>{t.projectFolder}</label>
                            <div className="field-with-action">
                                <input
                                    id={folderId}
                                    name="folder"
                                    value={folder}
                                    onChange={(event) => setFolder(event.target.value)}
                                    required
                                    disabled={busy || picking}
                                />
                                <button
                                    type="button"
                                    className="icon-button"
                                    disabled={busy || picking}
                                    title={t.chooseProjectFolder}
                                    aria-label={t.chooseProjectFolder}
                                    onClick={() => void chooseFolder()}
                                >
                                    <FolderOpen size={16} aria-hidden="true" />
                                </button>
                            </div>
                        </div>
                        <div className="actions">
                            <button
                                className="button primary"
                                type="submit"
                                disabled={busy || picking}
                            >
                                {t.save}
                            </button>
                        </div>
                    </form>
                </Modal>
            )}
            {removing && (
                <Modal
                    open
                    title={t.removeProject}
                    closeLabel={t.close}
                    setOpen={(open) => {
                        if (!open && !busy) {
                            setRemoving(undefined);
                        }
                    }}
                >
                    <div className="stack mt-4">
                        <p>{removing.name}</p>
                        <p>{t.confirmRemoveProject}</p>
                        <div className="actions">
                            <button
                                type="button"
                                className="button"
                                disabled={busy}
                                onClick={() => setRemoving(undefined)}
                            >
                                {t.cancel}
                            </button>
                            <button
                                type="button"
                                className="button danger"
                                disabled={busy}
                                onClick={async () => {
                                    if (await act({ type: "remove_project", id: removing.id })) {
                                        setRemoving(undefined);
                                    }
                                }}
                            >
                                {t.removeProject}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}
            {pickerError && (
                <ErrorDialog t={t} close={() => setPickerError("")}>
                    {pickerError}
                </ErrorDialog>
            )}
        </section>
    );
}
