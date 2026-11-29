use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".claude/agents",
    format: "md",
    name_from_filename: false,
    tool_agent: Some("claude_code"),
    // Subagent field reference: https://code.claude.com/docs/en/sub-agents#frontmatter-fields
    template: include_str!("../../../../../resources/subagent-templates/claude_code.json"),
    render,
    markdown,
};

fn render(
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
) -> Result<String, String> {
    let mut fields = fields(definition);
    if let Some(color) = &definition.color {
        fields.insert("color".into(), json!(color));
    }
    if let Some(permissions) = permissions {
        let tools = native_tools(&ADAPTER, permissions)?;
        fields.insert("tools".into(), json!(tools));
    }
    markdown(fields, prompt)
}
