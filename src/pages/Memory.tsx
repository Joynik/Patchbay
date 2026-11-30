import { useEffect, useMemo, useState } from "react";

import type { Snapshot } from "../app/api";
import {
    listMemory,
    type MemoryEntry,
    readMemory,
    type RuleDocument,
    saveMemory,
} from "../app/resources";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import { Select } from "../components/ui/Select";
import type { Messages } from "../i18n";
import { backendError } from "../i18n/errors";
import { AgentTabs } from "./resources/AgentTabs";

const supported = new Set(["claude_code", "codex", "hermes", "oh_my_pi"]);

export function Memory({ data, t }: { data: Snapshot; t: Messages }) {
    const agents = useMemo(
        () =>
            data.agents.filter((agent) => agent.enabled && agent.folder && supported.has(agent.id)),
        [data.agents],
    );
    return (
        <AgentTabs agents={agents} preserveDrafts t={t}>
            {(agent) => <MemoryPanel agent={agent.id} locale={data.locale} t={t} />}
        </AgentTabs>
    );
}

function MemoryPanel({ agent, locale, t }: { agent: string; locale: string; t: Messages }) {
    const [entries, setEntries] = useState<MemoryEntry[]>();
    const [entry, setEntry] = useState<MemoryEntry>();
    const [document, setDocument] = useState<RuleDocument>();
    const [draft, setDraft] = useState<string>();
    const [diskText, setDiskText] = useState<string>();
    const [pending, setPending] = useState(true);
    const [error, setError] = useState("");

    async function load(id?: string) {
        try {
            const files = await listMemory(agent);
            const selected = files.find((file) => file.id === id) ?? files[0];
            const next = selected && (await readMemory(agent, selected.id));
            setEntries(files);
            setEntry(selected);
            setDocument(next);
            setDraft(undefined);
            setDiskText(undefined);
        } catch (cause) {
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    useEffect(() => {
        let current = true;
        void (async () => {
            const files = await listMemory(agent);
            const selected = files[0];
            const next = selected && (await readMemory(agent, selected.id));
            if (current) {
                setEntries(files);
                setEntry(selected);
                setDocument(next);
            }
        })()
            .catch((cause: unknown) => {
                if (current) {
                    setError(String(cause));
                }
            })
            .finally(() => {
                if (current) {
                    setPending(false);
                }
            });
        return () => {
            current = false;
        };
    }, [agent]);

    function reload(id?: string) {
        if (draft === undefined || draft === document?.text || window.confirm(t.resourceDiscard)) {
            setPending(true);
            void load(id);
        }
    }

    async function save() {
        if (!entry?.editable || !document || draft === undefined || pending) {
            return;
        }
        setPending(true);
        try {
            setDocument(await saveMemory(agent, entry.id, document.revision, draft));
            setDraft(undefined);
            setDiskText(undefined);
        } catch (cause) {
            const message = String(cause);
            setError(message);
            if (/configuration changed/i.test(message)) {
                const current = await readMemory(agent, entry.id).catch(() => undefined);
                setDiskText(current?.text ?? undefined);
            }
        } finally {
            setPending(false);
        }
    }

    const options = useMemo(
        () => (entries ?? []).map(({ id, display_path }): [string, string] => [id, display_path]),
        [entries],
    );

    return (
        <section className="stack">
            <div className="flex flex-wrap items-center justify-between gap-2">
                {entry && (
                    <div className="field min-w-0">
                        <label id={`memory-label-${agent}`} htmlFor={`memory-file-${agent}`}>
                            {t.memoryFile}
                        </label>
                        <Select
                            id={`memory-file-${agent}`}
                            labelledBy={`memory-label-${agent}`}
                            disabled={pending}
                            value={entry.id}
                            options={options}
                            onChange={reload}
                        />
                    </div>
                )}
                <button
                    className="button"
                    type="button"
                    disabled={pending}
                    onClick={() => reload(entry?.id)}
                >
                    {t.refresh}
                </button>
            </div>
            {pending && !entries && <p className="muted">{t.loading}</p>}
            {entries?.length === 0 && <p className="muted">{t.memoryEmpty}</p>}
            {document && document.text !== null && (
                <form
                    className="stack"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void save();
                    }}
                >
                    <label className="field">
                        {t.memory} (Markdown)
                        <textarea
                            className="resource-editor"
                            spellCheck={false}
                            value={draft ?? document.text}
                            readOnly={draft === undefined || pending}
                            onChange={(event) => setDraft(event.target.value)}
                        />
                    </label>
                    {draft !== undefined && diskText !== undefined && (
                        <label className="field">
                            {t.memoryOnDisk}
                            <textarea className="resource-editor" value={diskText} readOnly />
                        </label>
                    )}
                    <div className="actions">
                        {draft !== undefined ? (
                            <>
                                <button
                                    className="button"
                                    type="button"
                                    disabled={pending}
                                    onClick={() => {
                                        if (
                                            draft === document.text ||
                                            window.confirm(t.resourceDiscard)
                                        ) {
                                            if (diskText !== undefined) {
                                                setPending(true);
                                                void load(entry?.id);
                                            } else {
                                                setDraft(undefined);
                                            }
                                        }
                                    }}
                                >
                                    {t.cancel}
                                </button>
                                <button
                                    className="button primary"
                                    type="submit"
                                    disabled={
                                        pending || diskText !== undefined || draft === document.text
                                    }
                                >
                                    {t.save}
                                </button>
                            </>
                        ) : (
                            entry?.editable && (
                                <button
                                    className="button"
                                    type="button"
                                    disabled={pending}
                                    onClick={() => setDraft(document.text ?? "")}
                                >
                                    {t.memoryEdit}
                                </button>
                            )
                        )}
                    </div>
                </form>
            )}
            {error && (
                <ErrorDialog t={t} close={() => setError("")}>
                    {backendError(error, t, locale)}
                </ErrorDialog>
            )}
        </section>
    );
}
