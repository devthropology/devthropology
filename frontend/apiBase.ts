import { z } from "zod";

const apiBase = z.string().refine((value) => {
  const url = URL.parse(value);
  return (
    url &&
    /^https?:$/.test(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
});

export function parseApiBase(value: string | undefined, name: string): string {
  const result = apiBase.safeParse(value?.trim());
  if (!result.success) {
    throw new Error(`${name} must be an HTTP(S) base URL without credentials, query or fragment`);
  }
  return result.data.replace(/\/+$/, "");
}
