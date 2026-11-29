use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".gemini/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("gemini"),
    // Subagent field reference: https://geminicli.com/docs/core/subagents/
    template: include_str!("../../../../../resources/subagent-templates/gemini.json"),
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
