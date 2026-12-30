import { describe, expect, it } from "vitest";
import { detectPortal, parsePortalEmail, type InboundPortalEmail } from "./portal-parser.ts";
import acres99 from "./__fixtures__/99acres-text.json" with { type: "json" };
import magicbricks from "./__fixtures__/magicbricks-html.json" with { type: "json" };
import housing from "./__fixtures__/housing-text.json" with { type: "json" };

describe("detectPortal", () => {
  it("detects known portal domains", () => {
    expect(detectPortal("leads@99acres.com")).toBe("99ACRES");
    expect(detectPortal("notifications@magicbricks.com")).toBe("MAGICBRICKS");
    expect(detectPortal("alerts@housing.com")).toBe("HOUSING");
    expect(detectPortal("someone@random-portal.com")).toBe("OTHER");
  });
});

describe("parsePortalEmail", () => {
  it("parses a plain-text 99acres lead email", () => {
    const result = parsePortalEmail(acres99 as InboundPortalEmail);
    expect(result.portal).toBe("99ACRES");
    expect(result.name).toBe("Rahul Sharma");
    expect(result.phoneE164).toBe("+919876543210");
    expect(result.email).toBe("rahul.sharma@example.com");
    expect(result.projectNameGuess).toBe("Lakeview Residences");
  });

  it("parses an HTML-table magicbricks lead email", () => {
    const result = parsePortalEmail(magicbricks as InboundPortalEmail);
    expect(result.portal).toBe("MAGICBRICKS");
    expect(result.name).toBe("Priya Nair");
    expect(result.phoneE164).toBe("+919123456789");
    expect(result.email).toBe("priya.nair@example.com");
  });

  it("parses a plain-text housing.com lead email", () => {
    const result = parsePortalEmail(housing as InboundPortalEmail);
    expect(result.portal).toBe("HOUSING");
    expect(result.name).toBe("Amit Verma");
    expect(result.phoneE164).toBe("+918800012345");
  });

  it("falls back to regex extraction when there are no labels", () => {
    const result = parsePortalEmail({
      to: "x@leads.test",
      from: "someone@unknown-portal.com",
      subject: "Lead",
      text: "Please call 9988776655 regarding the Lakeview project. Thanks, Jay",
      messageId: "fallback-1"
    });
    expect(result.portal).toBe("OTHER");
    expect(result.phoneE164).toBe("+919988776655");
  });
});
