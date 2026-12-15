import { useState } from "react";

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
                <Input
                    type="checkbox"
                    checked={permissions === null}
                    onChange={(event) => setPermissions(event.target.checked ? null : [])}
                />
                {t.subagentInherit}
            </label>
            <div className="table-frame subagent-tool-table">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col">{t.subagentToolGroup}</TableHead>
                            <TableHead scope="col">{t.subagentToolNames}</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {choices.map(([id, title]) => (
                            <TableRow key={id}>
                                <TableHead scope="row">{title}</TableHead>
                                <TableCell>
                                    <div className="flex flex-wrap gap-3">
                                        {tools[id].map((tool) => (
                                            <label className="flex items-center gap-2" key={tool}>
                                                <Input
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
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>
            <div className="flex flex-wrap gap-2">
                {selected.map((tool) => (
                    <Button
                        key={tool}
                        className="button mono"
                        type="button"
                        onClick={() => toggle([tool], false)}
                    >
                        {tool} ×
                    </Button>
                ))}
            </div>
            <div className="subagent-tool-add">
                <Input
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
                <Button
                    variant="outline"
                    type="button"
                    disabled={!validTool.test(name) || selected.includes(name)}
                    onClick={addTool}
                >
                    {t.subagentToolAdd}
                </Button>
            </div>
        </fieldset>
    );
}
