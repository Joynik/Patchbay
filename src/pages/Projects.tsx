import { FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { type Action, pickProjectFolder, type Project, type Snapshot } from "../app/api";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { Modal } from "../components/ui/Modal";
import type { Messages } from "../i18n";
import { backendError, inputError } from "../i18n/errors";
import { ProjectServers } from "./projects/ProjectServers";

export function Projects({
    data,
    t,
    busy,
    act,
    initialProject,
}: {
    data: Snapshot;
    t: Messages;
    busy: boolean;
    act: (action: Action) => Promise<boolean>;
    initialProject?: string;
}) {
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
                                <th scope="col">{t.projectFolder}</th>
                                <th scope="col">
                                    <span className="sr-only">{t.actions}</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.projects.map((item) => (
                                <tr key={item.id}>
                                    <th scope="row">
                                        <button
                                            type="button"
                                            className="project-link"
                                            onClick={() => setSelected(item.id)}
                                        >
                                            {item.name}
                                        </button>
                                    </th>
                                    <td className="path">{item.folder}</td>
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
