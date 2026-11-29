import {
    BookOpen,
    Compass,
    FolderKanban,
    LayoutDashboard,
    LibraryBig,
    RefreshCw,
    Settings2,
    UsersRound,
    Waypoints,
    Workflow,
} from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { labels } from "../i18n";
import { backendError } from "../i18n/errors";
import { type Draft, type Source } from "../pages/catalog/registry";
import { Dashboard } from "../pages/Dashboard";
import { Library } from "../pages/Library";
import { Settings } from "../pages/Settings";
import { type Action, change, load, showMainWindow, type Snapshot } from "./api";

const Catalog = lazy(() =>
    import("../pages/Catalog").then((module) => ({ default: module.Catalog })),
);

const Subagents = lazy(() =>
    import("../pages/Subagents").then((module) => ({ default: module.Subagents })),
);

const Projects = lazy(() =>
    import("../pages/Projects").then((module) => ({ default: module.Projects })),
);

const Rules = lazy(() => import("../pages/Rules").then((module) => ({ default: module.Rules })));
const Hooks = lazy(() => import("../pages/Hooks").then((module) => ({ default: module.Hooks })));

const pages = {
    dashboard: LayoutDashboard,
    library: LibraryBig,
    subagents: UsersRound,
    hooks: Workflow,
    rules: BookOpen,
    projects: FolderKanban,
    catalog: Compass,
    settings: Settings2,
};
type Page = keyof typeof pages;

export function App() {
    const [page, setPage] = useState<Page>("dashboard");
    const [draft, setDraft] = useState<Draft>();
    const [catalogSearch, setCatalogSearch] = useState({ official: "", github: "" });
    const [catalogSource, setCatalogSource] = useState<Source>("github");
    const [projectId, setProjectId] = useState<string>();
    const [data, setData] = useState<Snapshot>();
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState("");
    const [dismissedIssues, setDismissedIssues] = useState("");
    const inFlight = useRef(true);
    const startupComplete = useRef(false);
    const locale = data?.locale ?? navigator.language;
    const t = labels(locale);
    const localizeError = (message: string) => backendError(message, t, locale);

    const issues = data?.issues ?? [];
    const agentErrors = data?.agents.filter((agent) => agent.error) ?? [];
    const issueKey = JSON.stringify([issues, agentErrors.map((agent) => [agent.id, agent.error])]);
    const showIssues =
        (issues.length > 0 || agentErrors.length > 0) && issueKey !== dismissedIssues;

    const visiblePages = Object.entries(pages).filter(([key]) => {
        if (key === "catalog") {
            return data?.sections.catalog && (data.sections.github || data.sections.official);
        }
        if (key === "subagents") {
            return data?.sections.subagents;
        }
        return key !== "projects" || data?.sections.projects;
    });

    async function perform(action?: Action) {
        if (inFlight.current) {
            return false;
        }
        inFlight.current = true;
        setBusy(true);
        setError("");
        try {
            const snapshot = await (action ? change(action) : load());
            setData(snapshot);
            return (
                action?.type !== "remove" ||
                !snapshot.servers.some((server) => server.id === action.server)
            );
        } catch (cause) {
            setError(String(cause));
            return false;
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    useEffect(() => {
        void load()
            .then(setData)
            .catch((cause: unknown) => setError(String(cause)))
            .finally(() => {
                inFlight.current = false;
                setBusy(false);
            });
    }, []);
    useLayoutEffect(() => {
        document.documentElement.dataset.theme = data?.theme ?? "dark";
        document.documentElement.dataset.textSize = data?.text_size ?? "small";
        document.documentElement.lang = data?.locale ?? "en";
    }, [data?.theme, data?.locale, data?.text_size]);
    useEffect(() => {
        if (!busy && !startupComplete.current) {
            startupComplete.current = true;
            const background = getComputedStyle(document.documentElement).getPropertyValue("--bg");
            void showMainWindow(background.trim()).catch((cause: unknown) =>
                setError(String(cause)),
            );
        }
    }, [busy]);

    // eslint-disable-next-line react-perf/jsx-no-jsx-as-prop -- ErrorDialog takes an action slot.
    const retryAction = showIssues && issues.length > 0 && (
        <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => void perform({ type: "retry" })}
        >
            {t.retry}
        </button>
    );

    return (
        <div className="shell">
            <aside>
                <div className="wordmark">
                    <Waypoints size={23} /> Patchbay
                </div>
                <nav className="navigation">
                    {visiblePages.map(([key, Icon]) => (
                        <button
                            key={key}
                            className={key === "settings" ? "navigation-settings" : undefined}
                            aria-current={page === key ? "page" : undefined}
                            onClick={() => {
                                setDraft(undefined);
                                setProjectId(undefined);
                                setPage(key as Page);
                            }}
                        >
                            <Icon size={18} />
                            <span>{t[key as Page]}</span>
                        </button>
                    ))}
                </nav>
            </aside>
            <main>
                <header className="page-header">
                    <h1>{t[page]}</h1>
                    {page !== "catalog" && page !== "rules" && page !== "hooks" && (
                        <HoverTooltip content={t.refresh}>
                            <button
                                className="button"
                                type="button"
                                aria-label={t.refresh}
                                disabled={busy}
                                onClick={() => void perform()}
                            >
                                <RefreshCw size={16} aria-hidden="true" />
                            </button>
                        </HoverTooltip>
                    )}
                </header>
                {!data && busy && !error && <output className="muted">{t.loading}</output>}
                {data && page === "dashboard" && <Dashboard data={data} t={t} />}
                {data && page === "library" && (
                    <Library
                        data={data}
                        t={t}
                        act={perform}
                        busy={busy}
                        draft={draft}
                        openProject={(id) => {
                            if (!data.sections.projects) {
                                setPage("settings");
                                return;
                            }
                            setProjectId(id);
                            setPage("projects");
                        }}
                    />
                )}
                {data && page === "subagents" && (
                    <Suspense fallback={t.loading}>
                        <Subagents data={data} t={t} busy={busy} act={perform} />
                    </Suspense>
                )}
                {data && (page === "rules" || page === "hooks") && (
                    <Suspense fallback={t.loading}>
                        {page === "rules" ? (
                            <Rules data={data} t={t} />
                        ) : (
                            <Hooks data={data} t={t} onChange={perform} />
                        )}
                    </Suspense>
                )}
                {data && page === "catalog" && (
                    <Suspense fallback={t.loading}>
                        <Catalog
                            sections={data.sections}
                            t={t}
                            search={catalogSearch}
                            setSearch={(source, query) =>
                                setCatalogSearch((previous) => ({ ...previous, [source]: query }))
                            }
                            source={catalogSource}
                            setSource={setCatalogSource}
                            add={(value) => {
                                setDraft(value);
                                setPage("library");
                            }}
                        />
                    </Suspense>
                )}
                {data && page === "projects" && (
                    <Suspense fallback={t.loading}>
                        <Projects
                            data={data}
                            t={t}
                            act={perform}
                            busy={busy}
                            initialProject={projectId}
                        />
                    </Suspense>
                )}
                {data && page === "settings" && (
                    <Settings data={data} t={t} act={perform} busy={busy} />
                )}
                {(error || showIssues) && (
                    <ErrorDialog
                        t={t}
                        title={showIssues ? t.issues : undefined}
                        close={() => {
                            setError("");
                            setDismissedIssues(issueKey);
                        }}
                        action={retryAction}
                    >
                        {error && <p>{localizeError(error)}</p>}
                        {showIssues && (
                            <ul>
                                {issues.map((issue) => (
                                    <li key={`${issue.agent}/${issue.server}`}>
                                        {
                                            data?.agents.find((agent) => agent.id === issue.agent)
                                                ?.name
                                        }{" "}
                                        ·{" "}
                                        {
                                            data?.servers.find(
                                                (server) => server.id === issue.server,
                                            )?.name
                                        }{" "}
                                        — {localizeError(issue.message)}
                                    </li>
                                ))}
                                {agentErrors.map((agent) => (
                                    <li key={agent.id}>
                                        {agent.name} · {localizeError(agent.error ?? "")}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </ErrorDialog>
                )}
            </main>
        </div>
    );
}
