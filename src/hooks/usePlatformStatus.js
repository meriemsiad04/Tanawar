import { useEffect, useState } from "react";
import { currentPlatformStatus, getPlatformStatus, onPlatformStatus } from "../services/platformService.js";

/**
 * The platform status (services/platformService.js), live: starts from the last known value, fetches a fresh one,
 * and follows every change (e.g. a 503 MAINTENANCE answer from any call). `refreshMs` re-reads it periodically.
 */
export function usePlatformStatus({ refreshMs = 0 } = {}) {
  const [status, setStatus] = useState(currentPlatformStatus);
  useEffect(() => {
    const off = onPlatformStatus(setStatus);
    getPlatformStatus();
    const timer = refreshMs ? setInterval(() => getPlatformStatus({ force: true }), refreshMs) : null;
    return () => {
      off();
      if (timer) clearInterval(timer);
    };
  }, [refreshMs]);
  return status;
}
