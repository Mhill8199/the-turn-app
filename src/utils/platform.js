import { Capacitor } from '@capacitor/core';

export function isNativePlatform() {
  try {
    return Capacitor.isNativePlatform() === true;
  } catch {
    return false;
  }
}
