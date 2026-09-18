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

// ---------------------------------------------------------------------------
// Consistency: 19 call sites computed "today" as
//   new Date().toISOString().split("T")[0]
// which is the UTC date. In Zambia (UTC+2) that is yesterday between local
// 00:00 and 02:00 every single day. Concretely:
//
//   app/api/checkins/route.ts   the "already checked in today" guard compared
//                               against the UTC date, so a user could check in
//                               twice inside one local day
//   my-day-view                 dueToday / overdue computed against the wrong day
//   team-member-dashboard       "Time today" included part of yesterday
//   the finance modals          a date picker defaulting to "today" opened on
//                               yesterday
//
// All 19 now share localToday(), so they agree with each other and with the
// server's month boundaries.
// ---------------------------------------------------------------------------

describe("localToday consistency", () => {
    it("is the local date during the UTC-offset window, not the UTC date", () => {
        // 00:30 local on 17 Sep in Zambia is 22:30Z on 16 Sep.
        const justAfterLocalMidnight = new Date("2026-09-16T22:30:00.000Z")

        expect(justAfterLocalMidnight.toISOString().split("T")[0]).toBe("2026-09-16") // the old bug
        expect(localToday(ZM, justAfterLocalMidnight)).toBe("2026-09-17")             // correct
    })

    it("agrees with localDateOf for the same instant", () => {
        const now = new Date("2026-09-16T22:30:00.000Z")
        expect(localToday(ZM, now)).toBe(localDateOf(now, ZM))
    })

    it("falls inside the month range it belongs to", () => {
        // The check-in guard and the payroll window must agree on the day.
        const lateOnLastDay = new Date("2026-09-30T20:00:00.000Z")
        const today = localToday(ZM, lateOnLastDay)
        const sep = monthRange(2026, 9, ZM)

        expect(today).toBe("2026-09-30")
        expect(today >= sep.startLocalDate && today <= sep.endLocalDate).toBe(true)
    })

    it("rolls over at local midnight, not UTC midnight", () => {
        const beforeLocalMidnight = new Date("2026-09-16T21:59:00.000Z") // 23:59 local
        const afterLocalMidnight = new Date("2026-09-16T22:01:00.000Z")  // 00:01 local

        expect(localToday(ZM, beforeLocalMidnight)).toBe("2026-09-16")
        expect(localToday(ZM, afterLocalMidnight)).toBe("2026-09-17")
    })

    it("does not roll over at UTC midnight", () => {
        const beforeUtcMidnight = new Date("2026-09-16T23:59:00.000Z") // 01:59 local, 17th
        const afterUtcMidnight = new Date("2026-09-17T00:01:00.000Z")  // 02:01 local, 17th

        expect(localToday(ZM, beforeUtcMidnight)).toBe("2026-09-17")
        expect(localToday(ZM, afterUtcMidnight)).toBe("2026-09-17")
    })
})
