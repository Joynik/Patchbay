import { useState } from "react";

import type { Messages } from "../../i18n";

export function PermissionPicker({
    permissions,
    setPermissions,
    tools,
    t,
    busy,
}: {
    permissions: string[] | null;
    setPermissions: (permissions: string[] | null) => void;
    tools: Record<string, string[]>;
    t: Messages;
    busy: boolean;
}) {
    const [query, setQuery] = useState("");
    const selected = permissions ?? [];
    const supportsPermissions = Object.keys(tools).length > 0;
    const choices = [
        { id: "read", name: t.subagentRead, description: t.subagentReadHint },
        { id: "search", name: t.subagentSearch, description: t.subagentSearchHint },
        { id: "edit", name: t.subagentEdit, description: t.subagentEditHint },
        { id: "shell", name: t.subagentShell, description: t.subagentShellHint },
        { id: "git", name: "Git", description: t.subagentGitHint },
    ].filter(({ id }) => Object.hasOwn(tools, id));

    return (
        <fieldset className="stack" disabled={busy || !supportsPermissions}>
            <legend>{t.subagentPermissions}</legend>
            <label className="flex items-center gap-2">
                <input
                    type="checkbox"
                    checked={permissions === null}
                    onChange={(event) => setPermissions(event.target.checked ? null : [])}
                />
                {t.subagentInherit}
            </label>
            <div className="flex flex-wrap gap-2">
                {choices
                    .filter(({ id }) => selected.includes(id))
                    .map(({ id, name }) => (
                        <button
                            key={id}
                            className="button"
                            type="button"
                            onClick={() => setPermissions(selected.filter((value) => value !== id))}
                        >
                            {name} ×
                        </button>
                    ))}
            </div>
            <input
                type="search"
                aria-label={t.subagentPermissions}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
            />
            {choices
                .filter(({ id, name, description }) =>
                    `${name} ${description} ${tools[id].join(" ")}`
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                )
                .map(({ id, name, description }) => (
                    <label key={id} aria-label={name} className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={selected.includes(id)}
                            onChange={(event) =>
                                setPermissions(
                                    event.target.checked
                                        ? [...selected, id]
                                        : selected.filter((value) => value !== id),
                                )
                            }
                        />
                        <span>
                            <strong>{name}</strong>
                            <br />
                            <span className="muted">
                                {description} <code>{tools[id].join(", ")}</code>
                            </span>
                        </span>
                    </label>
                ))}
        </fieldset>
    );
}
