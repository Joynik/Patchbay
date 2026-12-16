import {
    BookOpen,
    CircleAlert,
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

import { Button } from "@/components/shadcn/button";
import {
    Sidebar,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarSeparator,
} from "@/components/shadcn/sidebar";

import { ErrorDialog } from "../components/ui/ErrorDialog";
import { HoverTooltip } from "../components/ui/HoverTooltip";
import { labels } from "../i18n";
import { backendError } from "../i18n/errors";
import { Dashboard } from "../pages/Dashboard";
import { type Action, change, load, showMainWindow, type Snapshot } from "./api";
import type { RuleDrafts } from "./resources";

const Settings = lazy(() =>
    import("../pages/Settings").then((module) => ({ default: module.Settings })),
);
const Library = lazy(() =>
    import("../pages/Library").then((module) => ({ default: module.Library })),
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
    hooks: Workflow,
    subagents: UsersRound,
    rules: BookOpen,
    projects: FolderKanban,
    settings: Settings2,
};
type Page = keyof typeof pages;

export function App() {
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [page, setPage] = useState<Page>("dashboard");
    const [drafts] = useState<RuleDrafts>(() => new Map());
    const [rulesVisited, setRulesVisited] = useState(false);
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
        <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={() => void perform({ type: "retry" })}
        >
            {t.retry}
        </Button>
    );

    const sidebarLabel = sidebarCollapsed ? t.expandSidebar : t.collapseSidebar;
    const SidebarIcon = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;

    return (
        <div className="shell" data-sidebar-collapsed={sidebarCollapsed}>
            <Sidebar collapsed={sidebarCollapsed}>
                <SidebarHeader>
                    {!sidebarCollapsed && (
                        <div className="wordmark">
                            <span className="app-mark">
                                <Waypoints size={21} aria-hidden="true" />
                            </span>{" "}
                            Patchbay
                        </div>
                    )}
                    <HoverTooltip content={sidebarLabel}>
                        <Button
                            type="button"
                            variant="ghost"
                            aria-label={sidebarLabel}
                            aria-expanded={!sidebarCollapsed}
                            aria-controls="sidebar-navigation"
                            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                        >
                            <SidebarIcon size={18} aria-hidden="true" />
                        </Button>
                    </HoverTooltip>
                </SidebarHeader>
                <SidebarSeparator />
                <SidebarMenu id="sidebar-navigation">
                    {visiblePages.map(([key, Icon]) => {
                        const label = t[key as Page];
                        const button = (
                            <SidebarMenuButton
                                key={key}
                                className={key === "settings" ? "navigation-settings" : undefined}
                                aria-label={label}
                                isActive={page === key}
                                onClick={() => {
                                    setProjectId(undefined);
                                    if (key === "rules") {
                                        setRulesVisited(true);
                                    }
                                    setPage(key as Page);
                                }}
                            >
                                <Icon size={18} aria-hidden="true" />
                                {!sidebarCollapsed && <span>{label}</span>}
                            </SidebarMenuButton>
                        );
                        return sidebarCollapsed ? (
                            <HoverTooltip key={key} content={label}>
                                {button}
                            </HoverTooltip>
                        ) : (
                            button
                        );
                    })}
                </SidebarMenu>
            </Sidebar>
            <main data-page={page}>
                <header className="page-header">
                    <div>
                        <h1>{t[page]}</h1>
                        {pageHint && <p className="muted mt-1">{pageHint}</p>}
                    </div>
                    {(issues.length > 0 || agentErrors.length > 0) && !showIssues && (
                        <Button
                            variant="outline"
                            type="button"
                            onClick={() => setDismissedIssues("")}
                        >
                            <CircleAlert size={16} aria-hidden="true" /> {t.issues}
                        </Button>
                    )}
                    {page !== "rules" && (
                        <HoverTooltip content={t.refresh}>
                            <Button
                                variant="outline"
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
                                <RefreshCw
                                    className={busy ? "motion-safe:animate-spin" : undefined}
                                    size={16}
                                    aria-hidden="true"
                                />
                            </Button>
                        </HoverTooltip>
                    )}
                </header>
                {!data && busy && !error && <output className="muted">{t.loading}</output>}
                {data && page === "dashboard" && <Dashboard data={data} t={t} />}
                {data && page === "library" && (
                    <Suspense fallback={t.loading}>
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
                    </Suspense>
                )}
                {data && page === "subagents" && (
                    <Suspense fallback={t.loading}>
                        <Subagents data={data} t={t} busy={busy} act={perform} />
                    </Suspense>
                )}
                {data && rulesVisited && (
                    <section hidden={page !== "rules"}>
                        <Suspense fallback={t.loading}>
                            <Rules drafts={drafts} data={data} t={t} />
                        </Suspense>
                    </section>
                )}
                {data && page === "hooks" && (
                    <Suspense fallback={t.loading}>
                        <Hooks data={data} t={t} onChange={perform} refreshVersion={hooksRefresh} />
                    </Suspense>
                )}
                {data && page === "projects" && (
                    <Suspense fallback={t.loading}>
                        <Projects
                            data={data}
                            t={t}
                            act={perform}
                            busy={busy}
                            drafts={drafts}
                            initialProject={projectId}
                            onHooksChange={perform}
                        />
                    </Suspense>
                )}
                {data && page === "settings" && (
                    <Suspense fallback={t.loading}>
                        <Settings data={data} t={t} act={perform} busy={busy} />
                    </Suspense>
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
                                {issues.map((issue) => {
                                    const agent = data?.agents.find(({ id }) => id === issue.agent);
                                    const server = data?.servers.find(
                                        ({ id }) => id === issue.server,
                                    );
                                    const path = issue.path ?? agent?.config_file;
                                    return (
                                        <li key={`${issue.agent}/${issue.server}`}>
                                            {agent?.name} · {server?.name} —{" "}
                                            {localizeError(issue.message)}
                                            {path && (
                                                <code className="block break-all">{path}</code>
                                            )}
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={busy}
                                                aria-label={`${t.retry} · ${agent?.name} · ${server?.name}`}
                                                onClick={() =>
                                                    void perform({
                                                        type: "retry_assignment",
                                                        server: issue.server,
                                                        agent: issue.agent,
                                                    })
                                                }
                                            >
                                                <RefreshCw size={14} aria-hidden="true" />
                                            </Button>
                                        </li>
                                    );
                                })}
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
