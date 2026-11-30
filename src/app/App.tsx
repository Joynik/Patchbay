import {
    BookOpen,
    Brain,
    FolderKanban,
    LayoutDashboard,
    LibraryBig,
    PanelLeftClose,
    PanelLeftOpen,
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
import { Dashboard } from "../pages/Dashboard";
import { Library } from "../pages/Library";
import { Settings } from "../pages/Settings";
import { type Action, change, load, showMainWindow, type Snapshot } from "./api";

const Subagents = lazy(() =>
    import("../pages/Subagents").then((module) => ({ default: module.Subagents })),
);

const Projects = lazy(() =>
    import("../pages/Projects").then((module) => ({ default: module.Projects })),
);

const Memory = lazy(() => import("../pages/Memory").then((module) => ({ default: module.Memory })));
const Rules = lazy(() => import("../pages/Rules").then((module) => ({ default: module.Rules })));
const Hooks = lazy(() => import("../pages/Hooks").then((module) => ({ default: module.Hooks })));

const pages = {
    dashboard: LayoutDashboard,
    library: LibraryBig,
    hooks: Workflow,
    subagents: UsersRound,
    rules: BookOpen,
    memory: Brain,
    projects: FolderKanban,
    settings: Settings2,
};
type Page = keyof typeof pages;

export function App() {
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [page, setPage] = useState<Page>("dashboard");
    const [projectId, setProjectId] = useState<string>();
    const [data, setData] = useState<Snapshot>();
    const [hooksRefresh, setHooksRefresh] = useState(0);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState("");
    const [dismissedIssues, setDismissedIssues] = useState("");
    const inFlight = useRef(true);
    const startupComplete = useRef(false);
    const locale = data?.locale ?? navigator.language;
    const t = labels(locale);
    const localizeError = (message: string) => backendError(message, t, locale);

    const pageHint =
        page === "hooks"
            ? t.hooksHint
            : page === "library"
              ? t.mcpHint
              : page === "subagents"
                ? t.subagentsHint
                : page === "rules"
                  ? t.rulesHint
                  : undefined;
    const issues = data?.issues ?? [];
    const agentErrors = data?.agents.filter((agent) => agent.error) ?? [];
    const issueKey = JSON.stringify([issues, agentErrors.map((agent) => [agent.id, agent.error])]);
    const showIssues =
        (issues.length > 0 || agentErrors.length > 0) && issueKey !== dismissedIssues;

    const visiblePages = Object.entries(pages).filter(([key]) => {
        if (key === "hooks" || key === "subagents") {
            return data?.sections[key];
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

    const sidebarLabel = sidebarCollapsed ? t.expandSidebar : t.collapseSidebar;
    const SidebarIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;

    return (
        <div className="shell" data-sidebar-collapsed={sidebarCollapsed}>
            <aside>
                <div className="sidebar-header">
                    {!sidebarCollapsed && (
                        <div className="wordmark">
                            <Waypoints size={23} aria-hidden="true" /> Patchbay
                        </div>
                    )}
                    <HoverTooltip content={sidebarLabel}>
                        <button
                            type="button"
                            className="icon-button"
                            aria-label={sidebarLabel}
                            aria-expanded={!sidebarCollapsed}
                            aria-controls="sidebar-navigation"
                            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                        >
                            <SidebarIcon size={18} aria-hidden="true" />
                        </button>
                    </HoverTooltip>
                </div>
                <nav id="sidebar-navigation" className="navigation">
                    {visiblePages.map(([key, Icon]) => {
                        const label = t[key as Page];
                        const button = (
                            <button
                                key={key}
                                type="button"
                                className={key === "settings" ? "navigation-settings" : undefined}
                                aria-label={label}
                                aria-current={page === key ? "page" : undefined}
                                onClick={() => {
                                    setProjectId(undefined);
                                    setPage(key as Page);
                                }}
                            >
                                <Icon size={18} aria-hidden="true" />
                                {!sidebarCollapsed && <span>{label}</span>}
                            </button>
                        );
                        return sidebarCollapsed ? (
                            <HoverTooltip key={key} content={label}>
                                {button}
                            </HoverTooltip>
                        ) : (
                            button
                        );
                    })}
                </nav>
            </aside>
            <main>
                <header className="page-header">
                    <div>
                        <h1>{t[page]}</h1>
                        {pageHint && <p className="muted mt-1">{pageHint}</p>}
                    </div>
                    {page !== "rules" && page !== "memory" && (
                        <HoverTooltip content={t.refresh}>
                            <button
                                className="button"
                                type="button"
                                aria-label={t.refresh}
                                disabled={busy}
                                onClick={() => {
                                    if (page === "hooks") {
                                        setHooksRefresh((value) => value + 1);
                                    }
                                    void perform();
                                }}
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
                {data && page === "memory" && (
                    <Suspense fallback={t.loading}>
                        <Memory data={data} t={t} />
                    </Suspense>
                )}
                {data && (page === "rules" || page === "hooks") && (
                    <Suspense fallback={t.loading}>
                        {page === "rules" ? (
                            <Rules data={data} t={t} />
                        ) : (
                            <Hooks
                                data={data}
                                t={t}
                                onChange={perform}
                                refreshVersion={hooksRefresh}
                            />
                        )}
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
                            onHooksChange={perform}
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
