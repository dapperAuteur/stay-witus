import { beforeEach, describe, expect, it, vi } from "vitest";

// The public venue form and the WitUS Inbox, without a database. Before this file the form
// checked email with /^[^\s@]+@[^\s@]+\.[^\s@]+$/ and no length cap, and sent the name and
// email inside the payload of a submission with no form_type (the Inbox's 401, then its 400).
// Now the form refuses, with a message, what the Inbox would refuse, and the name and email
// travel as submitter_name and submitter_email.

const sent: unknown[] = [];
const inserted: unknown[] = [];
const state = { dbCalls: 0 };

vi.mock("@/db", () => ({
  db: () => {
    state.dbCalls += 1;
    return {
      insert: () => ({
        values: (row: unknown) => {
          inserted.push(row);
          return { returning: async () => [{ id: "inquiry-1" }] };
        },
      }),
      select: (fields: Record<string, unknown>) => ({
        from: () => ({
          where: () => ({
            limit: async () =>
              "emailCfg" in fields
                ? [{ emailCfg: { from: undefined }, name: "BAM Hotel" }]
                : [{ email: null }],
          }),
        }),
      }),
    };
  },
}));
vi.mock("@/lib/mailer", () => ({ sendEmail: async () => undefined }));
vi.mock("@/lib/witus-inbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/witus-inbox")>()),
  sendToInbox: async (submission: unknown) => {
    sent.push(submission);
    return { ok: false, reason: "unconfigured" };
  },
}));

const { parseVenueGuest, submitVenueInquiry, VENUE_NAME_MAX } = await import("./venue");

beforeEach(() => {
  sent.length = 0;
  inserted.length = 0;
  state.dbCalls = 0;
});

describe("parseVenueGuest (the Inbox's own rules at the form)", () => {
  it.each(["efua@b.c", "efua..planner@example.com", "efua@-example.com"])(
    "refuses %s, which the old check accepted",
    (email) => {
      expect(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)).toBe(true);
      expect(parseVenueGuest({ name: "Efua", email })).toMatchObject({
        ok: false,
        code: "INVALID_GUEST",
      });
    },
  );

  it("refuses an email over 255 characters", () => {
    const email = `${"e".repeat(250)}@example.com`;
    expect(parseVenueGuest({ name: "Efua", email })).toMatchObject({ ok: false });
  });

  it("refuses a blank name and a name over the Inbox's 255 characters", () => {
    expect(parseVenueGuest({ name: "   ", email: "efua@example.com" }).ok).toBe(false);
    expect(VENUE_NAME_MAX).toBe(255);
    expect(
      parseVenueGuest({ name: "n".repeat(256), email: "efua@example.com" }).ok,
    ).toBe(false);
    expect(
      parseVenueGuest({ name: "n".repeat(255), email: "efua@example.com" }).ok,
    ).toBe(true);
  });

  it("trims the name and trims and lowercases the email", () => {
    expect(parseVenueGuest({ name: "  Efua Planner ", email: " Efua@Example.com " })).toEqual({
      ok: true,
      data: { name: "Efua Planner", email: "efua@example.com" },
    });
  });
});

describe("submitVenueInquiry and the WitUS Inbox", () => {
  it("turns away an address the Inbox would refuse before saving or sending", async () => {
    const result = await submitVenueInquiry("tenant-1", { name: "Efua", email: "efua@b.c" });
    expect(result).toMatchObject({ ok: false, code: "INVALID_GUEST" });
    expect(state.dbCalls).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("saves the inquiry, then sends a venue-inquiry with the submitter fields", async () => {
    const result = await submitVenueInquiry("tenant-1", {
      name: " Efua Planner ",
      email: "Efua@Example.com",
      phone: " +233 20 000 0000 ",
      eventType: "Birthday dinner",
      preferredDate: "2036-09-12",
      partySize: 24,
      message: "Rooftop if possible.",
    });

    expect(result).toEqual({ ok: true, data: { id: "inquiry-1" } });
    expect(inserted).toHaveLength(1);
    expect(sent).toEqual([
      {
        form_type: "venue-inquiry",
        submitter_name: "Efua Planner",
        submitter_email: "efua@example.com",
        priority: "normal",
        payload: {
          inquiry_id: "inquiry-1",
          tenant_id: "tenant-1",
          hotel: "BAM Hotel",
          phone: "+233 20 000 0000",
          event_type: "Birthday dinner",
          preferred_date: "2036-09-12",
          alt_date: null,
          party_size: 24,
          budget_range: null,
          message: "Rooftop if possible.",
        },
      },
    ]);
  });
});
