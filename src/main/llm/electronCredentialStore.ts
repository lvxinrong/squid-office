import { join } from "node:path";
import { safeStorage } from "electron";
import {
  createFileCredentialStore,
  type CredentialStore
} from "./credentialStore";

export const DEEPSEEK_CREDENTIAL_FILE_NAME = "deepseek-api-key.bin";

/**
 * Electron 主进程适配器：把 safeStorage 接到 FileCredentialStore。
 * 在 macOS 上 safeStorage 使用系统 Keychain 派生的密钥保护密文；本模块
 * 只应在主进程、app ready 之后调用，绝不能进入 preload 或渲染进程。
 *
 * `userDataPath` 必须来自 Electron `app.getPath("userData")`（或等价的
 * 系统用户数据目录），不要指向项目目录。
 */
export function createElectronCredentialStore(userDataPath: string): CredentialStore {
  return createFileCredentialStore({
    filePath: join(userDataPath, "credentials", DEEPSEEK_CREDENTIAL_FILE_NAME),
    encryption: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: (plainText) => safeStorage.encryptString(plainText),
      decryptString: (encrypted) => safeStorage.decryptString(encrypted)
    }
  });
}
