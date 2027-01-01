import { useAuthOptional } from "@/lib/auth/AuthProvider";

/**
 * False when this site has no SMS company: no form or slip may promise a code by SMS then
 * (new accounts get a temporary password instead). Older answers without the field count as "yes".
 */
export function useSmsAvailable(): boolean {
  return useAuthOptional()?.user?.smsAvailable !== false;
}
