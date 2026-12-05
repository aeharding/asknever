import { installWebAuthnGuard } from "./guard-core.ts";
import type { InterceptEventDetail } from "../shared/types.ts";

installWebAuthnGuard(window, "strict", (api, level) => {
  const detail: InterceptEventDetail = { api, level, timestamp: Date.now() };
  try {
    window.dispatchEvent(new CustomEvent("asknever:intercept", { detail }));
  } catch {
    // Ignore if page froze CustomEvent
  }
});
