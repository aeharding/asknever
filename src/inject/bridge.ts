import { ext } from "../shared/browser.ts";
import type { InterceptEventDetail } from "../shared/types.ts";

const VALID_APIS = new Set([
  "isUVPAA",
  "isConditionalMediation",
  "getClientCapabilities",
  "credentials.create",
  "credentials.get(conditional)",
  "credentials.get(publicKey)",
  "PublicKeyCredential",
]);

window.addEventListener("asknever:intercept", (event: Event) => {
  const detail = (event as CustomEvent<InterceptEventDetail>).detail;
  if (!detail || typeof detail.api !== "string" || !VALID_APIS.has(detail.api)) return;
  const level = detail.level === "strict" ? "strict" : "quiet";
  ext.runtime
    .sendMessage({
      type: "INTERCEPT",
      api: detail.api,
      level,
    })
    .catch(() => {
      // Background worker may be restarting; safe to ignore cosmetic badge event
    });
});
