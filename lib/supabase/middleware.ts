import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"

export async function updateSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    console.error(
      "[Middleware] Missing Supabase environment variables. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    )
    // Return a 500 response instead of crashing
    return new NextResponse("Server configuration error", { status: 500 })
  }

  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        supabaseResponse = NextResponse.next({
          request,
        })
        cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options))
      },
    },
  })

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Redirect unauthenticated users to login (except for auth pages and API routes).
  // Client portal requests go to the dedicated client login page; everything else uses the staff login.
  const pathname = request.nextUrl.pathname
  const isClientPortalLogin = pathname === "/client-portal/login"
  const isClientPortal = pathname === "/client-portal" || pathname.startsWith("/client-portal/")

  if (
    !user &&
    !pathname.startsWith("/auth") &&
    !pathname.startsWith("/api") &&
    !isClientPortalLogin &&
    pathname !== "/"
  ) {
    const url = request.nextUrl.clone()
    url.pathname = isClientPortal ? "/client-portal/login" : "/auth/login"
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
