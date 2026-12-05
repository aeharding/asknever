import assert from "node:assert/strict";
import test from "node:test";
import { disableWebAuthn, type GuardTargetGlobal } from "../src/inject/guard-core.ts";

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

  class FakePublicKeyCredential {}
  class FakeAuthResp {}

  const win: GuardTargetGlobal = {
    PublicKeyCredential: FakePublicKeyCredential,
    AuthenticatorResponse: FakeAuthResp,
    AuthenticatorAttestationResponse: FakeAuthResp,
    AuthenticatorAssertionResponse: FakeAuthResp,
    CredentialsContainer: FakeCredentialsContainer,
    navigator: { credentials: new FakeCredentialsContainer() },
    DOMException,
  };

  return {
    win,
    getCounts: () => ({ createCalls, getCalls }),
  };
}

test("disableWebAuthn hides WebAuthn globals, blocks TOCTOU getters, strips err.stack, and preserves native method metadata", async () => {
  const { win, getCounts } = makeFakeWindow();

  assert.equal(disableWebAuthn(win), true);
  assert.equal(disableWebAuthn(win), false);

  // All WebAuthn globals removed
  assert.equal("PublicKeyCredential" in win, false);
  assert.equal("AuthenticatorResponse" in win, false);
  assert.equal("AuthenticatorAttestationResponse" in win, false);
  assert.equal("AuthenticatorAssertionResponse" in win, false);

  // Zero symbols added to window
  assert.deepEqual(Object.getOwnPropertySymbols(win), []);

  // Native WebIDL method metadata preserved (.name, .length, non-constructible)
  assert.equal(win.CredentialsContainer!.prototype.create.name, "create");
  assert.equal(win.CredentialsContainer!.prototype.create.length, 0);
  assert.equal(win.CredentialsContainer!.prototype.get.name, "get");
  assert.equal(win.CredentialsContainer!.prototype.get.length, 0);
  assert.throws(() => new win.CredentialsContainer!.prototype.create(), TypeError);

  // Rejects create & get with generic NotSupportedError and stripped stack
  await assert.rejects(
    () => win.navigator!.credentials.create({ publicKey: { challenge: new Uint8Array(4) } }),
    (err: Error) => {
      assert.equal(err.name, "NotSupportedError");
      assert.equal(err.message, "The operation is not supported.");
      assert.equal(err.stack, "");
      return true;
    },
  );

  // Closes getter TOCTOU bypass ({ get publicKey() { return n++ ? real : undefined; } })
  let reads = 0;
  const toctouOptions = {
    get publicKey() {
      return reads++ > 0 ? { challenge: new Uint8Array(4) } : undefined;
    },
  };
  await assert.rejects(
    () => win.navigator!.credentials.create(toctouOptions),
    (err: Error) => err.name === "NotSupportedError",
  );

  await assert.rejects(
    () => win.navigator!.credentials.get({ publicKey: { challenge: new Uint8Array(4) } }),
    (err: Error) => err.name === "NotSupportedError" && err.stack === "",
  );

  // Non-WebAuthn credential calls pass straight through untouched
  const pwCreate = await win.navigator!.credentials.create({ password: { id: "u" } });
  const pwGet = await win.navigator!.credentials.get({ password: true });
  assert.equal(pwCreate.kind, "created");
  assert.equal(pwGet.kind, "got");
  assert.deepEqual(getCounts(), { createCalls: 1, getCalls: 1 });
});
