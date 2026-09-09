import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import { getSupabaseConfig, isSupabaseConfigured } from "./env";

type CookieToSet = { name: string; value: string; options: CookieOptions };

export async function updateSession(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const { url, publishableKey } = getSupabaseConfig();

  const supabase = createServerClient(
    url,
    publishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        }
      }
    }
  );

  const { error } = await supabase.auth.getClaims();

  if (error?.code === "refresh_token_not_found") {
    const projectRef = new URL(url).hostname.split(".")[0];
    const authCookiePrefix = `sb-${projectRef}-auth-token`;
    const staleAuthCookies = request.cookies
      .getAll()
      .filter(({ name }) => name.startsWith(authCookiePrefix));

    staleAuthCookies.forEach(({ name }) => {
      request.cookies.set(name, "");
      response.cookies.set(name, "", { maxAge: 0, path: "/" });
    });
  }

  return response;
}
