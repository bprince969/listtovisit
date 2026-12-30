import { describe, expect, it } from "vitest";
import type { Listing } from "@pt/db";
import { findListingByName, matchListingInText } from "./match-listing.ts";
import { parseMaxBudgetPaise, searchListings } from "./search-listings.ts";

const listing = (projectName: string, locality: string, city: string, configurations: string[], minLakh: number) =>
  ({ projectName, locality, city, configurations, priceMinPaise: minLakh * 1_00_000_00, priceMaxPaise: minLakh * 1_50_000_00 }) as Listing;

const lakeview = listing("Lakeview Residences", "Hinjewadi", "Pune", ["2 BHK", "3 BHK"], 85);
const mohali = listing("3BHK flat in Mohali", "Sector 70", "Mohali", [], 60);
const villa = listing("Palm Villas", "Baner", "Pune", ["4 BHK"], 300);
const all = [lakeview, mohali, villa];

describe("parseMaxBudgetPaise", () => {
  it.each([
    ["80 lakh", 80],
    ["80-90 L", 90],
    ["80 lakh to 1.2 crore", 120],
    ["around 1 cr", 100],
    ["₹90,00,000", 90],
    ["9000000", 90]
  ])("%s", (raw, lakh) => expect(parseMaxBudgetPaise(raw)).toBe(lakh * 1_00_000_00));
  it("gives up on an amount with no unit", () => expect(parseMaxBudgetPaise("80")).toBeNull());
});

describe("searchListings", () => {
  const names = (criteria: Parameters<typeof searchListings>[1]) => {
    const r = searchListings(all, criteria);
    return [r.match, ...r.listings.map((l) => l.projectName)];
  };
  it("matches type, budget and location together", () =>
    expect(names({ propertyType: "2 BHK flat", budget: "1 crore", location: "Hinjewadi Pune" })).toEqual(["EXACT", "Lakeview Residences"]));
  it("reads BHK from the project name", () => expect(names({ propertyType: "3 BHK", location: "mohali" })).toEqual(["EXACT", "3BHK flat in Mohali"]));
  it("keeps villas and flats apart", () => expect(names({ propertyType: "villa" })).toEqual(["EXACT", "Palm Villas"]));
  it("says when the only match is over budget", () =>
    expect(names({ propertyType: "2 BHK", budget: "50 lakh", location: "Pune" })).toEqual(["OVER_BUDGET", "Lakeview Residences"]));
  it("offers other locations when there is nothing there", () =>
    expect(names({ propertyType: "3 BHK", budget: "70 lakh", location: "Delhi" })).toEqual(["OTHER_LOCATION", "3BHK flat in Mohali"]));
  it("admits when nothing fits", () => expect(names({ propertyType: "plot", budget: "10 lakh", location: "Delhi" })).toEqual(["NONE"]));
});

describe("matching a project name", () => {
  it("needs the whole name in a chat message", () => {
    expect(matchListingInText("Hi, interested in lakeview residences!", all)).toBe(lakeview);
    expect(matchListingInText("Is the 3 BHK flat, Mohali available?", all)).toBe(mohali);
    expect(matchListingInText("Hi", all)).toBeNull();
    expect(matchListingInText("Hi, I'm interested in your property", all)).toBeNull();
  });
  it("accepts part of the name on a call", () => {
    expect(findListingByName("Lakeview", all)).toBe(lakeview);
    expect(findListingByName("Mohali flat", all)).toBe(mohali);
    expect(findListingByName("Nonexistent Project", all)).toBeNull();
  });
});
