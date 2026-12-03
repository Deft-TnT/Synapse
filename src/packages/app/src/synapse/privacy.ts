export function summary(value: string | undefined) {
  return (value ?? "").replace(
    /(?:authorization|bearer|(?:[\w-]+[_-])?(?:api[_-]?key|token|credential|password|client_secret))["']?\s*(?:[:=]\s*|\s+)["']?(?:bearer\s+)?[^\s"',;}\]]+|\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi,
    "[REDACTED]",
  );
}
