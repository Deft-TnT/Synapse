use super::*;
use crate::delivery::{Provider, StartReceipt, StartRequest};
use std::time::{Duration, Instant};

impl DeepSeekChannel {
    pub(in crate::delivery) fn resume(
        &self,
        request: StartRequest,
        session: &str,
    ) -> Result<StartReceipt> {
        let session = bare(session);
        let now = SystemTime::now();
        if !self.runs(session, now) {
            return Err(Failure::Unavailable(
                "DeepSeek Harness 原会话未连接会话插件".into(),
            ));
        }
        let mut model = request.model;
        if model.is_none() && request.reasoning_effort.is_some() {
            model = self.models(now)?.default;
        }
        let mut choice = selection(model.as_deref(), request.reasoning_effort.as_deref())?;
        if let Some(selected) = choice.as_mut() {
            selected["expectedFolder"] = serde_json::json!(request.folder);
        }
        if choice.is_some() && self.0.channel_version(session) < MODEL_VERSION {
            return Err(Failure::Unsupported(OLD_PLUGIN.into()));
        }
        if self
            .0
            .outcome(session, &request.request_id)
            .map_err(failure)?
            .is_none()
        {
            self.0
                .leave(
                    session,
                    &request.request_id,
                    &request.text,
                    choice.as_ref(),
                    now,
                )
                .map_err(failure)?;
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        let (state, reason) = loop {
            if let Some(outcome) = self
                .0
                .outcome(session, &request.request_id)
                .map_err(failure)?
            {
                if outcome["startedAt"].is_number() {
                    break ("started", None);
                }
                if let Some(reason) = outcome["refused"].as_str() {
                    break ("rejected", Some(reason.to_owned()));
                }
            }
            if Instant::now() >= deadline {
                break (
                    "uncertain",
                    Some("DeepSeek Harness 尚未确认原会话投递".into()),
                );
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        Ok(StartReceipt {
            provider: Provider::DeepSeek,
            request_id: request.request_id,
            session_id: Some(format!("deepseek:{session}")),
            thread_id: None,
            state: state.into(),
            reason,
            job_id: None,
            handoff_pending: false,
        })
    }
}
