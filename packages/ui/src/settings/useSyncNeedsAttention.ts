import { useApp } from '../state/AppContext.tsx';
import { useSyncState } from '../state/syncStateStore.ts';
import { useAddDeviceExpectation } from '../sync/addDeviceExpectation.ts';

/** A choice, sign-in, failure or add-device question is waiting in the Cloud Sync card. */
export function useSyncNeedsAttention(): boolean {
  const { platform, addDeviceLink } = useApp();
  const sync = useSyncState();
  const expectation = useAddDeviceExpectation(platform.storage);
  return (
    addDeviceLink !== undefined ||
    expectation !== undefined ||
    sync.collectionChoice !== undefined ||
    Boolean(sync.errorMessage) ||
    sync.status === 'reconnect_required' ||
    sync.status === 'upgrade_required' ||
    sync.status === 'error'
  );
}
