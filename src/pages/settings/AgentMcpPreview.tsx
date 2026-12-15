import { Eye } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/shadcn/button";

import { type Agent, type AgentMcpSection, readAgentMcpSections } from "../../app/api";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { backendError } from "../../i18n/errors";

type Preview = { sections: AgentMcpSection[] } | { error: string };

export function AgentMcpPreview({
    agent,
    busy,
    locale,
    t,
}: {
    agent: Agent;
    busy: boolean;
    locale: string;
    t: Messages;
}) {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [preview, setPreview] = useState<Preview>();
    const title = `${t.previewAgentMcp} · ${agent.name}`;

    async function show() {
        setPreview(undefined);
        setLoading(true);
        setOpen(true);
        try {
            setPreview({ sections: await readAgentMcpSections(agent.id) });
        } catch (error) {
            setPreview({ error: String(error) });
        } finally {
            setLoading(false);
        }
    }

    return (
        <>
            <HoverTooltip content={t.previewAgentMcp}>
                <Button
                    type="button"
                    variant="ghost"
                    aria-label={title}
                    aria-haspopup="dialog"
                    disabled={busy || loading || !agent.folder}
                    onClick={() => void show()}
                >
                    <Eye size={15} aria-hidden="true" />
                </Button>
            </HoverTooltip>
            <Modal open={open} setOpen={setOpen} title={title} closeLabel={t.close} wide>
                <div className="stack mt-4" aria-busy={loading}>
                    {!preview ? (
                        <output className="muted">{t.loading}</output>
                    ) : "error" in preview ? (
                        <p role="alert">{backendError(preview.error, t, locale)}</p>
                    ) : preview.sections.length === 0 ? (
                        <p className="muted">{t.noAgentMcp}</p>
                    ) : (
                        preview.sections.map(({ path, entries }) => (
                            <section className="stack" key={path}>
                                <h3 className="path" title={path}>
                                    {path.split(/[\\/]/).at(-1)}
                                </h3>
                                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- make the scrollable preview keyboard accessible. */}
                                <pre className="agent-mcp-preview mono" tabIndex={0}>
                                    {JSON.stringify(entries, null, 2)}
                                </pre>
                            </section>
                        ))
                    )}
                </div>
            </Modal>
        </>
    );
}
