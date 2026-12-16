import { FileText, RefreshCw, Save } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Textarea } from "@/components/shadcn/textarea";

import type { Snapshot } from "../app/api";
import { readRules, type RuleDocument, saveRules } from "../app/resources";
import { ErrorDialog } from "../components/ui/ErrorDialog";
import type { Messages } from "../i18n";
import { backendError } from "../i18n/errors";
import { AgentTabs } from "./resources/AgentTabs";

export function Rules({ data, t, project }: { data: Snapshot; t: Messages; project?: string }) {
    const agents = useMemo(
        () => data.agents.filter((agent) => agent.enabled && agent.folder && agent.rules_file),
        [data.agents],
    );
    if (project) {
        return <RuleEditor agent={null} locale={data.locale} t={t} project={project} />;
    }
    return (
        <AgentTabs agents={agents} preserveDrafts t={t}>
            {(agent) => <RuleEditor agent={agent.id} locale={data.locale} t={t} />}
        </AgentTabs>
    );
}

function RuleEditor({
    agent,
    locale,
    t,
    project,
}: {
    agent: string | null;
    locale: string;
    t: Messages;
    project?: string;
}) {
    const editorId = useId();
    const [document, setDocument] = useState<RuleDocument>();
    const [text, setText] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        let current = true;
        void readRules(agent, project)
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
            });
        return () => {
            current = false;
        };
    }, [agent, project]);

    async function refresh() {
        setPending(true);
        try {
            const result = await readRules(agent, project);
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
        setPending(true);
        try {
            setError("");
            const result = await saveRules(agent, document.revision, text, project, skipFormat);
            setDocument(result);
            setText(result.text ?? "");
        } catch (cause) {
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
                            onChange={(event) => setText(event.target.value)}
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
