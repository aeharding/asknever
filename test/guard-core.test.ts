import assert from "node:assert/strict";
import test from "node:test";
import { installWebAuthnGuard, type GuardTargetGlobal } from "../src/inject/guard-core.ts";

function makeFakeWindow() {
  let createCalls = 0;
  let getCalls = 0;

  class FakeCredentialsContainer {
    async create(options: unknown) {
      createCalls++;
      return { kind: "created", options };
    }
    async get(options: unknown) {
      getCalls++;
      return { kind: "got", options };
    }
  }

  class FakePublicKeyCredential {
    static async isUserVerifyingPlatformAuthenticatorAvailable() {
      return true;
    }
    static async isConditionalMediationAvailable() {
      return true;
    }
    static async getClientCapabilities() {
      return {
        userVerifyingPlatformAuthenticator: true,
        passkeyPlatformAuthenticator: true,
        conditionalGet: true,
        conditionalCreate: true,
        hybridTransport: true,
        relatedOrigins: true,
      };
    }
  }

  const win: GuardTargetGlobal = {
    PublicKeyCredential: FakePublicKeyCredential,
    CredentialsContainer: FakeCredentialsContainer,
    navigator: { credentials: new FakeCredentialsContainer() },
    DOMException,
  };

  return {
    win,
    getCounts: () => ({ createCalls, getCalls }),
  };
}

test("Quiet mode silences probes, conditional get, and create while allowing explicit sign-in and non-WebAuthn", async () => {
  const { win, getCounts } = makeFakeWindow();
  const intercepted: string[] = [];

  assert.equal(
    installWebAuthnGuard(win, "quiet", (api) => intercepted.push(api)),
    true,
  );
  // Idempotent second call does nothing
  assert.equal(installWebAuthnGuard(win, "quiet"), false);

  // Capability probes all report false for nag/enrollment features
  assert.equal(await win.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(), false);
  assert.equal(await win.PublicKeyCredential.isConditionalMediationAvailable(), false);
  const caps = await win.PublicKeyCredential.getClientCapabilities();
  assert.equal(caps.userVerifyingPlatformAuthenticator, false);
  assert.equal(caps.passkeyPlatformAuthenticator, false);
  assert.equal(caps.conditionalGet, false);
  assert.equal(caps.conditionalCreate, false);
  assert.equal(caps.hybridTransport, false);
  assert.equal(caps.relatedOrigins, true); // non-nag capability preserved

  // Passkey creation blocked with NotAllowedError
  await assert.rejects(
    () => win.navigator!.credentials.create({ publicKey: { challenge: new Uint8Array(4) } }),
    (err: Error) => err.name === "NotAllowedError",
  );

  // Conditional mediation get (autofill nag) blocked with NotAllowedError
  await assert.rejects(
    () =>
      win.navigator!.credentials.get({
        mediation: "conditional",
        publicKey: { challenge: new Uint8Array(4) },
      }),
    (err: Error) => err.name === "NotAllowedError",
  );

  // Explicit user-clicked passkey sign-in passes right through!
  const explicit = await win.navigator!.credentials.get({
    publicKey: { challenge: new Uint8Array(4) },
  });
  assert.equal(explicit.kind, "got");

  // Non-WebAuthn credential calls (e.g. password / federated) pass through untouched!
  const pwCreate = await win.navigator!.credentials.create({ password: { id: "u" } });
  assert.equal(pwCreate.kind, "created");
  const pwGet = await win.navigator!.credentials.get({ password: true });
  assert.equal(pwGet.kind, "got");

  assert.deepEqual(getCounts(), { createCalls: 1, getCalls: 2 });
  assert.deepEqual(intercepted, [
    "isUVPAA",
    "isConditionalMediation",
    "getClientCapabilities",
    "credentials.create",
    "credentials.get(conditional)",
  ]);
});

test("Strict mode hides PublicKeyCredential and blocks all WebAuthn create and get", async () => {
  const { win, getCounts } = makeFakeWindow();
  const intercepted: string[] = [];

  assert.equal(
    installWebAuthnGuard(win, "strict", (api) => intercepted.push(api)),
    true,
  );

  assert.equal(win.PublicKeyCredential, undefined);
  assert.equal("PublicKeyCredential" in win, false);

  await assert.rejects(
    () => win.navigator!.credentials.create({ publicKey: {} }),
    (err: Error) => err.name === "NotAllowedError",
  );
  await assert.rejects(
    () => win.navigator!.credentials.get({ publicKey: {} }),
    (err: Error) => err.name === "NotAllowedError",
  );

  // Non-WebAuthn calls still work
  const pw = await win.navigator!.credentials.get({ password: true });
  assert.equal(pw.kind, "got");
  assert.deepEqual(getCounts(), { createCalls: 0, getCalls: 1 });
  assert.deepEqual(intercepted, ["credentials.create", "credentials.get(publicKey)"]);
});
