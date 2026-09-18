/**
 * SWR fetcher that fails loudly instead of poisoning the view.
 *
 * Every dashboard fetcher was written as
 *
 *     const fetcher = (url: string) => fetch(url).then(r => r.json())
 *
 * with no check on `r.ok`. API routes return `{ error: "..." }` with a 4xx or
 * 5xx status, and that object is truthy, so SWR's `data` was set to it and the
 * `= []` default never applied. The next line then called `.filter`,
 * `.forEach` or `.map` on it and threw `TypeError: x.filter is not a function`,
 * white-screening the whole view. A 403 from a permission check looked
 * identical to a crash.
 *
 * Throwing on a non-ok response is what SWR expects: it populates `error`,
 * leaves `data` undefined so defaults apply, and the view can render a real
 * error state.
 */

export class ApiError extends Error {
    readonly status: number
    readonly details?: unknown

    constructor(message: string, status: number, details?: unknown) {
        super(message)
        this.name = "ApiError"
        this.status = status
        this.details = details
    }
}

export async function fetcher<T = unknown>(url: string): Promise<T> {
    const res = await fetch(url)

    if (!res.ok) {
        // The body may be JSON, HTML (a framework error page), or empty.
        // Never let parsing the error become the error.
        const body = await res.json().catch(() => null) as { error?: string; details?: unknown } | null

        throw new ApiError(
            body?.error || `Request failed (${res.status})`,
            res.status,
            body?.details
        )
    }

    // A 204 or an empty body is valid and is not parseable JSON.
    const text = await res.text()
    if (!text) return undefined as T

    try {
        return JSON.parse(text) as T
    } catch {
        throw new ApiError("Server returned a malformed response", res.status)
    }
}

/**
 * For the handful of places that genuinely want a value rather than a thrown
 * error, e.g. optional settings that should not break the page.
 */
export async function fetcherOrNull<T = unknown>(url: string): Promise<T | null> {
    try {
        return await fetcher<T>(url)
    } catch {
        return null
    }
}

/** A message safe to show the user, from any thrown value. */
export function errorMessage(err: unknown, fallback = "Something went wrong"): string {
    if (err instanceof ApiError) return err.message
    if (err instanceof Error && err.message) return err.message
    return fallback
}
