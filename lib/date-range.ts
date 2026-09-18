/**
 * Calendar-period boundaries that do not shift under a timezone.
 *
 * The payroll report built its month boundaries like this:
 *
 *     new Date(year, month, 0).toISOString().split("T")[0]
 *
 * `new Date(2026, 9, 0)` is LOCAL midnight on 30 September. `.toISOString()`
 * converts to UTC, which in Zambia (UTC+2) is 2026-09-29T22:00Z, so the date
 * string came out as "2026-09-29". The server then queried
 *
 *     .gte("clock_in", `${startDate}T00:00:00.000Z`)
 *     .lte("clock_in", `${endDate}T23:59:59.999Z`)
 *
 * with hardcoded Z boundaries, making September run from local 1 Sep 02:00 to
 * local 30 Sep 01:59. Every hour logged on the last day of the month after
 * 02:00 local fell outside it, and the next month started at local 1 Oct
 * 02:00, so those hours were in NO month's report. People were underpaid for
 * roughly one working day, every month, silently.
 *
 * The fix is to build the range from the workspace's timezone rather than the
 * server's, and to convert to an instant once, at the boundary. A month runs
 * from local 00:00:00.000 on the first to local 23:59:59.999 on the last day,
 * expressed as UTC instants.
 *
 * Compliance.md 5 ("store timestamps in UTC internally ... convert at the
 * boundary") and 5A (payroll must be deterministic and reproducible).
 */

/**
 * Default workspace timezone. Zambia does not observe daylight saving, so a
 * fixed +02:00 is exact rather than an approximation. Override per deployment
 * with PAYROLL_TIMEZONE_OFFSET_MINUTES if the workspace is elsewhere.
 */
export const DEFAULT_TZ_OFFSET_MINUTES = 120 // UTC+2, Africa/Lusaka

export function workspaceOffsetMinutes(): number {
    // NEXT_PUBLIC_ first so the browser and the server resolve the SAME offset.
    // A server-only variable would make "today" mean different things on each
    // side, which is the bug this module exists to remove.
    const raw =
        process.env.NEXT_PUBLIC_WORKSPACE_TZ_OFFSET_MINUTES ??
        process.env.PAYROLL_TIMEZONE_OFFSET_MINUTES

    if (!raw) return DEFAULT_TZ_OFFSET_MINUTES
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : DEFAULT_TZ_OFFSET_MINUTES
}

export interface InstantRange {
    /** Inclusive lower bound, ISO-8601 UTC. */
    startUtc: string
    /** Inclusive upper bound, ISO-8601 UTC. */
    endUtc: string
    /** The local calendar dates the range covers, for display. */
    startLocalDate: string
    endLocalDate: string
}

/**
 * The instants covering a local calendar month.
 *
 * `year` is the full year, `month` is 1-12 (not the JS 0-11), because an
 * off-by-one here moves someone's pay.
 */
export function monthRange(year: number, month: number, offsetMinutes = workspaceOffsetMinutes()): InstantRange {
    if (!Number.isInteger(month) || month < 1 || month > 12) {
        throw new RangeError(`month must be 1-12, got ${month}`)
    }

    const lastDay = daysInMonth(year, month)

    return {
        startUtc: localToUtcInstant(year, month, 1, 0, 0, 0, 0, offsetMinutes),
        endUtc: localToUtcInstant(year, month, lastDay, 23, 59, 59, 999, offsetMinutes),
        startLocalDate: isoDate(year, month, 1),
        endLocalDate: isoDate(year, month, lastDay),
    }
}

/** The instants covering a single local calendar day. */
export function dayRange(year: number, month: number, day: number, offsetMinutes = workspaceOffsetMinutes()): InstantRange {
    return {
        startUtc: localToUtcInstant(year, month, day, 0, 0, 0, 0, offsetMinutes),
        endUtc: localToUtcInstant(year, month, day, 23, 59, 59, 999, offsetMinutes),
        startLocalDate: isoDate(year, month, day),
        endLocalDate: isoDate(year, month, day),
    }
}

/** Today's local calendar date, as YYYY-MM-DD. */
export function localToday(offsetMinutes = workspaceOffsetMinutes(), now: Date = new Date()): string {
    const shifted = new Date(now.getTime() + offsetMinutes * 60_000)
    return shifted.toISOString().slice(0, 10)
}

/**
 * Which local calendar date an instant belongs to.
 *
 * Reports that bucket by day used `new Date(ts).toISOString().split("T")[0]`,
 * which buckets by UTC day, so a shift spanning local midnight counted as two
 * days and inflated the denominator of average-hours-per-day.
 */
export function localDateOf(instant: string | Date, offsetMinutes = workspaceOffsetMinutes()): string {
    const date = typeof instant === "string" ? new Date(instant) : instant
    if (Number.isNaN(date.getTime())) return ""
    return new Date(date.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------

function daysInMonth(year: number, month: number): number {
    // Day 0 of the next month is the last day of this one, in UTC so no
    // local-timezone shift can move it.
    return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoDate(year: number, month: number, day: number): string {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/**
 * A local wall-clock time expressed as a UTC instant.
 *
 * Local 00:00 at UTC+2 is 22:00 the previous day in UTC, so the offset is
 * subtracted.
 */
function localToUtcInstant(
    year: number, month: number, day: number,
    hour: number, minute: number, second: number, ms: number,
    offsetMinutes: number
): string {
    const asUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms)
    return new Date(asUtc - offsetMinutes * 60_000).toISOString()
}

/**
 * The UTC instant at which a local calendar date begins.
 * `"2026-09-01"` at UTC+2 becomes `2026-08-31T22:00:00.000Z`.
 */
export function localDayStartUtc(isoDateString: string, offsetMinutes = workspaceOffsetMinutes()): string {
    const [y, m, d] = isoDateString.split("-").map(Number)
    return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMinutes * 60_000).toISOString()
}

/**
 * The UTC instant at which a local calendar date ends (inclusive).
 * `"2026-09-30"` at UTC+2 becomes `2026-09-30T21:59:59.999Z`.
 */
export function localDayEndUtc(isoDateString: string, offsetMinutes = workspaceOffsetMinutes()): string {
    const [y, m, d] = isoDateString.split("-").map(Number)
    return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - offsetMinutes * 60_000).toISOString()
}
