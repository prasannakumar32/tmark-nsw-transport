export async function requestJson(url, options, serviceName) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15_000),
  });
  const responseText = await response.text();
  if (!response.ok) {
    const error = new Error(`${serviceName} request failed (${response.status}): ${responseText.slice(0, 300)}`);
    error.status = response.status;
    if (response.status === 429) {
      const retryAfter = response.headers.get("retry-after");
      const retryAfterSeconds = Number(retryAfter);
      if (retryAfter && Number.isFinite(retryAfterSeconds)) {
        error.retryAfterMilliseconds = Math.max(retryAfterSeconds * 1000, 0);
      } else if (retryAfter) {
        const retryAt = Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) error.retryAfterMilliseconds = Math.max(retryAt - Date.now(), 0);
      }
    }
    throw error;
  }
  return responseText ? JSON.parse(responseText) : null;
}
