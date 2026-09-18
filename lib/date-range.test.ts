import { describe, it, expect } from "vitest"
import {
    monthRange,
    dayRange,
    localDateOf,
    localDayStartUtc,
    localDayEndUtc,
    localToday,
    DEFAULT_TZ_OFFSET_MINUTES,
} from "./date-range"

// Regression tests for finding 18: payroll dropped a working day every month.
//
// The report built its month end as
//   new Date(year, month, 0).toISOString().split("T")[0]
// which is LOCAL midnight converted to UTC, and the server queried with
// hardcoded `Z` boundaries. In Zambia (UTC+2) "September" therefore ran from
// local 1 Sep 02:00 to local 30 Sep 01:59, and the hours in between month
// windows were in no report at all.

const ZM = DEFAULT_TZ_OFFSET_MINUTES // +120, Africa/Lusaka

describe("monthRange", () => {
    it("ends on the real last day of the month, not the day before", () => {
        // The exact bug: the old expression produced "2026-09-29".
        expect(monthRange(2026, 9, ZM).endLocalDate).toBe("2026-09-30")
        expect(monthRange(2026, 1, ZM).endLocalDate).toBe("2026-01-31")
        expect(monthRange(2026, 2, ZM).endLocalDate).toBe("2026-02-28")
    })

    it("handles leap years", () => {
        expect(monthRange(2028, 2, ZM).endLocalDate).toBe("2028-02-29")
        expect(monthRange(2000, 2, ZM).endLocalDate).toBe("2000-02-29")
        expect(monthRange(1900, 2, ZM).endLocalDate).toBe("1900-02-28")
    })

    it("starts at local midnight expressed in UTC", () => {
        // Local 2026-09-01 00:00 at UTC+2 is 2026-08-31T22:00Z.
        expect(monthRange(2026, 9, ZM).startUtc).toBe("2026-08-31T22:00:00.000Z")
    })

    it("ends at local 23:59:59.999 expressed in UTC", () => {
        // Local 2026-09-30 23:59:59.999 at UTC+2 is 2026-09-30T21:59:59.999Z.
        expect(monthRange(2026, 9, ZM).endUtc).toBe("2026-09-30T21:59:59.999Z")
    })

    it("leaves no gap between consecutive months", () => {
        // The heart of the bug: hours could fall between two windows.
        const sep = monthRange(2026, 9, ZM)
        const oct = monthRange(2026, 10, ZM)
        const gapMs = new Date(oct.startUtc).getTime() - new Date(sep.endUtc).getTime()
        expect(gapMs).toBe(1) // exactly one millisecond, nothing can hide there
    })

    it("covers a shift worked late on the last day of the month", () => {
        // 30 Sep 18:00 local = 16:00Z. The old window ended at
        // 2026-09-29T23:59:59.999Z and excluded it entirely.
        const shift = new Date("2026-09-30T16:00:00.000Z")
        const sep = monthRange(2026, 9, ZM)
        expect(shift >= new Date(sep.startUtc)).toBe(true)
        expect(shift <= new Date(sep.endUtc)).toBe(true)
    })

    it("does not leak the first hours of the next month into this one", () => {
        // 1 Oct 00:30 local = 30 Sep 22:30Z.
        const nextMonth = new Date("2026-09-30T22:30:00.000Z")
        const sep = monthRange(2026, 9, ZM)
        expect(nextMonth <= new Date(sep.endUtc)).toBe(false)
        expect(nextMonth >= new Date(monthRange(2026, 10, ZM).startUtc)).toBe(true)
    })

    it("rejects an out-of-range month rather than silently rolling over", () => {
        expect(() => monthRange(2026, 0, ZM)).toThrow(RangeError)
        expect(() => monthRange(2026, 13, ZM)).toThrow(RangeError)
    })

    it("works for a negative offset timezone too", () => {
        // UTC-5: local 1 Sep 00:00 is 1 Sep 05:00Z.
        const r = monthRange(2026, 9, -300)
        expect(r.startUtc).toBe("2026-09-01T05:00:00.000Z")
        expect(r.endLocalDate).toBe("2026-09-30")
    })
})

describe("localDateOf", () => {
    it("buckets by local day, not UTC day", () => {
        // 22:30Z is already the next day in Zambia.
        expect(localDateOf("2026-09-30T22:30:00.000Z", ZM)).toBe("2026-10-01")
        expect(localDateOf("2026-09-30T21:00:00.000Z", ZM)).toBe("2026-09-30")
    })

    it("does not split one local shift across two days", () => {
        // A shift from 23:00 to 23:45 local on the same day.
        const a = localDateOf("2026-09-15T21:00:00.000Z", ZM)
        const b = localDateOf("2026-09-15T21:45:00.000Z", ZM)
        expect(a).toBe(b)
        expect(a).toBe("2026-09-15")
    })

    it("returns empty for an unparseable instant instead of throwing", () => {
        expect(localDateOf("not-a-date", ZM)).toBe("")
    })
})

describe("localDayStartUtc / localDayEndUtc", () => {
    it("brackets exactly one local day", () => {
        const start = new Date(localDayStartUtc("2026-09-15", ZM)).getTime()
        const end = new Date(localDayEndUtc("2026-09-15", ZM)).getTime()
        expect(end - start).toBe(24 * 60 * 60 * 1000 - 1)
    })

    it("agrees with dayRange", () => {
        expect(localDayStartUtc("2026-09-15", ZM)).toBe(dayRange(2026, 9, 15, ZM).startUtc)
        expect(localDayEndUtc("2026-09-15", ZM)).toBe(dayRange(2026, 9, 15, ZM).endUtc)
    })
})

describe("localToday", () => {
    it("returns the local date, not the UTC one", () => {
        // 01:00 local on 17 Sep is 23:00Z on 16 Sep.
        const at0100Local = new Date("2026-09-16T23:00:00.000Z")
        expect(localToday(ZM, at0100Local)).toBe("2026-09-17")
    })
})
