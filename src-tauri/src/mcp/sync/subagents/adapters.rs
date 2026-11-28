mod antigravity;
mod claude_code;
mod codex;
mod gemini;
mod oh_my_pi;
mod opencode;
mod pi;

use super::{Definition, templates};
use crate::mcp::adapters::yaml;
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

pub(super) const CAPABILITIES: &[&str] = &["read", "search", "edit", "shell", "git"];

type Markdown = fn(Map<String, Value>, &str) -> Result<String, String>;

type Render = fn(&Definition, &str, Option<&[String]>) -> Result<String, String>;

pub(super) struct Adapter {
    pub global: &'static str,
    pub project: &'static str,
    pub format: &'static str,
    pub name_from_filename: bool,
    pub tools: Option<[&'static [&'static str]; 5]>,
    pub template: &'static str,
    pub render: Render,
    pub markdown: Markdown,
}

impl Adapter {
    pub fn available_tools(
        &self,
    ) -> std::collections::BTreeMap<&'static str, &'static [&'static str]> {
        self.tools
            .into_iter()
            .flatten()
            .zip(CAPABILITIES.iter().copied())
            .filter_map(|(tools, permission)| (!tools.is_empty()).then_some((permission, tools)))
            .collect()
    }

    pub fn path(&self, folder: &Path, project: bool, id: &str) -> PathBuf {
        folder
            .join(if project { self.project } else { self.global })
            .join(format!("{id}.{}", self.format))
    }
}

pub(super) fn get(agent: &str) -> Option<&'static Adapter> {
    Some(match agent {
        "codex" => &codex::ADAPTER,
        "claude_code" => &claude_code::ADAPTER,
        "opencode" => &opencode::ADAPTER,
        "pi" => &pi::ADAPTER,
        "gemini" => &gemini::ADAPTER,
        "antigravity" => &antigravity::ADAPTER,
        "oh_my_pi" => &oh_my_pi::ADAPTER,
        _ => return None,
    })
}

fn native_tools(adapter: &Adapter, permissions: &[String]) -> Result<Vec<&'static str>, String> {
    let tools = adapter
        .tools
        .ok_or("Subagent permissions are unsupported by this agent")?;
    if permissions.is_empty() {
        return Err("Select at least one subagent tool or inherit permissions".into());
    }
    let mut selected = Vec::new();
    for permission in permissions {
        let index = CAPABILITIES
            .iter()
            .position(|name| name == permission)
            .ok_or("Invalid subagent permission")?;
        if tools[index].is_empty() {
            return Err("Subagent permissions are unsupported by this agent".into());
        }
        selected.extend_from_slice(tools[index]);
    }
    Ok(selected)
}

fn fields(definition: &Definition) -> Map<String, Value> {
    Map::from_iter([
        ("name".into(), json!(definition.id)),
        ("description".into(), json!(definition.description)),
    ])
}

fn markdown(fields: Map<String, Value>, prompt: &str) -> Result<String, String> {
    // JSON values are valid YAML flow values. Quote strings to preserve literal content.
    let mut text = String::from("---\n");
    for (key, value) in fields {
        text.push_str(&format!("{key}: {value}\n"));
    }
    text.push_str("---\n\n");
    text.push_str(prompt);
    text.push('\n');
    Ok(text)
}

fn split_source(adapter: &Adapter, raw: &str) -> Option<(Map<String, Value>, String)> {
    Some(if adapter.format == "toml" {
        let mut metadata = toml_edit::de::from_str::<Map<String, Value>>(raw).ok()?;
        let prompt = metadata
            .remove("developer_instructions")?
            .as_str()?
            .to_owned();
        (metadata, prompt)
    } else {
        let raw = raw
            .strip_prefix("---\n")
            .or_else(|| raw.strip_prefix("---\r\n"))?;
        let end = raw
            .split_inclusive('\n')
            .scan(0, |offset, line| {
                let current = *offset;
                *offset += line.len();
                Some((current, line))
            })
            .find(|(_, line)| line.trim_end_matches(['\r', '\n']) == "---")?;
        let document = yaml::document(&raw[..end.0], "{}\n").ok()?;
        let root = document.documents().next()?.as_mapping()?;
        (
            yaml::entries(&root).ok()?,
            raw[end.0 + end.1.len()..].trim().to_owned(),
        )
    })
}

pub(super) fn import_fields(
    adapter: &Adapter,
    raw: &str,
) -> Option<(Option<String>, String, templates::Settings)> {
    let Some((mut fields, prompt)) = split_source(adapter, raw) else {
        return Some((None, raw.to_owned(), Map::new()));
    };
    if fields.get("mode").and_then(Value::as_str) == Some("primary")
        || fields.get("mainAgent").and_then(Value::as_bool) == Some(true)
        || fields.get("subagent").and_then(Value::as_bool) == Some(false)
    {
        return None;
    }
    let description = fields
        .get("description")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Some((
        description,
        prompt,
        templates::read(adapter.template, &mut fields),
    ))
}

pub(super) fn parse(
    adapter: &Adapter,
    agent: &str,
    expected: &str,
    raw: &str,
) -> Option<(Definition, Option<Vec<String>>)> {
    let (mut metadata, prompt) = split_source(adapter, raw)?;
    let name = metadata.remove("name");
    if adapter.name_from_filename {
        if name.is_some_and(|value| value.as_str() != Some(expected))
            || metadata.remove("mode").as_ref().and_then(Value::as_str) != Some("subagent")
        {
            return None;
        }
    } else if name.as_ref().and_then(Value::as_str) != Some(expected) {
        return None;
    }
    let description = metadata.remove("description")?.as_str()?.to_owned();
    if metadata
        .remove("mainAgent")
        .is_some_and(|value| value != json!(false))
        || metadata
            .remove("subagent")
            .is_some_and(|value| value != json!(true))
    {
        return None;
    }
    let color = metadata
        .get("color")
        .and_then(Value::as_str)
        .and_then(|value| {
            if adapter.name_from_filename {
                opencode::COLORS
                    .iter()
                    .find(|(_, hex)| hex.eq_ignore_ascii_case(value))
                    .map(|(name, _)| *name)
            } else if agent == "claude_code" {
                Some(value)
            } else {
                None
            }
        })
        .map(str::to_owned);
    if color.is_some() {
        metadata.remove("color");
    }
    let tool_key = if adapter.name_from_filename {
        "permissions"
    } else {
        "tools"
    };
    let permissions = metadata.get(tool_key).and_then(|value| {
        let tools = if adapter.name_from_filename {
            opencode::decode_rules(value)?
        } else {
            match value {
                Value::Array(values) => values
                    .iter()
                    .map(Value::as_str)
                    .collect::<Option<Vec<_>>>()?,
                Value::String(value) => value.split(',').map(str::trim).collect(),
                _ => return None,
            }
        };
        decode_tools(adapter, &tools)
    });
    if permissions.is_some() {
        metadata.remove(tool_key);
    }
    let settings = templates::read(adapter.template, &mut metadata);
    // Preserve unsupported native settings by refusing to take ownership of the file.
    if !metadata.is_empty() {
        return None;
    }
    let definition = Definition {
        id: expected.into(),
        name: expected.into(),
        description,
        instructions: prompt,
        color,
        permissions: None,
        settings: Map::new(),
        profiles: if settings.is_empty() {
            Default::default()
        } else {
            [(agent.to_owned(), settings)].into()
        },
    };
    definition.validate().ok()?;
    Some((definition, permissions))
}

pub(super) fn render(
    adapter: &Adapter,
    definition: &Definition,
    prompt: &str,
    permissions: Option<&[String]>,
    profile: &templates::Settings,
) -> Result<String, String> {
    let has_native_tools = {
        profile
            .get("tools")
            .or_else(|| profile.get("permissions"))
            .is_some_and(|value| !value.is_null())
    };
    let raw = (adapter.render)(
        definition,
        prompt,
        if has_native_tools { None } else { permissions },
    )?;
    if definition.settings.is_empty() && profile.is_empty() {
        return Ok(raw);
    }
    let (mut metadata, _) =
        split_source(adapter, &raw).ok_or("Invalid generated subagent settings")?;
    templates::write(
        adapter.template,
        &definition.settings,
        profile,
        &mut metadata,
    )?;
    if adapter.format == "toml" {
        metadata.insert("developer_instructions".into(), json!(prompt));
        toml_edit::ser::to_string(&metadata).map_err(|error| error.to_string())
    } else {
        (adapter.markdown)(metadata, prompt)
    }
}

fn decode_tools(adapter: &Adapter, tools: &[&str]) -> Option<Vec<String>> {
    let available = adapter.tools?;
    let selected: Vec<String> = available
        .iter()
        .zip(CAPABILITIES)
        .filter(|(group, _)| !group.is_empty() && group.iter().all(|tool| tools.contains(tool)))
        .map(|(_, permission)| (*permission).into())
        .collect();
    let native = native_tools(adapter, &selected).ok()?;
    (tools.len() == native.len() && tools.iter().all(|tool| native.contains(tool)))
        .then_some(selected)
}
