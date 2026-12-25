import { useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Textarea } from "@/components/shadcn/textarea";

import type { SubagentOptions } from "../../app/subagents";
import { Modal } from "../../components/ui/Modal";
import type { Messages } from "../../i18n";
import { PermissionPicker } from "./PermissionPicker";
import { TemplateFields } from "./TemplateFields";

export function AssignmentEditor({
    title,
    initial,
    project,
    tools,
    agent,
    busy,
    t,
    save,
    close,
}: {
    title: string;
    initial: SubagentOptions;
    project: boolean;
    tools: Record<string, string[]>;
    agent: string;
    busy: boolean;
    t: Messages;
    save: (options: SubagentOptions) => Promise<boolean>;
    close: () => void;
}) {
    const [settings, setSettings] = useState(initial.settings ?? {});
    const [supplement, setSupplement] = useState(initial.supplement);
    const [permissions, setPermissions] = useState(initial.permissions);

    return (
        <Modal
            open
            wide
            title={title}
            closeLabel={t.close}
            setOpen={(open) => !open && !busy && close()}
        >
            <form
                className="stack mt-4"
                onSubmit={async (event) => {
                    event.preventDefault();
                    if (
                        await save({
                            supplement,
                            permissions,
                            ...(Object.keys(settings).length ? { settings } : {}),
                        })
                    ) {
                        close();
                    }
                }}
            >
                {project && (
                    <label className="field">
                        {t.subagentSupplement}
                        <Textarea
                            rows={5}
                            value={supplement}
                            onChange={(event) => setSupplement(event.target.value)}
                        />
                    </label>
                )}
                <details>
                    <summary>{t.subagentAgentSettings}</summary>
                    <TemplateFields agent={agent} value={settings} change={setSettings} t={t} />
                </details>
                <PermissionPicker {...{ agent, permissions, setPermissions, tools, t, busy }} />
                {agent === "oh_my_pi" && <p className="muted">{t.subagentOmpPermissions}</p>}
                {Object.keys(tools).length === 0 && (
                    <p className="muted">{t.subagentPermissionsUnsupported}</p>
                )}
                <div className="actions">
                    <Button
                        variant="default"
                        disabled={busy || permissions?.length === 0}
                        type="submit"
                    >
                        {t.save}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
