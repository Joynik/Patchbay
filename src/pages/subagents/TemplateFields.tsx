import { Info } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Textarea } from "@/components/shadcn/textarea";

import colors from "../../../src-tauri/resources/subagent-colors.json";
import type { SubagentSettings } from "../../app/subagents";
import { HoverTooltip } from "../../components/ui/HoverTooltip";
import { Select } from "../../components/ui/Select";
import { labels as localeLabels, type Messages } from "../../i18n";
import fieldHints from "./field-hints.json";
import russianFieldLabels from "./field-labels.ru.json";

interface Field {
    key: string;
    native: string;
    kind:
        | "text"
        | "variant"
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
    min?: number;
    max?: number;
    shape?: string;
}

const files = import.meta.glob<Field[]>("../../../src-tauri/resources/subagent-templates/*.json", {
    eager: true,
    import: "default",
});

export const subagentTemplates = Object.fromEntries(
    Object.entries(files).map(([path, fields]) => [path.split("/").at(-1)!.slice(0, -5), fields]),
);

const record = (entry: unknown): entry is Record<string, unknown> =>
    !!entry && typeof entry === "object" && !Array.isArray(entry);

function structuredValue(input: string, shape: Field["shape"]) {
    const value: unknown = JSON.parse(input);
    if (value === null) {
        throw new Error();
    }
    if (!shape) {
        return value;
    }
    if (shape === "scope") {
        if (
            typeof value === "boolean" ||
            (typeof value === "string" && value.trim()) ||
            (Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim()))
        ) {
            return value;
        }
        throw new Error();
    }
    if (shape === "servers" || shape === "objects") {
        if (
            !Array.isArray(value) ||
            !value.every(
                (item) =>
                    (shape === "servers" && typeof item === "string" && item.trim()) ||
                    (record(item) && Object.keys(item).length),
            )
        ) {
            throw new Error();
        }
    } else if (
        !record(value) ||
        (shape === "mapping" && !Object.values(value).every(record)) ||
        (shape === "hooks" && !Object.values(value).every(Array.isArray)) ||
        (shape === "features" && !Object.values(value).every((flag) => flag === false)) ||
        (shape === "experimental" &&
            "cacheTtl" in value &&
            value.cacheTtl !== "5m" &&
            value.cacheTtl !== "1h")
    ) {
        throw new Error();
    }
    return value;
}

function fieldOptions(kind: Field["kind"], choices: string[] | undefined, t: Messages) {
    const options: [string, string][] = [["", t.subagentDefaultValue]];
    if (kind === "boolean") {
        options.push(["true", t.subagentTrue], ["false", t.subagentFalse]);
    } else if (choices) {
        options.push(...choices.map<[string, string]>((choice) => [choice, choice]));
    }
    return options;
}

export function TemplateFields({
    agent,
    value,
    change,
    t,
}: {
    agent: string;
    value?: SubagentSettings;
    change: (next: SubagentSettings) => void;
    t: Messages;
}) {
    const id = useId();
    const [invalid, setInvalid] = useState<Record<string, string>>({});
    const fields = (subagentTemplates[agent] ?? []).filter(
        (field) => !(agent === "opencode" && field.key === "color"),
    );
    const model = agent === "opencode" && typeof value?.model === "string" ? value.model : "";
    const variantSeparator = model.indexOf("#");
    const modelId = variantSeparator < 0 ? model : model.slice(0, variantSeparator);
    const modelVariant =
        value?.modelVariant ?? (variantSeparator < 0 ? "" : model.slice(variantSeparator + 1));
    const hintLanguage = t === localeLabels("ru") ? "ru" : "en";
    const labels: Record<string, string> = {
        model: t.subagentModel,
        effort: t.subagentEffort,
        modelVariant: t.subagentEffort,
        permissionMode: t.subagentPermissionMode,
        maxTurns: t.subagentMaxTurns,
        background: t.subagentBackground,
        tools: t.subagentTools,
        color: t.subagentColor,
        nativeColor: t.subagentColor,
        reasoningSummary: t.subagentSummary,
        verbosity: t.subagentVerbosity,
    };

    return (
        <div className="server-field-row">
            {fields.map(({ key, native, kind, choices, min, max, shape }) => {
                const fieldLabel =
                    labels[key] ??
                    (hintLanguage === "ru"
                        ? (russianFieldLabels as Record<string, string>)[key]
                        : undefined) ??
                    key
                        .replace(/([a-z])([A-Z])/g, "$1 $2")
                        .replace(/^./, (first) => first.toUpperCase());
                const configurationKey = kind === "variant" ? "model#variant" : native;
                const customColor = agent === "opencode" && key === "nativeColor";
                let current = value?.[key];
                if (agent === "opencode" && key === "model") {
                    current = modelId;
                }
                if (kind === "variant") {
                    current = modelVariant;
                }
                if (
                    customColor &&
                    value?.nativeColor === undefined &&
                    typeof value?.color === "string"
                ) {
                    current = (colors as Record<string, string>)[value.color];
                }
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
                            : typeof current === "string"
                              ? current
                              : JSON.stringify(current);
                const options = fieldOptions(kind, choices, t);
                if (kind === "variant" && text && !choices?.includes(text)) {
                    options.push([text, text]);
                }
                if (key === "color" && choices) {
                    t.subagentColors.split("|").forEach((label, index) => {
                        options[index + 1] = [choices[index], label];
                    });
                }
                const descriptions: Record<
                    string,
                    {
                        en?: string;
                        ru?: string;
                        example?: string;
                        examples?: { en: string; ru: string; code: string }[];
                    }
                > = fieldHints;
                const details = descriptions[`${agent}.${key}`] ?? descriptions[key];
                const placeholderExample = details?.examples?.[0]?.code ?? details?.example;
                const lineList = kind === "list" || kind === "models";
                const format =
                    hintLanguage === "ru"
                        ? structured
                            ? "Введите JSON."
                            : "По одному значению на строку."
                        : structured
                          ? "Enter JSON."
                          : "Enter one value per line.";
                const hint =
                    details?.[hintLanguage] ??
                    (
                        {
                            model: t.subagentModelHint,
                            reasoningSummary: t.subagentSummaryHint,
                            verbosity: t.subagentVerbosityHint,
                            effort: t.subagentEffortHint,
                            permissionMode: t.subagentPermissionModeHint,
                            tools: t.subagentToolsHint,
                            color: t.subagentColorHint,
                            maxTurns: t.subagentMaxTurnsHint,
                            background: t.subagentBackgroundHint,
                        } as Record<string, string>
                    )[key] ??
                    native;
                function update(input: string) {
                    const next = { ...value };
                    if (kind === "variant" || (agent === "opencode" && key === "model")) {
                        const [name, pastedVariant] = input.split("#", 2);
                        const nextModel = key === "model" ? name.trim() : modelId;
                        const nextVariant =
                            key === "model" ? (pastedVariant ?? modelVariant) : input;
                        if (nextModel) {
                            next.model = nextModel;
                        } else {
                            delete next.model;
                        }
                        if (typeof nextVariant === "string" && nextVariant.trim()) {
                            next.modelVariant = nextVariant.trim();
                        } else {
                            delete next.modelVariant;
                        }
                    } else if (customColor) {
                        next.nativeColor = input.trim() || null;
                    } else if (!input.trim()) {
                        delete next[key];
                    } else if (structured) {
                        next[key] = structuredValue(input, shape);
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
                    <div
                        className={
                            structured || kind === "list" || kind === "models"
                                ? "field col-span-full"
                                : "field"
                        }
                        key={key}
                    >
                        <div className="flex min-w-0 flex-wrap items-center gap-[5px]">
                            <label id={`${id}-${key}-label`} htmlFor={`${id}-${key}`}>
                                {fieldLabel}
                            </label>
                            {configurationKey.length <= 14 && (
                                <code className="muted text-xs hidden lg:inline">
                                    ({configurationKey})
                                </code>
                            )}
                            <HoverTooltip
                                content={
                                    <>
                                        <code className="block mb-1 break-words">
                                            {configurationKey}
                                        </code>
                                        {hint}
                                        {(structured || lineList) && (
                                            <div className="mt-2">{format}</div>
                                        )}
                                        {details?.examples?.map((example) => (
                                            <div className="mt-2" key={example.code}>
                                                {example[hintLanguage]}
                                                <code className="block whitespace-pre-wrap break-words">
                                                    {example.code}
                                                </code>
                                            </div>
                                        ))}
                                        {details?.example && (
                                            <code className="mt-2 block whitespace-pre-wrap break-words">
                                                {details.example}
                                            </code>
                                        )}
                                    </>
                                }
                            >
                                <Button className="field-help" type="button" aria-label={hint}>
                                    <Info size={14} aria-hidden="true" />
                                </Button>
                            </HoverTooltip>
                        </div>
                        {kind === "select" || kind === "boolean" || kind === "variant" ? (
                            <Select
                                id={`${id}-${key}`}
                                labelledBy={`${id}-${key}-label`}
                                value={text}
                                options={options}
                                onChange={update}
                            />
                        ) : structured || kind === "list" || kind === "models" ? (
                            <Textarea
                                id={`${id}-${key}`}
                                rows={structured ? 4 : 2}
                                placeholder={placeholderExample}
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
                        ) : (
                            <Input
                                id={`${id}-${key}`}
                                type={numeric ? "number" : "text"}
                                min={
                                    min ??
                                    (kind === "integer"
                                        ? 1
                                        : kind === "nonnegative"
                                          ? 0
                                          : undefined)
                                }
                                max={max}
                                step={kind === "number" ? "any" : undefined}
                                pattern={customColor ? "#[0-9a-fA-F]{6}" : undefined}
                                required={agent === "opencode" && key === "model" && !!modelVariant}
                                placeholder={placeholderExample ?? t.subagentDefaultValue}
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
