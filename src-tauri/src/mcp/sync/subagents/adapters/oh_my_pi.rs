use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".omp/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("oh_my_pi"),
    // Subagent field reference: https://github.com/can1357/oh-my-pi/blob/main/docs/task-agent-discovery.md#agent-definition-shape
    template: include_str!("../../../../../resources/subagent-templates/oh_my_pi.json"),
    render: |definition, prompt, permissions| {
        render_tools(&ADAPTER, definition, prompt, permissions)
    },
    markdown,
};
