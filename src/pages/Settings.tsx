import {
    Compass,
    FileText,
    FolderKanban,
    Info,
    Languages,
    Moon,
    Palette,
    Sun,
    Type,
    UsersRound,
    Workflow,
} from "lucide-react";

import { Input } from "@/components/shadcn/input";

import { version } from "../../src-tauri/tauri.conf.json";
import type { Action, Snapshot, TextSize } from "../app/api";
import { Select } from "../components/ui/Select";
import { Switch } from "../components/ui/Switch";
import { languages, type Messages } from "../i18n";
import { Agents } from "./Agents";

const languageOptions = Object.entries(languages);
const textSizes: TextSize[] = ["small", "default", "large"];
type Section = keyof Snapshot["sections"];
const sectionIcons = {
    hooks: Workflow,
    subagents: UsersRound,
    projects: FolderKanban,
    catalog: Compass,
} as const;
const themes = [
    ["light", Sun],
    ["dark", Moon],
] as const;

export function Settings({
    data,
    t,
    act,
    busy,
}: {
    data: Snapshot;
    t: Messages;
    act: (action: Action) => Promise<boolean>;
    busy: boolean;
}) {
    function sectionRow(section: Section, label: string, hint?: string) {
        const Icon = section === "official" || section === "github" ? null : sectionIcons[section];
        const title = (
            <label id={`label-${section}`} htmlFor={`section-${section}`}>
                {label}
            </label>
        );
        return (
            <div className="preference-row" key={section}>
                {Icon && <Icon className="setting-icon" size={17} aria-hidden />}
                {hint ? (
                    <div>
                        <h2>{title}</h2>
                        <p id={`hint-${section}`} className="muted text-sm">
                            {hint}
                        </p>
                    </div>
                ) : (
                    title
                )}
                <Switch
                    id={`section-${section}`}
                    aria-describedby={hint ? `hint-${section}` : undefined}
                    checked={data.sections[section]}
                    disabled={busy}
                    onCheckedChange={(checked) =>
                        void act({
                            type: "sections",
                            sections: { ...data.sections, [section]: checked },
                        })
                    }
                />
            </div>
        );
    }

    return (
        <div className="stack settings-layout">
            <section className="panel preferences">
                <div className="preference-row">
                    <Palette className="setting-icon" size={17} aria-hidden />
                    <div>
                        <h2 id="appearance">{t.theme}</h2>
                        <p className="muted text-sm">{t.themeHint}</p>
                    </div>
                    <div className="segments" role="radiogroup" aria-labelledby="appearance">
                        {themes.map(([theme, Icon]) => (
                            <label key={theme}>
                                <Input
                                    className="sr-only"
                                    name="appearance"
                                    type="radio"
                                    checked={theme === data.theme}
                                    disabled={busy}
                                    onChange={() =>
                                        void act({ type: "settings", theme, locale: data.locale })
                                    }
                                />
                                <span>
                                    <Icon size={15} aria-hidden="true" />
                                    {t[theme]}
                                </span>
                            </label>
                        ))}
                    </div>
                </div>
                <div className="preference-row">
                    <Type className="setting-icon" size={17} aria-hidden />
                    <div>
                        <h2 id="text-size">{t.textSize}</h2>
                        <p className="muted text-sm">{t.textSizeHint}</p>
                    </div>
                    <div className="segments" role="radiogroup" aria-labelledby="text-size">
                        {textSizes.map((size) => (
                            <label key={size}>
                                <Input
                                    className="sr-only"
                                    name="text-size"
                                    type="radio"
                                    checked={size === data.text_size}
                                    disabled={busy}
                                    onChange={() => void act({ type: "text_size", size })}
                                />
                                <span>
                                    <Type size={15} aria-hidden="true" />
                                    {t[size]}
                                </span>
                            </label>
                        ))}
                    </div>
                </div>
                <div className="preference-row">
                    <Languages className="setting-icon" size={17} aria-hidden />
                    <div>
                        <h2 id="language-label">{t.language}</h2>
                        <p className="muted text-sm">{t.languageHint}</p>
                    </div>
                    <Select
                        id="language"
                        labelledBy="language-label"
                        value={data.locale}
                        options={languageOptions}
                        disabled={busy}
                        onChange={(locale) =>
                            void act({ type: "settings", theme: data.theme, locale })
                        }
                    />
                </div>
            </section>
            <section className="panel preferences">
                {sectionRow("hooks", t.hooks, t.hooksHint)}
                {sectionRow("subagents", t.subagents, t.subagentsHint)}
                {sectionRow("projects", t.projects, t.projectsHint)}
                <fieldset aria-labelledby="label-catalog">
                    {sectionRow("catalog", t.catalog, t.catalogHint)}
                    <div className="preference-subrows">
                        {sectionRow("official", t.officialRegistry)}
                        {sectionRow("github", "GitHub MCP Registry")}
                    </div>
                </fieldset>
            </section>
            <section className="panel preferences">
                <div className="preference-row">
                    <FileText className="setting-icon" size={17} aria-hidden />
                    <div>
                        <h2>
                            <label htmlFor="format-markdown">{t.formatMarkdown}</label>
                        </h2>
                        <p id="format-markdown-hint" className="muted text-sm">
                            {t.rulesFormat}
                            {!data.formatter_available && ` ${t.formatterMissing}`}
                        </p>
                    </div>
                    <Switch
                        id="format-markdown"
                        aria-describedby="format-markdown-hint"
                        checked={data.format_markdown}
                        disabled={busy || (!data.formatter_available && !data.format_markdown)}
                        onCheckedChange={(enabled) =>
                            void act({ type: "format_markdown", enabled })
                        }
                    />
                </div>
                <div className="preference-row">
                    <Info className="setting-icon" size={17} aria-hidden />
                    <h2>{t.version}</h2>
                    <span className="muted tabular-nums">{version}</span>
                </div>
            </section>
            <section className="stack" aria-labelledby="settings-agents">
                <h2 id="settings-agents">{t.agents}</h2>
                <Agents data={data} t={t} act={act} busy={busy} />
            </section>
        </div>
    );
}
