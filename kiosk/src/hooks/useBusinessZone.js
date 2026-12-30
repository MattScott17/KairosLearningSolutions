import { useEffect, useState } from 'react';
import { DEFAULT_TIME_ZONE, businessZone } from '@shared/time-zone.mjs';
import { subscribeToSettings } from '../services/settingsService';

// The saved business time zone, for screens that show before sign-in and so
// have no settings of their own yet.
const useBusinessZone = () => {
  const [zone, setZone] = useState(DEFAULT_TIME_ZONE);
  useEffect(() => subscribeToSettings((settings) => setZone(businessZone(settings))), []);
  return zone;
};

export default useBusinessZone;
