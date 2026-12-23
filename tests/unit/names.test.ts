import { describe, expect, it } from "vitest";
import { closeName, hidePhoneNumber, isPhoneNumber, sameName } from "../../shared/names.ts";

describe("telling people apart", () => {
  it("treats case, accents and punctuation as the same name", () => {
    expect(sameName("maya", "Maya")).toBe(true);
    expect(sameName("José", "jose")).toBe(true);
    expect(sameName("Mary-Ann", "mary ann")).toBe(true);
    expect(sameName("Maya", "Mia")).toBe(false);
  });

  it("flags names that may be the same person", () => {
    expect(closeName("Chris", "Chris S")).toBe(true);
    expect(closeName("Chris", "Christopher")).toBe(true);
    expect(closeName("Jon", "John")).toBe(true);
    expect(closeName("Priya", "Pryia")).toBe(true);
  });

  it("leaves clearly different names alone", () => {
    expect(closeName("Maya", "Devon")).toBe(false);
    expect(closeName("Sam", "Ana")).toBe(false);
    expect(closeName("Sam", "Pam")).toBe(false); // short names one letter apart are usually different people
    expect(closeName("Maya", "maya")).toBe(false); // the same, not close
  });
});

describe("phone numbers", () => {
  it("knows a phone number from a name", () => {
    expect(isPhoneNumber("+1 (555) 201-4417")).toBe(true);
    expect(isPhoneNumber("555.201.4417")).toBe(true);
    expect(isPhoneNumber("Maya 2")).toBe(false);
    expect(isPhoneNumber("4417")).toBe(false);
  });

  it("shows only the last four digits", () => {
    expect(hidePhoneNumber("+1 (555) 201-4417")).toBe("Someone (…4417)");
    expect(hidePhoneNumber("Maya")).toBe("Maya");
  });
});
