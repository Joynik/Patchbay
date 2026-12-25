import { useId, useMemo, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Textarea } from "@/components/shadcn/textarea";
import { isRecord } from "@/lib/utils";

import type { HookGroup } from "../../app/resources";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import type { Messages } from "../../i18n";

export interface Draft {
    id: string | null;
    event: string;
    group: HookGroup;
}

// Native lifecycle names. Existing hooks can carry events added by later agent versions.
const events: Record<string, string[]> = {
    pi: [
        "SessionStart",
        "SessionEnd",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "Stop",
        "PreCompact",
        "PostCompact",
    ],
    // https://developers.openai.com/codex/hooks
    codex: [
        "SessionStart",
        "SessionEnd",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
        "SubagentStart",
        "SubagentStop",
        "Stop",
        "Interrupt",
        "PreCompact",
        "PostCompact",
        "PreModelRequest",
        "PostModelRequest",
    ],
    // https://code.claude.com/docs/en/hooks
    claude_code: [
        "SessionStart",
        "SessionEnd",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "PermissionRequest",
        "Notification",
        "SubagentStart",
        "SubagentStop",
        "Stop",
        "PreCompact",
        "PostCompact",
        "ConfigChange",
        "Setup",
        "UserPromptExpansion",
        "PreSkillShellCommand",
        "PermissionDenied",
        "PostToolBatch",
        "MessageDisplay",
        "TaskCreated",
        "TaskCompleted",
        "StopFailure",
        "Interrupt",
        "TeammateIdle",
        "InstructionsLoaded",
        "CwdChanged",
        "DirectoryAdded",
        "FileChanged",
        "WorktreeCreate",
        "WorktreeRemove",
        "PreModelSwitch",
        "PostModelSwitch",
        "Elicitation",
        "ElicitationResult",
    ],
    // https://geminicli.com/docs/hooks/
    gemini: [
        "SessionStart",
        "SessionEnd",
        "BeforeAgent",
        "AfterAgent",
        "BeforeModel",
        "AfterModel",
        "BeforeToolSelection",
        "BeforeTool",
        "AfterTool",
        "PreCompress",
        "Notification",
    ],
};

function eventLabel(event: string, t: Messages) {
    switch (event) {
        case "SessionStart":
            return t.hooksSessionStart;
        case "SessionEnd":
            return t.hooksSessionEnd;
        case "PreToolUse":
        case "BeforeTool":
            return t.hooksBeforeTool;
        case "PostToolUse":
        case "AfterTool":
            return t.hooksAfterTool;
        case "UserPromptSubmit":
        case "BeforeAgent":
            return t.hooksBeforeAgent;
        case "Stop":
        case "AfterAgent":
            return t.hooksAfterAgent;
        default:
            return event;
    }
}

function singleCommand(group: HookGroup) {
    const handlers: unknown = group.hooks;
    if (!Array.isArray(handlers) || handlers.length !== 1) {
        return undefined;
    }
    const handler: unknown = handlers[0];
    return isRecord(handler) && handler.type === "command" && typeof handler.command === "string"
        ? { ...handler, command: handler.command }
        : undefined;
}

export function HookEditor({
    draft,
    agent,
    t,
    pending,
    close,
    save,
}: {
    draft: Draft;
    agent: string;
    t: Messages;
    pending: boolean;
    close: () => void;
    save: (event: string, group: HookGroup) => void;
}) {
    const id = useId();
    const [event, setEvent] = useState(draft.event || events[agent]?.[0] || "");
    const [compatibility, setCompatibility] = useState(
        draft.group.compatibility === "codex" ? "codex" : "claude",
    );
    const [matcher, setMatcher] = useState(
        typeof draft.group.matcher === "string" ? draft.group.matcher : "",
    );
    const existingCommand = singleCommand(draft.group);
    const [commandFields, setCommandFields] = useState(existingCommand);
    const [command, setCommand] = useState(existingCommand?.command ?? "");
    const [handlers, setHandlers] = useState(
        draft.group.hooks ? JSON.stringify(draft.group.hooks, null, 2) : "",
    );
    const [advanced, setAdvanced] = useState(Boolean(draft.group.hooks && !existingCommand));
    const [invalid, setInvalid] = useState(false);

    const options = useMemo(() => {
        const names = [
            ...new Set(
                [
                    ...(events[agent] ?? []).filter(
                        (name) =>
                            agent !== "pi" ||
                            compatibility !== "codex" ||
                            name !== "PostToolUseFailure",
                    ),
                    draft.event,
                ].filter(Boolean),
            ),
        ];
        return names.map<[string, string]>((name) => {
            const label = eventLabel(name, t);
            return [name, label === name ? name : `${label} (${name})`];
        });
    }, [agent, compatibility, draft.event, t]);

    const protocols = useMemo<[string, string][]>(
        () =>
            event === "PostToolUseFailure"
                ? [["claude", "Claude Code"]]
                : [
                      ["claude", "Claude Code"],
                      ["codex", "Codex"],
                  ],
        [event],
    );

    return (
        <Modal
            open
            wide
            title={draft.id ? t.hooksEdit : t.hooksAdd}
            closeLabel={t.close}
            setOpen={(open) => {
                if (!open && !pending) {
                    close();
                }
            }}
        >
            <form
                className="stack hook-editor mt-4"
                onSubmit={(submit) => {
                    submit.preventDefault();
                    try {
                        const values: unknown = advanced
                            ? JSON.parse(handlers)
                            : [{ ...commandFields, type: "command", command: command.trim() }];
                        if (
                            !Array.isArray(values) ||
                            values.length === 0 ||
                            !event ||
                            (!advanced && !command.trim())
                        ) {
                            throw new Error();
                        }
                        const group: HookGroup = { ...draft.group, hooks: values };
                        if (
                            agent === "pi" &&
                            (compatibility === "codex" || draft.group.compatibility !== undefined)
                        ) {
                            group.compatibility = compatibility;
                        }
                        if (
                            agent === "pi" &&
                            matcher.trim() &&
                            matcher.trim() !== "*" &&
                            event !== "UserPromptSubmit" &&
                            event !== "Stop"
                        ) {
                            RegExp(matcher.trim());
                        }
                        if (matcher.trim()) {
                            group.matcher = matcher.trim();
                        } else if (typeof group.matcher !== "string" || group.matcher !== "") {
                            delete group.matcher;
                        }
                        save(event, group);
                    } catch {
                        setInvalid(true);
                    }
                }}
            >
                <div className="field">
                    <label id={`${id}-event-label`} htmlFor={`${id}-event`}>
                        {t.hooksEvent}
                    </label>
                    <Select
                        id={`${id}-event`}
                        labelledBy={`${id}-event-label`}
                        value={event}
                        options={options}
                        onChange={setEvent}
                        disabled={pending}
                    />
                </div>
                {agent === "pi" && (
                    <div className="field">
                        <label id={`${id}-compatibility-label`} htmlFor={`${id}-compatibility`}>
                            {t.hooksCompatibility}
                        </label>
                        <Select
                            id={`${id}-compatibility`}
                            labelledBy={`${id}-compatibility-label`}
                            value={compatibility}
                            options={protocols}
                            onChange={(value) =>
                                setCompatibility(value === "codex" ? "codex" : "claude")
                            }
                            disabled={pending}
                        />
                    </div>
                )}
                <label className="field">
                    {t.hooksMatcher}
                    <Input
                        placeholder={agent === "gemini" ? "run_shell_command" : "Bash"}
                        value={matcher}
                        onChange={(input) => setMatcher(input.target.value)}
                        disabled={pending}
                    />
                    <span className="muted">{t.hooksMatcherHint}</span>
                </label>
                {(!draft.id || existingCommand) && (
                    <label
                        htmlFor={`${id}-advanced`}
                        className="flex min-h-9 cursor-pointer items-center gap-3"
                    >
                        <Switch
                            id={`${id}-advanced`}
                            type="button"
                            checked={advanced}
                            onCheckedChange={(checked) => {
                                if (checked) {
                                    setHandlers(
                                        JSON.stringify(
                                            [{ ...commandFields, type: "command", command }],
                                            null,
                                            2,
                                        ),
                                    );
                                } else {
                                    try {
                                        const current: unknown = JSON.parse(handlers);
                                        const restored = singleCommand({ hooks: current });
                                        if (!restored) {
                                            return;
                                        }
                                        setCommandFields(restored);
                                        setCommand(restored.command);
                                    } catch {
                                        return;
                                    }
                                }
                                setAdvanced(checked);
                                setInvalid(false);
                            }}
                            disabled={pending}
                        />
                        {t.hooksAdvanced}
                    </label>
                )}
                {advanced ? (
                    <label className="field">
                        {t.hooksHandlers}
                        <span className="muted">{t.hooksHandlersHint}</span>
                        <Textarea
                            rows={9}
                            spellCheck={false}
                            required
                            placeholder={
                                '[\n  {"type": "command", "command": "./scripts/check.sh"}\n]'
                            }
                            value={handlers}
                            disabled={pending}
                            onChange={(input) => {
                                setHandlers(input.target.value);
                                setInvalid(false);
                            }}
                        />
                    </label>
                ) : (
                    <label className="field">
                        {t.hooksCommand}
                        <Input
                            required
                            placeholder="./scripts/check.sh"
                            value={command}
                            disabled={pending}
                            onChange={(input) => {
                                setCommand(input.target.value);
                                setInvalid(false);
                            }}
                        />
                    </label>
                )}
                {invalid && (
                    <p role="alert" className="error">
                        {t.hooksInvalid}
                    </p>
                )}
                <div className="actions">
                    <Button variant="outline" type="button" disabled={pending} onClick={close}>
                        {t.cancel}
                    </Button>
                    <Button variant="default" type="submit" disabled={pending}>
                        {t.save}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
