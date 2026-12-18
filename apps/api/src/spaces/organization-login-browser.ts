import { configuredProtectedBrowser, EncryptedSecretStore } from "@anviq/adapters";

export async function organizationLoginBrowser(encryptionKey: string) {
  const launch = await configuredProtectedBrowser();
  if (launch) return { launch, encryption: new EncryptedSecretStore(encryptionKey) };
}
