import { requireOptionalNativeModule } from 'expo-modules-core';

export const SonosNetwork = requireOptionalNativeModule<{
  discover(timeoutMs: number): Promise<string[]>;
  requiresLocalNetworkPermission(): boolean;
}>('SonosNetwork');
