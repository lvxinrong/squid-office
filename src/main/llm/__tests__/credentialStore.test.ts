import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createFileCredentialStore,
  MAX_API_KEY_CHARS,
  type CredentialEncryption,
  type CredentialStore
} from "../credentialStore";
import { LLMError } from "../errors";

const KEY_ONE = "sk-test-fake-credential-one-0001";
const KEY_TWO = "sk-test-fake-credential-two-0002";

function isLLMErrorCode(code: string): (error: unknown) => boolean {
  return (error: unknown) => {
    assert.ok(error instanceof LLMError, "应抛出 LLMError");
    assert.equal(error.code, code);
    return true;
  };
}

class FakeEncryption implements CredentialEncryption {
  available = true;
  failEncrypt = false;
  failDecrypt = false;
  encryptCalls = 0;
  decryptCalls = 0;
  lastCiphertext: Buffer | null = null;

  isEncryptionAvailable(): boolean {
    return this.available;
  }

  encryptString(plainText: string): Buffer {
    this.encryptCalls += 1;
    if (this.failEncrypt) throw new Error(`encrypt failure includes ${plainText}`);
    const plain = Buffer.from(plainText, "utf8");
    const cipher = Buffer.alloc(plain.length + 8);
    cipher.write("FAKEENC1", 0, "ascii");
    for (let index = 0; index < plain.length; index += 1) {
      cipher[8 + index] = (plain[index] ?? 0) ^ 0xa5;
    }
    this.lastCiphertext = Buffer.from(cipher);
    return cipher;
  }

  decryptString(encrypted: Buffer): string {
    this.decryptCalls += 1;
    const plain = this.#decode(encrypted);
    if (this.failDecrypt) throw new Error(`decrypt failure includes ${plain}`);
    return plain;
  }

  #decode(encrypted: Buffer): string {
    if (encrypted.length < 8 || encrypted.subarray(0, 8).toString("ascii") !== "FAKEENC1") {
      throw new Error("invalid ciphertext");
    }
    const bytes = Buffer.alloc(encrypted.length - 8);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = (encrypted[8 + index] ?? 0) ^ 0xa5;
    }
    return bytes.toString("utf8");
  }
}

interface StoreFixture {
  readonly dir: string;
  readonly filePath: string;
  readonly encryption: FakeEncryption;
  readonly store: CredentialStore;
}

async function withStore(run: (fixture: StoreFixture) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "squid-llm-credentials-"));
  const encryption = new FakeEncryption();
  const filePath = join(dir, "credentials", "deepseek-api-key.bin");
  const store = createFileCredentialStore({ filePath, encryption });
  try {
    await run({ dir, filePath, encryption, store });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("凭据：初始未配置；保存后只写密文；可更换、读回、删除且幂等", async () => {
  await withStore(async ({ filePath, encryption, store }) => {
    assert.deepEqual(await store.getStatus(), {
      configured: false,
      encryptionAvailable: true
    });
    assert.equal(await store.isConfigured(), false);
    await assert.rejects(
      store.withApiKey(async () => "never"),
      isLLMErrorCode("not-configured")
    );

    await store.saveApiKey(KEY_ONE);
    assert.equal(await store.isConfigured(), true);
    assert.deepEqual(await store.getStatus(), {
      configured: true,
      encryptionAvailable: true
    });

    const ciphertext = await readFile(filePath);
    assert.ok(ciphertext.length > 0);
    assert.ok(!ciphertext.includes(Buffer.from(KEY_ONE, "utf8")), "明文不得落盘");
    assert.ok(!ciphertext.toString("utf8").includes(KEY_ONE));
    assert.deepEqual(ciphertext, encryption.lastCiphertext);
    if (process.platform !== "win32") {
      assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    }
    assert.deepEqual(await readdir(dirname(filePath)), ["deepseek-api-key.bin"]);

    const seen: string[] = [];
    const returned = await store.withApiKey(async (apiKey) => {
      seen.push(apiKey);
      return apiKey.length;
    });
    assert.equal(returned, KEY_ONE.length);
    assert.deepEqual(seen, [KEY_ONE]);

    await store.saveApiKey(KEY_TWO); // replace
    assert.equal(await store.withApiKey(async (apiKey) => apiKey), KEY_TWO);
    const replaced = await readFile(filePath);
    assert.ok(!replaced.includes(Buffer.from(KEY_ONE)));
    assert.ok(!replaced.includes(Buffer.from(KEY_TWO)));

    await store.deleteApiKey();
    await store.deleteApiKey();
    assert.equal(await store.isConfigured(), false);
    await assert.rejects(
      store.withApiKey(async () => "never"),
      isLLMErrorCode("not-configured")
    );
  });
});

test("凭据：加密不可用时拒绝保存和读取，绝不降级为明文", async () => {
  await withStore(async ({ filePath, encryption, store }) => {
    encryption.available = false;
    await assert.rejects(
      store.saveApiKey(KEY_ONE),
      isLLMErrorCode("credential-store-error")
    );
    assert.equal(await store.isConfigured(), false);
    assert.deepEqual(await store.getStatus(), {
      configured: false,
      encryptionAvailable: false
    });
    await assert.rejects(readFile(filePath), { code: "ENOENT" });

    encryption.available = true;
    await store.saveApiKey(KEY_ONE);
    const before = await readFile(filePath);

    encryption.available = false;
    assert.deepEqual(await store.getStatus(), {
      configured: true,
      encryptionAvailable: false
    });
    await assert.rejects(
      store.withApiKey(async () => "never"),
      isLLMErrorCode("credential-store-error")
    );
    assert.deepEqual(await readFile(filePath), before, "读取失败不能改写文件");
    const validation = await store.validate(async () => undefined);
    assert.equal(validation.ok, false);
    if (!validation.ok) assert.equal(validation.error.code, "credential-store-error");

    encryption.available = true;
    await store.deleteApiKey();
  });
});

test("凭据：解密失败、密文损坏、加密失败都只给安全错误，不泄露密钥", async () => {
  await withStore(async ({ filePath, encryption, store }) => {
    await store.saveApiKey(KEY_ONE);

    encryption.failDecrypt = true;
    let caught: unknown;
    try {
      await store.withApiKey(async () => "never");
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof LLMError);
    assert.equal(caught.code, "credential-store-error");
    assert.ok(!caught.message.includes(KEY_ONE));
    assert.ok(!JSON.stringify(caught.toInfo()).includes(KEY_ONE));
    encryption.failDecrypt = false;

    await writeFile(filePath, Buffer.from("not-a-valid-ciphertext"));
    await assert.rejects(
      store.withApiKey(async () => "never"),
      isLLMErrorCode("credential-store-error")
    );
    const validation = await store.validate(async () => undefined);
    assert.equal(validation.ok, false);
    if (!validation.ok) assert.equal(validation.error.code, "credential-store-error");

    encryption.failEncrypt = true;
    let saveCaught: unknown;
    try {
      await store.saveApiKey(KEY_TWO);
    } catch (error) {
      saveCaught = error;
    }
    assert.ok(saveCaught instanceof LLMError);
    assert.equal(saveCaught.code, "credential-store-error");
    assert.ok(!saveCaught.message.includes(KEY_TWO));
    assert.ok(!JSON.stringify(saveCaught.toInfo()).includes(KEY_TWO));
  });
});

test("凭据：validate 返回安全结果；校验器异常不会把密钥带进 error info", async () => {
  await withStore(async ({ store }) => {
    await store.saveApiKey(KEY_ONE);

    let received: string | null = null;
    const ok = await store.validate(async (apiKey) => {
      received = apiKey;
    });
    assert.deepEqual(ok, { ok: true });
    assert.equal(received, KEY_ONE);

    const invalid = await store.validate(async () => {
      throw new LLMError("invalid-api-key");
    });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) {
      assert.equal(invalid.error.code, "invalid-api-key");
      assert.equal(invalid.error.retryable, false);
    }
    assert.ok(!JSON.stringify(invalid).includes(KEY_ONE));

    const unknown = await store.validate(async () => {
      throw new Error(`provider exploded with ${KEY_ONE}`);
    });
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.error.code, "unknown-error");
    assert.ok(!JSON.stringify(unknown).includes(KEY_ONE));

    await store.deleteApiKey();
    const missing = await store.validate(async () => undefined);
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.error.code, "not-configured");
  });
});

test("凭据：空值、含空白、超长密钥被拒绝且不落盘，错误不包含输入", async () => {
  await withStore(async ({ filePath, store }) => {
    const badKeys = ["", "   ", "sk-test with space", "x".repeat(MAX_API_KEY_CHARS + 1)];
    for (const key of badKeys) {
      let caught: unknown;
      try {
        await store.saveApiKey(key);
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof LLMError);
      assert.equal(caught.code, "invalid-request");
      if (key.length > 0) assert.ok(!caught.message.includes(key));
    }
    assert.equal(await store.isConfigured(), false);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  });
});
