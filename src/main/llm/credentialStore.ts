import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { dirname } from "node:path";
import type {
  LLMCredentialStatus,
  LLMCredentialValidation
} from "../../shared/llm";
import { LLMError, toLLMError } from "./errors";

export const MAX_API_KEY_CHARS = 512;

/**
 * 对 Electron safeStorage 的最小抽象。生产适配器见
 * electronCredentialStore.ts；测试使用虚构的加密实现。
 */
export interface CredentialEncryption {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface FileCredentialStoreOptions {
  readonly filePath: string;
  readonly encryption: CredentialEncryption;
}

/**
 * 密钥存储只在主进程内使用。没有读取明文密钥的公开 getter；唯一会把明文交给
 * 调用方的入口是 withApiKey(consumer)，由 provider 调用。永远不要把它暴露
 * 给 preload / 渲染进程。
 */
export interface CredentialStore {
  getStatus(): Promise<LLMCredentialStatus>;
  /** 只判断是否存在加密凭据，不解密。 */
  isConfigured(): Promise<boolean>;
  /** 保存或更换密钥。已有密文会被原子替换。 */
  saveApiKey(apiKey: string): Promise<void>;
  /** 删除密钥；文件不存在时也成功。 */
  deleteApiKey(): Promise<void>;
  /** 仅在主进程内部把明文临时交给一次回调，不缓存。 */
  withApiKey<T>(consumer: (apiKey: string) => Promise<T>): Promise<T>;
  /** 临时解密并调用校验器；返回可安全展示的成功/失败结果。 */
  validate(validator: (apiKey: string) => Promise<void>): Promise<LLMCredentialValidation>;
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

function normalizeApiKey(apiKey: string): string {
  const trimmed = typeof apiKey === "string" ? apiKey.trim() : "";
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_API_KEY_CHARS ||
    /\s/.test(trimmed)
  ) {
    throw new LLMError(
      "invalid-request",
      `API Key 不能为空、不能包含空白字符，且长度不能超过 ${MAX_API_KEY_CHARS} 个字符。`
    );
  }
  return trimmed;
}

/**
 * Store one encrypted credential in a dedicated binary file. The file contains
 * only the bytes returned by the Electron safeStorage-compatible backend.
 * There is deliberately no plaintext fallback: if encryption is unavailable,
 * every read/write fails with credential-store-error.
 */
export class FileCredentialStore implements CredentialStore {
  readonly #filePath: string;
  readonly #encryption: CredentialEncryption;

  constructor(options: FileCredentialStoreOptions) {
    this.#filePath = options.filePath;
    this.#encryption = options.encryption;
  }

  async getStatus(): Promise<LLMCredentialStatus> {
    const configured = await this.isConfigured();
    let encryptionAvailable = false;
    try {
      encryptionAvailable = this.#encryption.isEncryptionAvailable();
    } catch {
      encryptionAvailable = false;
    }
    return { configured, encryptionAvailable };
  }

  async isConfigured(): Promise<boolean> {
    try {
      await stat(this.#filePath);
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw new LLMError("credential-store-error");
    }
  }

  async saveApiKey(apiKey: string): Promise<void> {
    const normalized = normalizeApiKey(apiKey);

    let encryptionAvailable = false;
    try {
      encryptionAvailable = this.#encryption.isEncryptionAvailable();
    } catch {
      encryptionAvailable = false;
    }
    if (!encryptionAvailable) {
      throw new LLMError(
        "credential-store-error",
        "当前系统无法安全保存 API Key，未写入任何内容。"
      );
    }

    let encrypted: Buffer;
    try {
      encrypted = this.#encryption.encryptString(normalized);
    } catch {
      throw new LLMError("credential-store-error");
    }
    if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) {
      throw new LLMError("credential-store-error");
    }

    const tempPath = `${this.#filePath}.${randomUUID()}.tmp`;
    try {
      const directory = dirname(this.#filePath);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(tempPath, encrypted, { mode: 0o600 });
      await rename(tempPath, this.#filePath);
      try {
        await chmod(this.#filePath, 0o600);
      } catch {
        // chmod can be unsupported on some filesystems; the ciphertext is
        // still encrypted and the write never included plaintext.
      }
    } catch {
      try {
        await rm(tempPath, { force: true });
      } catch {
        // best-effort cleanup only; never include the key or ciphertext in errors
      }
      throw new LLMError("credential-store-error");
    }
  }

  async deleteApiKey(): Promise<void> {
    try {
      await rm(this.#filePath, { force: true });
    } catch {
      throw new LLMError("credential-store-error");
    }
  }

  async withApiKey<T>(consumer: (apiKey: string) => Promise<T>): Promise<T> {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.#filePath);
    } catch (error) {
      if (isNotFound(error)) throw new LLMError("not-configured");
      throw new LLMError("credential-store-error");
    }

    let encryptionAvailable = false;
    try {
      encryptionAvailable = this.#encryption.isEncryptionAvailable();
    } catch {
      encryptionAvailable = false;
    }
    if (!encryptionAvailable) {
      throw new LLMError("credential-store-error");
    }

    let apiKey: string;
    try {
      apiKey = this.#encryption.decryptString(encrypted);
    } catch {
      throw new LLMError("credential-store-error");
    }
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new LLMError("credential-store-error");
    }

    return consumer(apiKey);
  }

  async validate(
    validator: (apiKey: string) => Promise<void>
  ): Promise<LLMCredentialValidation> {
    try {
      await this.withApiKey(validator);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: toLLMError(error).toInfo() };
    }
  }
}

export function createFileCredentialStore(
  options: FileCredentialStoreOptions
): CredentialStore {
  return new FileCredentialStore(options);
}
