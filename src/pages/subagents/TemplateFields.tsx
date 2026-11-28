import { useId, useState } from "react";

import type { SubagentSettings } from "../../app/subagents";
import { Select } from "../../components/ui/Select";
import type { Messages } from "../../i18n";

interface Field {
    key: string;
    native: string;
    kind:
        | "text"
        | "select"
        | "integer"
        | "nonnegative"
        | "number"
        | "boolean"
        | "list"
        | "models"
        | "json"
        | "permissions";
    choices?: string[];
}

const files = import.meta.glob<Field[]>("../../../src-tauri/resources/subagent-templates/*.json", {
    eager: true,
    import: "default",
});

export const subagentTemplates = Object.fromEntries(
    Object.entries(files).map(([path, fields]) => [path.split("/").at(-1)!.slice(0, -5), fields]),
);

const manualOption = "__patchbay_manual_model__";

const commonFields: Field[] = [
    { key: "model", native: "model", kind: "text" },
    {
        key: "effort",
        native: "effort",
        kind: "select",
        choices: ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"],
    },
    {
        key: "permissionMode",
        native: "permissionMode",
        kind: "select",
        choices: subagentTemplates.claude_code.find(({ key }) => key === "permissionMode")?.choices,
    },
    { key: "maxTurns", native: "maxTurns", kind: "integer" },
    { key: "background", native: "background", kind: "boolean" },
];

function fieldOptions(kind: Field["kind"], choices: string[] | undefined, t: Messages) {
    const options: [string, string][] = [["", t.subagentDefaultValue]];
    if (kind === "boolean") {
        options.push(["true", t.subagentTrue], ["false", t.subagentFalse]);
    } else if (choices) {
        options.push(...choices.map<[string, string]>((choice) => [choice, choice]));
        if (kind === "text") {
            options.push([manualOption, t.catalogManual]);
        }
    }
    return options;
}

export function TemplateFields({
    agent,
    value,
    change,
    t,
}: {
    agent?: string;
    value?: SubagentSettings;
    change: (next: SubagentSettings) => void;
    t: Messages;
}) {
    const id = useId();
    const [invalid, setInvalid] = useState<Record<string, string>>({});
    const [manual, setManual] = useState<Record<string, boolean>>({});
    const fields = agent ? (subagentTemplates[agent] ?? []) : commonFields;
    const labels: Record<string, string> = {
        model: t.subagentModel,
        effort: t.subagentEffort,
        permissionMode: t.subagentPermissionMode,
        maxTurns: t.subagentMaxTurns,
        background: t.subagentBackground,
        tools: t.subagentTools,
    };

    return (
        <div className="stack">
            {fields.map(({ key, native, kind, choices }) => {
                const current = value?.[key];
                const numeric = kind === "integer" || kind === "nonnegative" || kind === "number";
                const structured = kind === "json" || kind === "permissions";
                const text =
                    current === null || current === undefined
                        ? ""
                        : structured
                          ? JSON.stringify(current, null, 2)
                          : Array.isArray(current)
                            ? current.length === 0
                                ? "[]"
                                : current.join("\n")
                            : String(current);
                const useManual = manual[key] ?? (text !== "" && !choices?.includes(text));
                const options = fieldOptions(kind, choices, t);
                function update(input: string) {
                    const next = { ...value };
                    if (!input.trim()) {
                        delete next[key];
                    } else if (structured) {
                        next[key] = JSON.parse(input);
                    } else if (numeric) {
                        next[key] = Number(input);
                    } else if (kind === "boolean") {
                        next[key] = input === "true";
                    } else if (kind === "list" || kind === "models") {
                        next[key] =
                            input.trim() === "[]"
                                ? []
                                : input
                                      .split("\n")
                                      .map((line) => line.trim())
                                      .filter(Boolean);
                    } else {
                        next[key] = input;
                    }
                    change(next);
                }

                return (
                    <div className="field" key={key}>
                        <label id={`${id}-${key}-label`} htmlFor={`${id}-${key}`}>
                            {labels[key] ?? native}
                        </label>
                        {kind === "select" || kind === "boolean" ? (
                            <Select
                                id={`${id}-${key}`}
                                labelledBy={`${id}-${key}-label`}
                                value={text}
                                options={options}
                                onChange={update}
                            />
                        ) : structured || kind === "list" || kind === "models" ? (
                            <textarea
                                id={`${id}-${key}`}
                                rows={structured ? 4 : 2}
                                defaultValue={text}
                                onChange={(event) => {
                                    const input = event.currentTarget;
                                    try {
                                        update(input.value);
                                        input.setCustomValidity("");
                                        if (invalid[key]) {
                                            setInvalid((previous) => ({ ...previous, [key]: "" }));
                                        }
                                    } catch {
                                        input.setCustomValidity(t.subagentInvalidValue);
                                        setInvalid((previous) => ({
                                            ...previous,
                                            [key]: t.subagentInvalidValue,
                                        }));
                                    }
                                }}
                                aria-invalid={!!invalid[key]}
                            />
                        ) : choices ? (
                            <>
                                <Select
                                    id={`${id}-${key}`}
                                    labelledBy={`${id}-${key}-label`}
                                    value={useManual ? manualOption : text}
                                    options={options}
                                    onChange={(next) => {
                                        const custom = next === manualOption;
                                        setManual((previous) => ({ ...previous, [key]: custom }));
                                        if (!custom) {
                                            update(next);
                                        }
                                    }}
                                />
                                {useManual && (
                                    <input
                                        aria-label={t.catalogManual}
                                        type="text"
                                        value={text}
                                        onChange={(event) => update(event.target.value)}
                                    />
                                )}
                            </>
                        ) : (
                            <input
                                id={`${id}-${key}`}
                                type={numeric ? "number" : "text"}
                                min={
                                    kind === "integer" ? 1 : kind === "nonnegative" ? 0 : undefined
                                }
                                step={kind === "number" ? "any" : undefined}
                                placeholder={t.subagentDefaultValue}
                                value={text}
                                onChange={(event) => update(event.target.value)}
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
}
