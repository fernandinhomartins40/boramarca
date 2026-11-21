import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import type { Device as RegisteredDevice } from '@boramarca/shared';
import { data, dataSource } from '@/data';
import { useSession } from '@/features/auth/session';
import { getNotificationPermission } from '@/features/notifications';

/**
 * Sends this phone's native push token to `POST /devices` (decisions with Sim/Não arrive by push):
 * the FCM token on Android, the APNs token on iPhone (`getDevicePushTokenAsync`). The API sends
 * straight to FCM/APNs, no Expo account. Never asks for the permission (NotificationPermissionCard
 * does that): only registers when it is already granted. Needs a physical device; every failure
 * is swallowed and retried on the next foreground.
 */
export async function registerPushDevice(): Promise<RegisteredDevice | null> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  if (!Device.isDevice) return null;
  if ((await getNotificationPermission()) !== 'granted') return null;
  const { data: pushToken } = await Notifications.getDevicePushTokenAsync();
  if (typeof pushToken !== 'string' || !pushToken) return null;
  return data.devices.register({ pushToken, platform: Platform.OS });
}

/** Mounted once in app/_layout.tsx: registers after login and, until it works, on each foreground. */
export function usePushRegistration() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  useEffect(() => {
    if (!signedIn || dataSource !== 'api') return;
    let done = false;
    const attempt = () => {
      if (done) return;
      registerPushDevice()
        .then((d) => {
          done = !!d;
        })
        .catch(() => undefined);
    };
    attempt();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && attempt());
    return () => sub.remove();
  }, [signedIn]);
}
