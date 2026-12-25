import { FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/shadcn/table";
import { EmptyState } from "@/components/ui/EmptyState";
import { formText } from "@/lib/utils";

import {
    type Action,
    pickProjectFolder,
    type Project,
    type ProjectHook,
    type Snapshot,
} from "../app/api";
import type { RuleDrafts } from "../app/resources";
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
    drafts,
    initialProject,
    onHooksChange,
}: {
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
    drafts: RuleDrafts;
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
    const [release, setRelease] = useState<{ label: string; action: Action }>();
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
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setEditingHooks(true)}
                            >
                                <Pencil size={16} aria-hidden="true" /> {t.hooksEditProject}
                            </Button>
                        </div>
                        <div className="table-frame">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead scope="col">{t.hooksEvent}</TableHead>
                                        <TableHead scope="col">{t.agents}</TableHead>
                                        <TableHead scope="col">{t.enabled}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {(data.hook_counts?.projects[project.id] ?? []).map((hook) => (
                                        <TableRow key={`${hook.agent}:${hook.id}`}>
                                            <TableHead scope="row">{hookLabel(hook)}</TableHead>
                                            <TableCell>
                                                <span className="flex items-center gap-2">
                                                    <AgentIcon id={hook.agent} />
                                                    {data.agents.find(({ id }) => id === hook.agent)
                                                        ?.name ?? hook.agent}
                                                </span>
                                            </TableCell>
                                            <TableCell>
                                                {hook.unavailable ? (
                                                    <Button
                                                        variant="outline"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            setRelease({
                                                                label: `${hook.agent} · ${hookLabel(hook)}`,
                                                                action: {
                                                                    type: "release_project_hook",
                                                                    project: project.id,
                                                                    agent: hook.agent,
                                                                    id: hook.id,
                                                                },
                                                            })
                                                        }
                                                    >
                                                        {t.release}
                                                    </Button>
                                                ) : hook.applied ? (
                                                    t.enabled
                                                ) : hook.enabled ? (
                                                    t.errorConfigPending
                                                ) : (
                                                    t.disabled
                                                )}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                    {!data.hook_counts?.projects[project.id]?.length && (
                                        <TableRow>
                                            <TableCell colSpan={3}>
                                                {data.hook_counts ? t.hooksEmpty : "—"}
                                            </TableCell>
                                        </TableRow>
                                    )}
                                </TableBody>
                            </Table>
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
                <section className="stack mt-6" aria-label={t.projectRules}>
                    <h3 className="section-heading">{t.projectRules}</h3>
                    <Rules drafts={drafts} data={data} t={t} project={project} />
                </section>
                {data.sections.subagents && (
                    <section className="stack mt-6" aria-label={t.projectLocalSubagents}>
                        <h3 className="section-heading">{t.projectLocalSubagents}</h3>
                        {data.subagents?.entries.flatMap(({ definition, assignments }) =>
                            assignments
                                .filter(
                                    ({ target, conflict }) =>
                                        target.project === project.id && conflict,
                                )
                                .map(({ target }) => {
                                    const label = `${target.agent} · ${definition.id}`;
                                    return (
                                        <Button
                                            key={label}
                                            variant="outline"
                                            disabled={busy}
                                            onClick={() =>
                                                setRelease({
                                                    label,
                                                    action: {
                                                        type: "subagents",
                                                        action: {
                                                            type: "release",
                                                            id: definition.id,
                                                            target,
                                                        },
                                                    },
                                                })
                                            }
                                        >
                                            {t.release} · {label}
                                        </Button>
                                    );
                                }),
                        )}
                        <SubagentTable project={project.id} {...{ data, t, busy, act }} />
                    </section>
                )}
                {release && (
                    <Modal
                        open
                        title={t.release}
                        closeLabel={t.close}
                        setOpen={(open) => {
                            if (!open) {
                                setRelease(undefined);
                            }
                        }}
                    >
                        <div className="stack mt-4">
                            <p>
                                {project.name} · {release.label}
                            </p>
                            <p>{t.confirmResourceRelease}</p>
                            <div className="actions">
                                <Button
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => setRelease(undefined)}
                                >
                                    {t.cancel}
                                </Button>
                                <Button
                                    disabled={busy}
                                    onClick={async () => {
                                        if (await act(release.action)) {
                                            setRelease(undefined);
                                        }
                                    }}
                                >
                                    {t.release}
                                </Button>
                            </div>
                        </div>
                    </Modal>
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
                <Button type="button" variant="default" disabled={busy} onClick={() => edit(null)}>
                    <Plus size={16} aria-hidden="true" /> {t.addProject}
                </Button>
            </div>
            {data.projects.length === 0 ? (
                <EmptyState message={t.noProjects} />
            ) : (
                <div className="table-frame">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead scope="col">{t.name}</TableHead>
                                <TableHead scope="col">{t.projectLocalServers}</TableHead>
                                {data.sections.hooks && (
                                    <TableHead scope="col">{t.projectLocalHooks}</TableHead>
                                )}
                                {data.sections.subagents && (
                                    <TableHead scope="col">{t.projectLocalSubagents}</TableHead>
                                )}
                                <TableHead scope="col">
                                    <span className="sr-only">{t.actions}</span>
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {data.projects.map((item) => (
                                <TableRow key={item.id}>
                                    <TableHead scope="row" aria-label={item.name}>
                                        <HoverTooltip content={item.folder}>
                                            <Button
                                                type="button"
                                                className="project-link"
                                                onClick={() => setSelected(item.id)}
                                            >
                                                <FolderOpen size={17} aria-hidden />
                                                {item.name}
                                            </Button>
                                        </HoverTooltip>
                                    </TableHead>
                                    <TableCell>
                                        {localServerNames(item, data.servers) || t.noLocalServers}
                                    </TableCell>
                                    {data.sections.hooks && (
                                        <TableCell>
                                            {[
                                                ...new Set(
                                                    data.hook_counts?.projects[item.id]
                                                        ?.filter((hook) => hook.applied)
                                                        .map(hookLabel),
                                                ),
                                            ].join(", ") || t.noLocalServers}
                                        </TableCell>
                                    )}
                                    {data.sections.subagents && (
                                        <TableCell>
                                            {data.subagents?.entries
                                                .filter((entry) =>
                                                    entry.assignments.some(
                                                        ({ target, active }) =>
                                                            active && target.project === item.id,
                                                    ),
                                                )
                                                .map(({ definition }) => definition.name)
                                                .join(", ") || t.noLocalServers}
                                        </TableCell>
                                    )}
                                    <TableCell>
                                        <div className="flex justify-end gap-1">
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                disabled={busy}
                                                title={t.editProject}
                                                aria-label={`${t.editProject} · ${item.name}`}
                                                onClick={() => edit(item)}
                                            >
                                                <Pencil size={15} aria-hidden="true" />
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                disabled={busy}
                                                title={t.removeProject}
                                                aria-label={`${t.removeProject} · ${item.name}`}
                                                onClick={() => setRemoving(item)}
                                            >
                                                <Trash2 size={15} aria-hidden="true" />
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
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
                                    name: formText(fields, "name"),
                                    folder: formText(fields, "folder"),
                                })
                            ) {
                                setEditing(undefined);
                            }
                        }}
                    >
                        <label className="field">
                            {t.name}
                            <Input
                                name="name"
                                defaultValue={editing?.name}
                                required
                                disabled={busy}
                            />
                        </label>
                        <div className="field">
                            <label htmlFor={folderId}>{t.projectFolder}</label>
                            <div className="field-with-action">
                                <Input
                                    id={folderId}
                                    name="folder"
                                    value={folder}
                                    onChange={(event) => setFolder(event.target.value)}
                                    required
                                    disabled={busy || picking}
                                />
                                <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={busy || picking}
                                    title={t.chooseProjectFolder}
                                    aria-label={t.chooseProjectFolder}
                                    onClick={() => void chooseFolder()}
                                >
                                    <FolderOpen size={16} aria-hidden="true" />
                                </Button>
                            </div>
                        </div>
                        <div className="actions">
                            <Button variant="default" type="submit" disabled={busy || picking}>
                                {t.save}
                            </Button>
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
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => setRemoving(undefined)}
                            >
                                {t.cancel}
                            </Button>
                            <Button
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
                            </Button>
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
