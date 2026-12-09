export function isFirebaseAIPermissionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    msg.includes("firebasevertexai.googleapis.com") &&
    (msg.includes("403") ||
      msg.includes("ACCESS_DENIED") ||
      msg.includes("api-not-enabled") ||
      msg.includes("Permission denied"))
  );
}

export function formatFirebaseAIError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const projectMatch = /projects\/([a-zA-Z0-9-]+)\//.exec(msg);
  const projectId = projectMatch?.[1];

  if (isFirebaseAIPermissionError(error)) {
    const consoleUrl = projectId
      ? `https://console.firebase.google.com/project/${projectId}/ailogic/`
      : "https://console.firebase.google.com/";
    return (
      `Firebase AI Logic (firebasevertexai.googleapis.com) returned 403 ACCESS_DENIED` +
      (projectId ? ` for project '${projectId}'. ` : ". ") +
      `Enable Firebase AI Logic (Gemini Developer API) at ${consoleUrl} (click 'Get started'), ` +
      `ensure your Web API key in Google Cloud Console allows 'Firebase AI Logic API' without blocking it, ` +
      `or set a server-side GEMINI_API_KEY in .env.local as fallback.`
    );
  }

  return msg || "Gemini analysis failed due to an unexpected error.";
}
