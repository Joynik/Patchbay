import { EyeOff, Undo2 } from "lucide-react";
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

import type { Agent } from "../../app/api";
import { AgentIcon } from "../../components/ui/AgentIcon";
import { HiddenItems } from "../../components/ui/HiddenItems";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";

export type DiscoveryVisibility = { key: string; candidates: Agent[]; hidden: boolean };

export function HiddenDiscoveries({
    groups,
    busy,
    t,
    restore,
}: {
    groups: Map<string, Agent[]>;
    busy: boolean;
    t: Messages;
    restore: (key: string, agents: Agent[]) => void;
}) {
    return (
        <HiddenItems label={t.hiddenDiscoveries} count={groups.size}>
            <div className="table-frame">
                <Table className="discovered-table">
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col">{t.name}</TableHead>
                            <TableHead scope="col">{t.agents}</TableHead>
                            <TableHead scope="col">
                                <span className="sr-only">{t.actions}</span>
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {Array.from(groups, ([key, agents]) => (
                            <TableRow key={key}>
                                <TableHead scope="row">{key}</TableHead>
                                <TableCell>
                                    <ul className="discovery-agents">
                                        {agents.map((agent) => (
                                            <HoverTooltip key={agent.id} content={agent.name}>
                                                <li>
                                                    <AgentIcon id={agent.id} />
                                                    <span className="sr-only">{agent.name}</span>
                                                </li>
                                            </HoverTooltip>
                                        ))}
                                    </ul>
                                </TableCell>
                                <TableCell aria-label={t.actions}>
                                    <div className="flex justify-end">
                                        <HoverTooltip content={t.restoreDiscovery}>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                aria-label={`${t.restoreDiscovery} · ${key}`}
                                                disabled={busy}
                                                onClick={() => restore(key, agents)}
                                            >
                                                <Undo2 size={15} aria-hidden="true" />
                                            </Button>
                                        </HoverTooltip>
                                    </div>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>
        </HiddenItems>
    );
}

export function VisibilityDialog({
    selection,
    busy,
    t,
    cancel,
    submit,
}: {
    selection: DiscoveryVisibility;
    busy: boolean;
    t: Messages;
    cancel: () => void;
    submit: (agents: string[]) => Promise<void>;
}) {
    const [selected, setSelected] = useState(() => selection.candidates.map(({ id }) => id));
    const label = selection.hidden ? t.hideDiscovery : t.restoreDiscovery;
    const Icon = selection.hidden ? EyeOff : Undo2;
    return (
        <Modal
            open
            title={`${label} · ${selection.key}`}
            closeLabel={t.close}
            setOpen={(open) => {
                if (!open && !busy) {
                    cancel();
                }
            }}
        >
            <div className="stack mt-4">
                <fieldset className="stack">
                    <legend>{t.selectDiscoveryAgents}</legend>
                    {selection.candidates.map(({ id, name }) => (
                        <label key={id} className="flex items-center gap-2">
                            <Input
                                type="checkbox"
                                checked={selected.includes(id)}
                                disabled={busy}
                                onChange={(event) => {
                                    const checked = event.target.checked;
                                    setSelected((ids) =>
                                        checked
                                            ? [...ids, id]
                                            : ids.filter((agent) => agent !== id),
                                    );
                                }}
                            />
                            {name}
                        </label>
                    ))}
                </fieldset>
                <div className="actions">
                    <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                        {t.cancel}
                    </Button>
                    <Button
                        type="button"
                        variant="default"
                        disabled={busy || selected.length === 0}
                        onClick={() => void submit(selected)}
                    >
                        <Icon size={15} aria-hidden="true" />
                        {label}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
