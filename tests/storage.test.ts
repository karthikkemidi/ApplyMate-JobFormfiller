import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/profile.json';
import { createVault, unlockVaultWithKey, updateVaultData } from '../src/crypto';
import { parseProfile } from '../src/profile';
import {
  deleteVault,
  loadDeviceKey,
  loadVault,
  saveDeviceKey,
  saveVault,
  VaultConflictError,
} from '../src/storage';

describe('local vault concurrency guard', () => {
  it('rejects a stale whole-vault write without replacing the latest saved envelope', async () => {
    const created = await createVault(parseProfile(fixture), 'synthetic test passphrase');
    const newerData = {
      ...created.data,
      profile: { ...created.profile, fullName: 'Newer synthetic profile' },
    };
    const newerEnvelope = await updateVaultData(newerData, created.envelope, created.key);

    await saveVault(created.envelope, null);
    await expect(saveVault(newerEnvelope, null)).rejects.toBeInstanceOf(VaultConflictError);
    await expect(loadVault()).resolves.toEqual(created.envelope);

    await saveVault(newerEnvelope, created.envelope);
    await expect(loadVault()).resolves.toEqual(newerEnvelope);
  });

  it('persists an encrypted vault key for this Chrome profile and removes it with the vault', async () => {
    await deleteVault();
    const created = await createVault(parseProfile(fixture), 'synthetic test passphrase');
    await saveVault(created.envelope, null);
    await saveDeviceKey(created.key);

    const rememberedKey = await loadDeviceKey();
    expect(rememberedKey).toMatchObject({ type: 'secret', algorithm: { name: 'AES-GCM' } });
    await expect(unlockVaultWithKey(created.envelope, rememberedKey!))
      .resolves.toMatchObject({ profile: created.profile });

    await deleteVault();
    await expect(loadDeviceKey()).resolves.toBeNull();
  });
});
