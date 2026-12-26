import { useEffect, useState } from "react";

/**
 * False in the server's HTML, true once React runs the page. A form with a password must not be
 * sent before that: the browser would submit it natively and put the password in the address.
 */
export function useReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}
