use super::{LIMIT, ProbeError, environment, initialize, initialized, response};
use crate::mcp::EnvHeader;
use reqwest::{Client, RequestBuilder, Response, header, redirect};
use std::{collections::BTreeMap, time::Duration};
use url::Url;

const ACCEPT: &str = "application/json, text/event-stream";
const STREAMABLE: &str = "2025-11-25";
const LEGACY: &str = "2024-11-05";

pub(super) async fn check(
    url: &str,
    legacy: bool,
    headers: Option<&BTreeMap<String, EnvHeader>>,
) -> Result<(), ProbeError> {
    let mut resolved = header::HeaderMap::new();
    for (name, reference) in headers.into_iter().flatten() {
        let name =
            header::HeaderName::from_bytes(name.as_bytes()).map_err(|_| ProbeError::Unavailable)?;
        let value = environment::resolve(&reference.env)
            .await
            .ok_or(ProbeError::Unauthorized)?;
        if value.is_empty() {
            return Err(ProbeError::Unauthorized);
        }
        let mut value =
            header::HeaderValue::from_str(&value).map_err(|_| ProbeError::Unauthorized)?;
        value.set_sensitive(true);
        resolved.insert(name, value);
    }
    let client = Client::builder()
        .default_headers(resolved)
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .build()
        .map_err(|_| ProbeError::Network)?;
    let url = Url::parse(url).map_err(|_| ProbeError::Unavailable)?;
    if legacy {
        legacy_sse(&client, url).await
    } else {
        streamable(&client, url).await
    }
}

async fn send(request: RequestBuilder) -> Result<Response, ProbeError> {
    let result = request.send().await.map_err(|error| {
        if error.is_timeout() {
            ProbeError::Timeout
        } else {
            ProbeError::Network
        }
    })?;
    let status = result.status();
    match status.as_u16() {
        401 | 403 => Err(ProbeError::Unauthorized),
        _ if status.is_success() => Ok(result),
        _ => Err(ProbeError::HttpStatus(status.as_u16())),
    }
}

fn media_type(result: &Response) -> Option<&str> {
    result
        .headers()
        .get(header::CONTENT_TYPE)?
        .to_str()
        .ok()?
        .split(';')
        .next()
        .map(str::trim)
}

async fn streamable(client: &Client, url: Url) -> Result<(), ProbeError> {
    let mut result = send(
        client
            .post(url.clone())
            .header(header::ACCEPT, ACCEPT)
            .json(&initialize(STREAMABLE)),
    )
    .await?;
    let session = result.headers().get("mcp-session-id").cloned();
    let protocol = match media_type(&result) {
        Some("application/json") => {
            let mut buffer = Vec::new();
            while let Some(chunk) = result.chunk().await.map_err(|_| ProbeError::Network)? {
                if buffer.len() + chunk.len() > LIMIT {
                    return Err(ProbeError::InvalidResponse);
                }
                buffer.extend_from_slice(&chunk);
            }
            let message =
                serde_json::from_slice(&buffer).map_err(|_| ProbeError::InvalidResponse)?;
            response(&message)?
                .ok_or(ProbeError::InvalidResponse)?
                .to_owned()
        }
        Some("text/event-stream") => read_initialization(&mut Events::new(result)).await?,
        _ => return Err(ProbeError::InvalidResponse),
    };
    let mut notify = client
        .post(url.clone())
        .header(header::ACCEPT, ACCEPT)
        .header("mcp-protocol-version", &protocol)
        .json(&initialized());
    if let Some(id) = &session {
        notify = notify.header("mcp-session-id", id);
    }
    let outcome = send(notify).await.map(|_| ());
    if let Some(id) = session {
        let _ = client
            .delete(url)
            .header("mcp-protocol-version", protocol)
            .header("mcp-session-id", id)
            .timeout(Duration::from_secs(1))
            .send()
            .await;
    }
    outcome
}

async fn legacy_sse(client: &Client, url: Url) -> Result<(), ProbeError> {
    let stream = send(
        client
            .get(url.clone())
            .header(header::ACCEPT, "text/event-stream"),
    )
    .await?;
    if media_type(&stream) != Some("text/event-stream") {
        return Err(ProbeError::InvalidResponse);
    }
    let mut events = Events::new(stream);
    let endpoint = loop {
        let (event, data) = events.next().await?;
        if event == "endpoint" {
            let target = url.join(&data).map_err(|_| ProbeError::InvalidResponse)?;
            if target.origin() != url.origin()
                || !target.username().is_empty()
                || target.password().is_some()
            {
                return Err(ProbeError::InvalidResponse);
            }
            break target;
        }
    };
    send(client.post(endpoint.clone()).json(&initialize(LEGACY))).await?;
    read_initialization(&mut events).await?;
    send(client.post(endpoint).json(&initialized())).await?;
    Ok(())
}

async fn read_initialization(events: &mut Events) -> Result<String, ProbeError> {
    loop {
        let (event, data) = events.next().await?;
        if event == "message" {
            let message = serde_json::from_str(&data).map_err(|_| ProbeError::InvalidResponse)?;
            if let Some(version) = response(&message)? {
                return Ok(version.to_owned());
            }
        }
    }
}

struct Events {
    stream: Response,
    buffer: Vec<u8>,
    bytes: usize,
}

impl Events {
    fn new(stream: Response) -> Self {
        Self {
            stream,
            buffer: Vec::new(),
            bytes: 0,
        }
    }

    async fn next(&mut self) -> Result<(String, String), ProbeError> {
        let mut event = String::from("message");
        let mut data = Vec::new();
        loop {
            let line = self.line().await?;
            if line.is_empty() {
                if !data.is_empty() {
                    return Ok((event, data.join("\n")));
                }
                event = String::from("message");
            } else if let Some((key, value)) = line.split_once(':') {
                let value = value.strip_prefix(' ').unwrap_or(value);
                match key {
                    "event" => event = value.into(),
                    "data" => data.push(value.to_owned()),
                    _ => {}
                }
            }
        }
    }

    async fn line(&mut self) -> Result<String, ProbeError> {
        loop {
            if let Some(end) = self.buffer.iter().position(|&byte| byte == b'\n') {
                let line: Vec<_> = self.buffer.drain(..=end).collect();
                return std::str::from_utf8(&line)
                    .map(|line| line.trim_end_matches(['\r', '\n']).to_owned())
                    .map_err(|_| ProbeError::InvalidResponse);
            }
            let chunk = self
                .stream
                .chunk()
                .await
                .map_err(|_| ProbeError::Network)?
                .ok_or(ProbeError::NoResponse)?;
            self.bytes += chunk.len();
            if self.bytes > LIMIT {
                return Err(ProbeError::InvalidResponse);
            }
            self.buffer.extend_from_slice(&chunk);
        }
    }
}
