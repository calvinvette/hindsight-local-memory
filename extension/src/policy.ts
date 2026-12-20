export type CaptureCategory = 'editor' | 'workspace' | 'debugger';
export type Feature = 'capture' | 'chatImport' | 'chatHistory' | 'write' | CaptureCategory;

export interface PolicyInput {
  disabledFeatures: readonly string[];
  captureEnabled: boolean;
  chatImportEnabled: boolean;
  workspaceTrusted: boolean;
  editorCaptureEnabled: boolean;
  workspaceCaptureEnabled: boolean;
  debuggerCaptureEnabled: boolean;
}

export type Decision = { ok: true } | { ok: false; reason: string };

const ok: Decision = { ok: true };

function disabled(input: PolicyInput, feature: Feature): boolean {
  return input.disabledFeatures.includes(feature);
}

/** Anything that writes to memory: saved notes, selections, imported chats. */
export function checkWrite(input: PolicyInput): Decision {
  if (disabled(input, 'write')) {
    return { ok: false, reason: 'Writing to memory is disabled by policy (hlm.policy.disabledFeatures).' };
  }
  if (disabled(input, 'capture')) {
    return { ok: false, reason: 'Capture is disabled by policy (hlm.policy.disabledFeatures).' };
  }
  if (!input.captureEnabled) {
    return { ok: false, reason: 'Capture is off. Turn on "hlm.capture.enabled" to save to memory.' };
  }
  if (!input.workspaceTrusted) {
    return { ok: false, reason: 'Writing to memory is disabled in an untrusted workspace.' };
  }
  return ok;
}

export function checkChatImport(input: PolicyInput): Decision {
  if (disabled(input, 'chatImport')) {
    return { ok: false, reason: 'Chat import is disabled by policy (hlm.policy.disabledFeatures).' };
  }
  const write = checkWrite(input);
  if (!write.ok) {
    return write;
  }
  if (!input.chatImportEnabled) {
    return { ok: false, reason: 'Chat import is off. Turn on "hlm.chatImport.enabled" to import chats.' };
  }
  return ok;
}

export function checkCaptureCategory(input: PolicyInput, category: CaptureCategory): Decision {
  const write = checkWrite(input);
  if (!write.ok) {
    return write;
  }
  if (disabled(input, category)) {
    return { ok: false, reason: `${category} capture is disabled by policy (hlm.policy.disabledFeatures).` };
  }
  const enabled = {
    editor: input.editorCaptureEnabled,
    workspace: input.workspaceCaptureEnabled,
    debugger: input.debuggerCaptureEnabled,
  }[category];
  if (!enabled) {
    return { ok: false, reason: `${category} capture is off. Enable its HLM capture setting first.` };
  }
  return ok;
}

/** Reserved for Tier 3 on-disk history reading; it has no effect until Phase 7. */
export function checkChatHistory(input: PolicyInput): Decision {
  if (disabled(input, 'chatHistory')) {
    return { ok: false, reason: 'Reading chat history from disk is disabled by policy.' };
  }
  return { ok: false, reason: 'Reading chat history from disk is not implemented yet.' };
}
