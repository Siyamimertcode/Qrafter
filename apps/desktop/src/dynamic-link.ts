export function slugifyQrTitle(title: string): string {
  const ascii = title
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  return ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 11)
    .replace(/-+$/g, "") || "qr";
}

export function createPreviewSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

export function dynamicCode(title: string, suffix: string): string {
  return `${slugifyQrTitle(title)}-${suffix}`;
}

export function dynamicPreviewUrl(baseUrl: string, title: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${dynamicCode(title, suffix)}`;
}
