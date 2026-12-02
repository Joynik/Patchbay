import { useState } from "react";

import toolMappings from "../../../src-tauri/resources/subagent-tools.json";
import type { Messages } from "../../i18n";

const exactTool = "tool:";
const validTool = /^[A-Za-z0-9_.:/-]{1,128}$/;
const canonicalNames = new Set(Object.values(toolMappings.groups).flatMap(Object.keys));
const aliases = new Map(
    Object.values(toolMappings.groups).flatMap((group) =>
        Object.entries(group).flatMap(([name, native]) =>
            Object.values(native).map((alias) => [alias, name] as const),
        ),
    ),
);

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
    const [input, setInput] = useState("");
    const selected = [
        ...new Set(
            (permissions ?? []).flatMap((permission) =>
                permission.startsWith(exactTool)
                    ? [permission.slice(exactTool.length)]
                    : (tools[permission] ?? []),
            ),
        ),
    ];
    const choices = [
        ["read", t.subagentRead],
        ["search", t.subagentSearch],
        ["edit", t.subagentEdit],
        ["shell", t.subagentShell],
        ["git", "Git"],
        ["skill", "Skill"],
    ].filter(([id]) => tools[id]?.length);
    const typed = input.trim();
    const name = canonicalNames.has(typed) ? typed : (aliases.get(typed) ?? typed);

    function toggle(names: string[], checked: boolean) {
        const next = checked
            ? [...new Set([...selected, ...names])]
            : selected.filter((tool) => !names.includes(tool));
        setPermissions(next.map((tool) => exactTool + tool));
    }

    function addTool() {
        if (validTool.test(name) && !selected.includes(name)) {
            toggle([name], true);
            setInput("");
        }
    }

    return (
        <fieldset className="stack" disabled={busy || choices.length === 0}>
            <legend>{t.subagentPermissions}</legend>
            <label className="flex items-center gap-2">
                <input
                    type="checkbox"
                    checked={permissions === null}
                    onChange={(event) => setPermissions(event.target.checked ? null : [])}
                />
                {t.subagentInherit}
            </label>
            <div className="table-frame subagent-tool-table">
                <table>
                    <thead>
                        <tr>
                            <th scope="col">{t.subagentToolGroup}</th>
                            <th scope="col">{t.subagentToolNames}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {choices.map(([id, title]) => (
                            <tr key={id}>
                                <th scope="row">{title}</th>
                                <td>
                                    <div className="flex flex-wrap gap-3">
                                        {tools[id].map((tool) => (
                                            <label className="flex items-center gap-2" key={tool}>
                                                <input
                                                    type="checkbox"
                                                    checked={selected.includes(tool)}
                                                    onChange={(event) =>
                                                        toggle([tool], event.target.checked)
                                                    }
                                                />
                                                <code>{tool}</code>
                                            </label>
                                        ))}
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="flex flex-wrap gap-2">
                {selected.map((tool) => (
                    <button
                        key={tool}
                        className="button mono"
                        type="button"
                        onClick={() => toggle([tool], false)}
                    >
                        {tool} ×
                    </button>
                ))}
            </div>
            <div className="subagent-tool-add">
                <input
                    aria-label={t.subagentToolName}
                    placeholder={t.subagentToolName}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            addTool();
                        }
                    }}
                />
                <button
                    className="button"
                    type="button"
                    disabled={!validTool.test(name) || selected.includes(name)}
                    onClick={addTool}
                >
                    {t.subagentToolAdd}
                </button>
            </div>
        </fieldset>
    );
}
