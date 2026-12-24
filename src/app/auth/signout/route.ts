import { createClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';
import {
  AUTH_COOKIE_OPTIONS,
  TIUS_AUTH_COOKIE,
  TIUS_SESSION_COOKIE,
  TIUS_SIM_ROLE_COOKIE,
  TIUS_SIM_USER_COOKIE,
  TIUS_SIM_USER_ID_COOKIE,
} from '@/lib/auth/token';

export const dynamic = 'force-dynamic';

function clearAllAuthCookies(response: NextResponse) {
  response.cookies.delete(TIUS_AUTH_COOKIE);
  response.cookies.delete(TIUS_SESSION_COOKIE);
  response.cookies.delete(TIUS_SIM_USER_COOKIE);
  response.cookies.delete(TIUS_SIM_ROLE_COOKIE);
  response.cookies.delete(TIUS_SIM_USER_ID_COOKIE);
  response.cookies.set(TIUS_AUTH_COOKIE, '', { ...AUTH_COOKIE_OPTIONS, maxAge: 0 });
  response.cookies.set(TIUS_SESSION_COOKIE, '', { path: '/', maxAge: 0 });
  response.cookies.set(TIUS_SIM_USER_COOKIE, '', { path: '/', maxAge: 0 });
  response.cookies.set(TIUS_SIM_ROLE_COOKIE, '', { path: '/', maxAge: 0 });
  response.cookies.set(TIUS_SIM_USER_ID_COOKIE, '', { path: '/', maxAge: 0 });
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {}

  const response = NextResponse.redirect(new URL('/login', request.url), {
    status: 302,
  });
  clearAllAuthCookies(response);
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {}

  const response = NextResponse.redirect(new URL('/login', request.url), {
    status: 302,
  });
  clearAllAuthCookies(response);
  return response;
}
