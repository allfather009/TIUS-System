import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { decodeSessionCookieJson, TIUS_SESSION_COOKIE } from '@/lib/auth/token';
import { resolveServerSession } from '@/lib/auth/session';
import { getDefaultPortalForRoles } from '@/lib/utils/roles';

export default async function HomePage() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(TIUS_SESSION_COOKIE)?.value;
  // Safely parse display cookie without corrupting URL-encoded fields; never trust without server verification
  void decodeSessionCookieJson(sessionCookie);

  const resolved = await resolveServerSession();
  if (!resolved.ok) {
    redirect('/login');
  }

  redirect(getDefaultPortalForRoles(resolved.session.user.roles));
}
