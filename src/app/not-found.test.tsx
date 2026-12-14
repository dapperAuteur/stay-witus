import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantRecord } from "@/lib/tenant";

/**
 * Bug 01 (2026-12-14): a mistyped URL answered 200 because the [lang] catch-all ran under
 * [lang]/loading.tsx. The root not-found now serves every unmatched URL with a real 404, so it
 * must draw the same shell itself, and on a hotel host its tab must be the hotel's (title and
 * icons), never Stay.WitUS (white-label rule). Tenant lookup is stubbed here; no database.
 */

const state = {
  host: "stay.witus.online" as string | null,
  tenant: null as TenantRecord | null,
};

// The dictionary loader is server-only; vitest is not a client bundle.
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(state.host ? { host: state.host } : {}),
}));
vi.mock("@/lib/tenant", () => ({
  resolveTenant: async () => state.tenant,
  normalizeHost: (raw: string) => raw.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, ""),
}));
vi.mock("@/lib/rbac", () => ({ getSessionUser: async () => null }));
// SessionBar renders nothing for a signed-out visitor; stubbed so the tree renders synchronously.
vi.mock("@/components/session-bar", () => ({ SessionBar: () => null }));
// next/font loaders only run inside Next's compiler.
vi.mock("@/lib/fonts", () => ({ fontPairCssVars: () => ({}) }));

const { default: RootNotFound, generateMetadata } = await import("./not-found");
const { SiteChrome } = await import("@/components/site-chrome");
const { NotFoundContent } = await import("@/components/not-found-content");

function hotel(theme: Record<string, string> = {}): TenantRecord {
  return {
    id: "t-sankofa",
    slug: "sankofa-house",
    name: "Sankofa House Osu",
    tagline: null,
    isActive: true,
    flags: {},
    theme: { name: "Sankofa House Osu", ...theme },
  } as unknown as TenantRecord;
}

function links(html: string): { href: string; text: string }[] {
  return [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => ({
    href: m[1],
    text: m[2],
  }));
}

/** The whole 404 as the server draws it: SiteChrome around NotFoundContent. */
async function render404(): Promise<string> {
  const el = RootNotFound();
  expect(el.type).toBe(SiteChrome);
  expect(el.props.children.type).toBe(NotFoundContent);
  const body = await NotFoundContent();
  return renderToStaticMarkup(await SiteChrome({ lang: el.props.lang, children: body }));
}

beforeEach(() => {
  state.host = "stay.witus.online";
  state.tenant = null;
});

describe("root not-found on the platform host", () => {
  it("draws the platform header with Sign in, the 404 body and the footer", async () => {
    const html = await render404();
    expect(html).toMatch(/<header\b/);
    expect(links(html)).toContainEqual({ href: "/en/sign-in", text: "Sign in" });
    expect(html).toContain("There is no page here");
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(/<footer\b/);
  });

  it("keeps the root Stay.WitUS metadata (adds nothing)", async () => {
    expect(await generateMetadata()).toEqual({});
  });
});

describe("root not-found on a hotel host (white-label)", () => {
  beforeEach(() => {
    state.host = "sankofahouse.example";
  });

  it("titles the tab with the hotel's name, never Stay.WitUS", async () => {
    state.tenant = hotel({ faviconUrl: "https://cdn.example.test/sankofa-icon.png" });
    const md = await generateMetadata();
    expect(md.title).toMatchObject({ absolute: "Sankofa House Osu" });
    expect(JSON.stringify(md)).not.toContain("Stay.WitUS");
  });

  it("uses the hotel's own favicon instead of the inherited WitUS icons", async () => {
    state.tenant = hotel({ faviconUrl: "https://cdn.example.test/sankofa-icon.png" });
    const md = await generateMetadata();
    expect(md.icons).toEqual({
      icon: [{ url: "https://cdn.example.test/sankofa-icon.png" }],
      apple: [{ url: "https://cdn.example.test/sankofa-icon.png" }],
    });
    expect(JSON.stringify(md)).not.toContain("/brand/witus/");
  });

  it("clears the WitUS icons (null) when the hotel has no favicon", async () => {
    state.tenant = hotel();
    const md = await generateMetadata();
    // Present and null: Next replaces the root layout's WitUS icons with nothing.
    expect(md).toHaveProperty("icons", null);
  });

  it("draws the hotel's header and no platform chrome", async () => {
    state.tenant = hotel();
    const html = await render404();
    expect(html).toMatch(/<header\b/);
    expect(html).toContain("Sankofa House Osu");
    expect(html).toContain("There is no page here");
    expect(html).not.toContain("Stay.WitUS");
    expect(html).not.toMatch(/<footer\b/);
  });
});
