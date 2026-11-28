use super::*;

pub(super) const ADAPTER: Adapter = Adapter {
    global: "agents",
    project: ".agents/agents",
    format: "md",
    name_from_filename: false,
    tools: Some([
        &["view_file"],
        &["grep_search"],
        &["replace_file_content"],
        &["run_command"],
        &[],
    ]),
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
