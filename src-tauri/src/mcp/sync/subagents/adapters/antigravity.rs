use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".agents/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("antigravity"),
    // Subagent field reference: https://antigravity.google/docs/subagents
    template: include_str!("../../../../../resources/subagent-templates/antigravity.json"),
    render,
    markdown,
};

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    fields.insert("subagent".into(), json!(true));
    fields.insert("mainAgent".into(), json!(false));
    if let Some(permissions) = permissions {
        fields.insert("tools".into(), json!(native_tools(&ADAPTER, permissions)?));
    }
    markdown(fields, prompt)
}
