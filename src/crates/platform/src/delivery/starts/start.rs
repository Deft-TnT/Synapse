//! One start per request identity: its receipt is saved as uncertain before
//! the client is asked, so a retry returns that receipt instead of starting
//! a second session.
use super::*;
use crate::delivery::journal::digest;
use serde_json::json;

impl SessionStarts {
    pub fn start(&self, request: StartRequest) -> Result<StartReceipt> {
        self.start_with(request, &self.offers)
    }
    /// Starts in one of `offers` instead of the phone's.
    pub fn start_with(&self, request: StartRequest, offers: &[StartOffer]) -> Result<StartReceipt> {
        self.start_as(request, offers, By::default())
    }
    /// Starts for `by`, which is no part of the request: the same request is
    /// one start whoever asks. `start` and `start_with` say nothing of it.
    pub fn start_as(
        &self,
        request: StartRequest,
        offers: &[StartOffer],
        by: By,
    ) -> Result<StartReceipt> {
        self.start_in(request, offers, by, None)
    }

    /// The Synapse host has validated the caller, task and dispatch reservation.
    /// The legacy start entry points still require an offered directory.
    pub fn start_delegated_deepseek(&self, mut request: StartRequest) -> Result<StartReceipt> {
        if request.provider != Provider::DeepSeek {
            return Err(Failure::InvalidInput(
                "协作入口仅接受 DeepSeek Harness 新会话".into(),
            ));
        }
        let asked = Path::new(&request.folder);
        let folder = local_project(asked)?;
        let key = project_key(&folder)?;
        if project_key(asked)? != key {
            return Err(Failure::Rejected(
                "项目路径已指向其他目录，请重新确认".into(),
            ));
        }
        request.folder = key;
        self.start_in(request, &[], By::Agent, Some(folder))
    }

    pub fn resume_delegated_deepseek(
        &self,
        request: StartRequest,
        session: &str,
    ) -> Result<StartReceipt> {
        check_open(
            self.access,
            Provider::DeepSeek,
            Use::Messages,
            Asked {
                by: By::Agent,
                agent: None,
            },
        )?;
        self.deepseek
            .as_ref()
            .ok_or_else(|| Failure::Unavailable("DeepSeek Harness 会话插件未连接".into()))?
            .resume(request, session)
    }

    fn start_in(
        &self,
        request: StartRequest,
        offers: &[StartOffer],
        by: By,
        delegated: Option<PathBuf>,
    ) -> Result<StartReceipt> {
        if request.provider.abilities().starts == crate::delivery::Starts::Nobody {
            return Err(Failure::Unsupported(format!(
                "Agent HUD does not start {} sessions",
                request.provider.as_str()
            )));
        }
        if !valid_uuid(&request.request_id)
            || request.text.trim().is_empty()
            || request.text.trim_start().starts_with('/')
            || request.text.len() > 1024 * 1024
        {
            return Err(Failure::InvalidInput(
                "Invalid new-session prompt or request identity".into(),
            ));
        }
        let key = receipt_path(&self.receipts, request.provider, &request.request_id);
        let fingerprint =
            digest(&serde_json::to_vec(&request).map_err(|e| Failure::Protocol(e.to_string()))?);
        if let Ok(bytes) = fs::read(&key) {
            let value: Value =
                serde_json::from_slice(&bytes).map_err(|e| Failure::Protocol(e.to_string()))?;
            if value["fingerprint"] != fingerprint {
                return Err(Failure::IdentityConflict);
            }
            return serde_json::from_value(value["receipt"].clone())
                .map_err(|e| Failure::Protocol(e.to_string()));
        }
        let asked = Asked { by, agent: None };
        check_open(self.access, request.provider, Use::Starts, asked)?;
        let mut request = request;
        if request.provider == Provider::Codex
            && (request.model.is_some() || request.reasoning_effort.is_some())
            && !self.model_at_start(Provider::Codex)
        {
            return Err(Failure::Unsupported(
                "Codex Desktop runs a new thread's first message in its own model and reasoning effort".into(),
            ));
        }
        if let Some(effort) = request.reasoning_effort.as_deref() {
            if !self.effort_at_start(request.provider) {
                return Err(Failure::Unsupported(format!(
                    "A new {} session cannot choose an independent reasoning effort",
                    request.provider.as_str()
                )));
            }
            if effort.trim().is_empty() {
                return Err(Failure::InvalidInput(
                    "reasoningEffort must be a non-empty string".into(),
                ));
            }
            if request.provider == Provider::Claude {
                let executable = self
                    .config
                    .claude_executable
                    .as_ref()
                    .ok_or_else(|| Failure::Unavailable("Claude CLI".into()))?;
                let out =
                    self.runner
                        .run(&self.plan(executable, vec!["--help".into()], None, 8))?;
                let text = String::from_utf8_lossy(&out.stdout);
                let options = text
                    .split_once("--effort <level>")
                    .and_then(|(_, s)| s.split_once('('))
                    .and_then(|(_, s)| s.split_once(')'))
                    .map(|(s, _)| s);
                if out.code != Some(0)
                    || !options.is_some_and(|s| s.split(',').any(|v| v.trim() == effort))
                {
                    return Err(Failure::Unsupported(
                        "The installed Claude CLI does not advertise this effort".into(),
                    ));
                }
            } else if delegated.is_none() {
                let selected = self
                    .models(request.provider)?
                    .select(request.model.as_deref(), Some(effort))
                    .map_err(Failure::InvalidInput)?;
                request.model = selected.model;
                request.reasoning_effort = selected.reasoning_effort;
            }
        }
        let independent = request.folder.is_empty();
        let folder = match delegated {
            Some(folder) => folder,
            None => self.checked_offer(&request, offers)?,
        };
        if independent {
            if request.provider == Provider::Claude {
                self.trust_task_folder()?;
            }
        } else if !self.accepts(request.provider, &folder) {
            return Err(Failure::Rejected(
                "The client's workspace trust no longer accepts this folder".into(),
            ));
        }
        let codex_project = if request.provider == Provider::Codex {
            self.codex_start_project(&folder, &request)?
        } else {
            None
        };
        let mut receipt = StartReceipt {
            provider: request.provider,
            request_id: request.request_id.clone(),
            session_id: None,
            thread_id: None,
            state: "uncertain".into(),
            reason: Some("Creation attempt recorded; no client identity confirmed".into()),
            job_id: None,
            handoff_pending: false,
        };
        let intent = json!({"fingerprint":fingerprint,"receipt":receipt});
        {
            use std::io::Write;
            match host::new_file_options().open(&key) {
                Ok(mut file) => {
                    file.write_all(
                        &serde_json::to_vec(&intent)
                            .map_err(|e| Failure::Protocol(e.to_string()))?,
                    )?;
                    file.sync_all()?;
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    let prior: Value = serde_json::from_slice(&fs::read(&key)?)
                        .map_err(|_| Failure::AcceptanceUncertain)?;
                    if prior["fingerprint"] != fingerprint {
                        return Err(Failure::IdentityConflict);
                    }
                    return serde_json::from_value(prior["receipt"].clone())
                        .map_err(|_| Failure::AcceptanceUncertain);
                }
                Err(error) => return Err(error.into()),
            }
        }
        let created = independent && !folder.exists();
        if independent {
            private_dir(&folder)?;
        }
        let result = match request.provider {
            Provider::Claude => self.start_claude(&folder, &request),
            Provider::Codex => self.start_codex(&folder, &request, codex_project.as_deref()),
            Provider::Antigravity => self.start_antigravity(&folder, &request),
            Provider::DeepSeek => self.start_deepseek(&folder, &request),
            Provider::Pi => self.start_pi(&folder, &request),
            Provider::OpenCode => self.start_opencode(&folder, &request),
            provider if provider.over_acp() => self.start_over_acp(&folder, &request),
            Provider::Cursor
            | Provider::Trae
            | Provider::WorkBuddy
            | Provider::ZCode
            | Provider::Qoder
            | Provider::Kimi => Err(Failure::Unsupported(format!(
                "Agent HUD does not start {} sessions",
                request.provider.as_str()
            ))),
        };
        match result {
            Ok(value) => receipt = value,
            Err(error) => {
                receipt.state =
                    if matches!(error, Failure::AcceptanceUncertain | Failure::TimedOut) {
                        "uncertain"
                    } else {
                        "rejected"
                    }
                    .into();
                receipt.reason = Some(error.to_string());
                if created && receipt.state == "rejected" {
                    let _ = fs::remove_dir(&folder);
                }
            }
        }
        atomic_json(&key, &json!({"fingerprint":fingerprint,"receipt":receipt}))?;
        Ok(receipt)
    }

    fn checked_offer(&self, request: &StartRequest, offers: &[StartOffer]) -> Result<PathBuf> {
        let offer = offers
            .iter()
            .find(|offer| offer.provider == request.provider)
            .ok_or_else(|| {
                Failure::Unavailable(
                    "This client currently offers no project or independent task".into(),
                )
            })?;
        if request.folder.is_empty() {
            if !offer.without_folder {
                return Err(Failure::Rejected(
                    "Independent tasks are not offered".into(),
                ));
            }
            return Ok(self
                .config
                .task_root
                .join(request.provider.as_str())
                .join(&request.request_id));
        }
        if !self.matches_offered_folder(offer, &request.folder) {
            return Err(Failure::Rejected(
                "Only an offered project folder may be selected".into(),
            ));
        }
        self.project_folder(&request.folder)
            .filter(|path| path.is_dir())
            .ok_or_else(|| Failure::Unavailable("The offered folder no longer exists".into()))
    }
}

fn receipt_path(receipts: &Path, provider: Provider, request_id: &str) -> PathBuf {
    receipts.join(format!("start-{provider:?}-{request_id}.json"))
}
/// Replaces a start's receipt and keeps the request fingerprint beside it.
pub(super) fn save_receipt(receipts: &Path, receipt: &StartReceipt) -> Result<()> {
    let key = receipt_path(receipts, receipt.provider, &receipt.request_id);
    let mut value = read_json(&key);
    if !value.is_object() || value["fingerprint"].as_str().is_none() {
        return Err(Failure::Protocol("Start receipt".into()));
    }
    value["receipt"] =
        serde_json::to_value(receipt).map_err(|e| Failure::Protocol(e.to_string()))?;
    atomic_json(&key, &value)
}
