use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".omp/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("oh_my_pi"),
    // Subagent field reference: https://github.com/can1357/oh-my-pi/blob/main/docs/task-agent-discovery.md#agent-definition-shape
    template: include_str!("../../../../../resources/subagent-templates/oh_my_pi.json"),
    render,
    markdown,
};

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    if let Some(permissions) = permissions {
        fields.insert("tools".into(), json!(native_tools(&ADAPTER, permissions)?));
    }
    markdown(fields, prompt)
}
