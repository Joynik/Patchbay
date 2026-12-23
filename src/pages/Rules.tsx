import { FileText, RefreshCw, Save } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Textarea } from "@/components/shadcn/textarea";

import type { Project, Snapshot } from "../app/api";
import { readRules, type RuleDocument, type RuleDrafts, saveRules } from "../app/resources";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import type { Messages } from "../i18n";
import { backendError } from "../i18n/errors";
import { AgentTabs } from "./resources/AgentTabs";

export function Rules({
    data,
    t,
    project,
    drafts,
}: {
    data: Snapshot;
    t: Messages;
    project?: Project;
    drafts: RuleDrafts;
}) {
    const agents = useMemo(
        () => data.agents.filter((agent) => agent.enabled && agent.folder && agent.rules_file),
        [data.agents],
    );
    if (project) {
        const scope = JSON.stringify(["project", project.id, project.folder]);
        return (
            <RuleEditor
                key={scope}
                scope={scope}
                drafts={drafts}
                agent={null}
                locale={data.locale}
                t={t}
                project={project.id}
            />
        );
    }
    return (
        <AgentTabs agents={agents} preserveDrafts t={t}>
            {(agent) => {
                const scope = JSON.stringify(["agent", agent.id, agent.folder, agent.rules_file]);
                return (
                    <RuleEditor
                        key={scope}
                        scope={scope}
                        drafts={drafts}
                        agent={agent.id}
                        locale={data.locale}
                        t={t}
                    />
                );
            }}
        </AgentTabs>
    );
}

function RuleEditor({
    scope,
    drafts,
    agent,
    locale,
    t,
    project,
}: {
    scope: string;
    drafts: RuleDrafts;
    agent: string | null;
    locale: string;
    t: Messages;
    project?: string;
}) {
    const editorId = useId();
    // Keep the original revision with the draft so external edits still cause a conflict.
    const [draft] = useState(() => drafts.get(scope));
    const [document, setDocument] = useState<RuleDocument | undefined>(draft?.document);
    const [text, setText] = useState(draft?.text ?? "");
    const [pending, setPending] = useState(Boolean(draft?.saving));
    const [error, setError] = useState("");
    useEffect(() => {
        if (draft && !draft.saving) {
            return undefined;
        }
        let current = true;
        // A remounted editor must observe the same save, including formatting and revision.
        const request = draft?.saving ?? readRules(agent, project);
        void request
            .then((result) => {
                if (current) {
                    setDocument(result);
                    setText(result.text ?? "");
                }
                return result;
            })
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
    }, [agent, project, draft]);

    function edit(next: string) {
        if (!document) {
            return;
        }
        setText(next);
        if (next === (document.text ?? "")) {
            drafts.delete(scope);
        } else {
            drafts.set(scope, { document, text: next });
        }
    }

    async function refresh() {
        const original = drafts.get(scope);
        setPending(true);
        try {
            const result = await readRules(agent, project);
            if (drafts.get(scope) === original) {
                drafts.delete(scope);
            }
            setDocument(result);
            setText(result.text ?? "");
        } catch (cause) {
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    async function save(skipFormat = false) {
        if (!document || pending) {
            return;
        }
        const saving = saveRules(agent, document.revision, text, project, skipFormat);
        drafts.set(scope, { document, text, saving });
        setPending(true);
        try {
            setError("");
            const result = await saving;
            if (drafts.get(scope)?.saving === saving) {
                drafts.delete(scope);
            }
            setDocument(result);
            setText(result.text ?? "");
        } catch (cause) {
            if (drafts.get(scope)?.saving === saving) {
                drafts.set(scope, { document, text });
            }
            setError(String(cause));
        } finally {
            setPending(false);
        }
    }

    const fallback = /rumdl is not installed/i.test(error) ? (
        <Button type="button" variant="default" disabled={pending} onClick={() => void save(true)}>
            {t.saveUnformatted}
        </Button>
    ) : undefined;

    return (
        <section className="stack rule-workspace">
            <div className="flex flex-wrap items-center justify-between gap-2">
                {project ? (
                    <label htmlFor={editorId}>{t.rulesMarkdown}</label>
                ) : (
                    <code className="source-path">
                        <FileText size={16} aria-hidden />
                        {document?.display_path}
                    </code>
                )}
                <Button
                    variant="outline"
                    type="button"
                    disabled={pending}
                    onClick={() => {
                        if (
                            !document ||
                            text === (document.text ?? "") ||
                            window.confirm(t.resourceDiscard)
                        ) {
                            void refresh();
                        }
                    }}
                >
                    <RefreshCw size={15} aria-hidden /> {t.refresh}
                </Button>
            </div>
            {document && (
                <form
                    className="stack"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void save();
                    }}
                >
                    {document.text === null && <p className="muted">{t.rulesCreate}</p>}
                    <div className="field">
                        {!project && <label htmlFor={editorId}>{t.rulesMarkdown}</label>}
                        <Textarea
                            id={editorId}
                            className="resource-editor"
                            value={text}
                            onChange={(event) => edit(event.target.value)}
                            spellCheck={false}
                            disabled={pending}
                        />
                    </div>
                    <div className="actions">
                        <Button
                            variant="default"
                            disabled={pending || text === document.text}
                            type="submit"
                        >
                            <Save size={15} aria-hidden /> {t.save}
                        </Button>
                    </div>
                </form>
            )}
            {error && (
                <ErrorDialog t={t} close={() => setError("")}>
                    {backendError(error, t, locale)}
                    {fallback}
                </ErrorDialog>
            )}
        </section>
    );
}
