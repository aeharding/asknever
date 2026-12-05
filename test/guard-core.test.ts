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

  class FakePublicKeyCredential {
    static async isUserVerifyingPlatformAuthenticatorAvailable() {
      return true;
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

test("disableWebAuthn removes PublicKeyCredential, rejects publicKey calls cleanly, and leaks zero extension info", async () => {
  const { win, getCounts } = makeFakeWindow();

  assert.equal(disableWebAuthn(win), true);
  // Idempotent second call
  assert.equal(disableWebAuthn(win), false);

  // PublicKeyCredential completely absent
  assert.equal(win.PublicKeyCredential, undefined);
  assert.equal("PublicKeyCredential" in win, false);

  // Zero symbols or extra properties added to window (unfingerprintable!)
  assert.deepEqual(Object.getOwnPropertySymbols(win), []);

  // Both create and get for publicKey reject with generic spec-standard NotSupportedError
  await assert.rejects(
    () => win.navigator!.credentials.create({ publicKey: { challenge: new Uint8Array(4) } }),
    (err: Error) => {
      assert.equal(err.name, "NotSupportedError");
      assert.equal(err.message, "The operation is not supported.");
      assert.ok(!err.message.toLowerCase().includes("asknever"));
      return true;
    },
  );

  await assert.rejects(
    () => win.navigator!.credentials.get({ publicKey: { challenge: new Uint8Array(4) } }),
    (err: Error) => {
      assert.equal(err.name, "NotSupportedError");
      assert.equal(err.message, "The operation is not supported.");
      assert.ok(!err.message.toLowerCase().includes("asknever"));
      return true;
    },
  );

  // Non-WebAuthn credential calls pass straight through untouched
  const pwCreate = await win.navigator!.credentials.create({ password: { id: "u" } });
  const pwGet = await win.navigator!.credentials.get({ password: true });
  assert.equal(pwCreate.kind, "created");
  assert.equal(pwGet.kind, "got");
  assert.deepEqual(getCounts(), { createCalls: 1, getCalls: 1 });
});
