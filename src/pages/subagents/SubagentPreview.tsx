import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import type { Agent } from "../../app/api";
import type { SubagentDefinition } from "../../app/subagents";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { backendError } from "../../i18n/errors";
import { AgentTabs } from "../resources/AgentTabs";

function FilePreview({
    id,
    agent,
    locale,
    t,
}: {
    id: string;
    agent: string;
    locale: string;
    t: Messages;
}) {
    const [result, setResult] = useState<{ text: string } | { error: string }>();
    useEffect(() => {
        let active = true;
        async function load() {
            try {
                const text = await invoke<string>("preview_subagent", { id, agent });
                if (active) {
                    setResult({ text });
                }
            } catch (error) {
                if (active) {
                    setResult({ error: String(error) });
                }
            }
        }
        void load();
        return () => {
            active = false;
        };
    }, [id, agent]);

    if (!result) {
        return <output className="muted">{t.loading}</output>;
    }
    if ("error" in result) {
        return <p role="alert">{backendError(result.error, t, locale)}</p>;
    }
    return (
        <pre className="panel max-h-96 overflow-auto whitespace-pre-wrap break-words">
            {result.text}
        </pre>
    );
}

export function SubagentPreview({
    definition,
    agents,
    close,
    locale,
    t,
}: {
    definition: SubagentDefinition;
    agents: Agent[];
    close: () => void;
    locale: string;
    t: Messages;
}) {
    return (
        <Modal
            open
            wide
            title={definition.name}
            closeLabel={t.close}
            setOpen={(open) => !open && close()}
        >
            <div className="stack mt-4">
                <p className="path">ID · {definition.id}</p>
                <AgentTabs agents={agents} t={t}>
                    {(agent) => (
                        <FilePreview id={definition.id} agent={agent.id} locale={locale} t={t} />
                    )}
                </AgentTabs>
            </div>
        </Modal>
    );
}
