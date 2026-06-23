const DEFAULT_KEY_VAULT_NAME = "TS-Procurement-Keyvault";

type SecretClientLike = {
  getSecret(secretName: string): Promise<{ value?: string }>;
};

export class KeyVaultSecretError extends Error {
  readonly secretName: string;
  readonly vaultUrl: string;
  readonly cause: unknown;

  constructor(secretName: string, vaultUrl: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Azure Key Vault secret ${secretName} could not be loaded from ${vaultUrl}: ${reason}`);
    this.name = "KeyVaultSecretError";
    this.secretName = secretName;
    this.vaultUrl = vaultUrl;
    this.cause = cause;
  }
}

export function isKeyVaultSecretError(error: unknown): error is KeyVaultSecretError {
  return error instanceof KeyVaultSecretError;
}

export function rethrowIfKeyVaultSecretError(error: unknown): void {
  if (isKeyVaultSecretError(error)) throw error;
}

function readTrimmed(name: string): string | null {
  const value = process.env[name];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeVaultUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/\.vault\.azure\.net$/i, "")}.vault.azure.net`;
}

export class KeyVaultService {
  private static instance: KeyVaultService | null = null;

  private readonly keyVaultName: string;
  private readonly vaultUrl: string;
  private clientPromise: Promise<SecretClientLike> | null = null;

  private constructor() {
    this.keyVaultName =
      readTrimmed("AZURE_KEY_VAULT_NAME") ??
      readTrimmed("AZURE_KEYVAULT_NAME") ??
      readTrimmed("KEY_VAULT_NAME") ??
      DEFAULT_KEY_VAULT_NAME;

    this.vaultUrl = normalizeVaultUrl(
      readTrimmed("AZURE_KEY_VAULT_URL") ??
        readTrimmed("AZURE_KEYVAULT_URL") ??
        readTrimmed("KEY_VAULT_URL") ??
        this.keyVaultName
    );
  }

  static getInstance(): KeyVaultService {
    KeyVaultService.instance ??= new KeyVaultService();
    return KeyVaultService.instance;
  }

  static configured(): boolean {
    return Boolean(
      readTrimmed("AZURE_KEY_VAULT_URL") ??
        readTrimmed("AZURE_KEYVAULT_URL") ??
        readTrimmed("KEY_VAULT_URL") ??
        readTrimmed("AZURE_KEY_VAULT_NAME") ??
        readTrimmed("AZURE_KEYVAULT_NAME") ??
        readTrimmed("KEY_VAULT_NAME") ??
        DEFAULT_KEY_VAULT_NAME
    );
  }

  async getSecret(secretName: string): Promise<string> {
    try {
      const client = await this.getClient();
      const secret = await client.getSecret(secretName);
      const value = secret.value?.trim();
      if (!value) {
        throw new KeyVaultSecretError(
          secretName,
          this.vaultUrl,
          new Error("Secret value is empty.")
        );
      }
      console.info(`Key Vault secret loaded: ${secretName}`);
      return value;
    } catch (error) {
      const keyVaultError = isKeyVaultSecretError(error)
        ? error
        : new KeyVaultSecretError(secretName, this.vaultUrl, error);
      console.error(keyVaultError.message);
      throw keyVaultError;
    }
  }

  private getClient(): Promise<SecretClientLike> {
    this.clientPromise ??= this.createClient();
    return this.clientPromise;
  }

  private async createClient(): Promise<SecretClientLike> {
    const [{ DefaultAzureCredential }, { SecretClient }] = await Promise.all([
      import("@azure/identity"),
      import("@azure/keyvault-secrets"),
    ]);
    return new SecretClient(this.vaultUrl, new DefaultAzureCredential());
  }
}

export function getKeyVaultService(): KeyVaultService {
  return KeyVaultService.getInstance();
}

export function isKeyVaultConfigured(): boolean {
  return KeyVaultService.configured();
}
