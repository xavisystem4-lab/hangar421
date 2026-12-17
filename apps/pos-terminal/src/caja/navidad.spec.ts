import { esTemporadaNavidad } from "./navidad";

describe("esTemporadaNavidad", () => {
  it.each([
    ["2026-12-01T08:00:00", true],
    ["2026-12-17T09:00:00", true],
    ["2026-12-31T23:59:00", true],
    ["2027-01-06T20:00:00", true],
    ["2027-01-07T00:01:00", false],
    ["2026-11-30T23:59:00", false],
    ["2026-07-15T12:00:00", false],
  ])("%s → %s", (iso, esperado) => {
    expect(esTemporadaNavidad(new Date(iso))).toBe(esperado);
  });
});
