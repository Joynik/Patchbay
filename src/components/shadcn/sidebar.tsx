import type * as React from "react";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Separator } from "./separator";

// Desktop subset of shadcn Sidebar. Patchbay owns the collapsed state.
export function Sidebar({
    collapsed,
    ...props
}: React.ComponentProps<"aside"> & { collapsed: boolean }) {
    return (
        <aside
            data-slot="sidebar"
            data-state={collapsed ? "collapsed" : "expanded"}
            data-collapsible={collapsed ? "icon" : ""}
            {...props}
        />
    );
}
export function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
    return (
        <div
            data-slot="sidebar-header"
            data-sidebar="header"
            className={cn("sidebar-header", className)}
            {...props}
        />
    );
}
export function SidebarSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
    return (
        <Separator data-sidebar="separator" className={cn("rail-divider", className)} {...props} />
    );
}
export function SidebarMenu({ className, ...props }: React.ComponentProps<"nav">) {
    return (
        <nav
            data-slot="sidebar-menu"
            data-sidebar="menu"
            className={cn("navigation", className)}
            {...props}
        />
    );
}
export function SidebarMenuButton({
    isActive,
    ...props
}: React.ComponentProps<typeof Button> & { isActive: boolean }) {
    return (
        <Button
            data-sidebar="menu-button"
            data-active={isActive}
            aria-current={isActive ? "page" : undefined}
            type="button"
            {...props}
        />
    );
}
