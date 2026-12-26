import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * A value kept in the page address (?key=value), so that Back returns to exactly the same view
 * (month, list, open class …). The default value is left out of the address.
 */
export function useUrlState<T extends string>(key: string, def: T): [T, (v: T) => void] {
  const [params, setParams] = useSearchParams();
  const value = (params.get(key) ?? def) as T;
  const set = useCallback((v: T) => {
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (v === def || v === "") n.delete(key); else n.set(key, v);
      return n;
    }, { replace: true });
  }, [key, def, setParams]);
  return [value, set];
}
