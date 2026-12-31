export function summary(value: string | undefined) {
  return (value ?? "").replace(
    /(?:authorization|bearer|(?:[\w-]+[_-])?(?:api[_-]?key|token|credential|password|client_secret))["']?\s*(?:[:=]\s*|\s+)["']?(?:bearer\s+)?[^\s"',;}\]]+|\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi,
    "[REDACTED]",
  );
}

// Display the user's question when an agent uses its first message as a title.
// Leave ordinary titles untouched, including a literal product name.
export function sessionTitle(value: string | undefined) {
  const text = summary(value).trim();
  const bare = text.replace(
    /^(?:只读，勿修改或委派。直接简答，勿调用 Synapse。|只读，不改文件或委派，直接简答，无需调用协作工具。|Synapse Task [a-f0-9-]{36}\b)\s*/u,
    "",
  );
  return bare || (text ? "只读问答" : "");
}
