import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import type { Agent } from "../../app/api";
import { AgentIcon } from "../../components/ui/AgentIcon";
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
    if (!groups.size) {
        return null;
    }
    return (
        <details className="hidden-discoveries">
            <summary>
                {t.hiddenDiscoveries} · {groups.size}
            </summary>
            <div className="table-frame">
                <table className="discovered-table">
                    <thead>
                        <tr>
                            <th scope="col">{t.name}</th>
                            <th scope="col">{t.agents}</th>
                            <th scope="col">
                                <span className="sr-only">{t.actions}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {Array.from(groups, ([key, agents]) => (
                            <tr key={key}>
                                <th scope="row">{key}</th>
                                <td>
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
                                </td>
                                <td aria-label={t.actions}>
                                    <div className="flex justify-end">
                                        <HoverTooltip content={t.restoreDiscovery}>
                                            <button
                                                type="button"
                                                className="icon-button"
                                                aria-label={`${t.restoreDiscovery} · ${key}`}
                                                disabled={busy}
                                                onClick={() => restore(key, agents)}
                                            >
                                                <Eye size={15} aria-hidden="true" />
                                            </button>
                                        </HoverTooltip>
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </details>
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
    const Icon = selection.hidden ? EyeOff : Eye;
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
                            <input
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
                    <button type="button" className="button" disabled={busy} onClick={cancel}>
                        {t.cancel}
                    </button>
                    <button
                        type="button"
                        className="button primary"
                        disabled={busy || selected.length === 0}
                        onClick={() => void submit(selected)}
                    >
                        <Icon size={15} aria-hidden="true" />
                        {label}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
