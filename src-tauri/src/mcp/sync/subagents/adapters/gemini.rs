use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".gemini/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("gemini"),
    // Subagent field reference: https://geminicli.com/docs/core/subagents/
    template: include_str!("../../../../../resources/subagent-templates/gemini.json"),
    render: |definition, prompt, permissions| {
        render_tools(&ADAPTER, definition, prompt, permissions)
    },
    markdown,
};
