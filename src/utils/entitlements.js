const STUDENT_PASS_KEY = 'the-turn-student-pass';

function storedStudentPassActive() {
  if (typeof localStorage === 'undefined') return false;
  try {
    const parsed = JSON.parse(localStorage.getItem(STUDENT_PASS_KEY) || 'null');
    return Boolean(parsed?.verified) && Boolean(parsed?.expiresAt) && new Date(parsed.expiresAt) > new Date();
  } catch {
    return false;
  }
}

/** Single Tour Pro gate. Beta stays open unless VITE_BETA_UNLOCK_ALL is the string "false". Store builds set that flag; this does not invent a purchase. */
export function hasProAccess(profile) {
  if (import.meta.env.VITE_BETA_UNLOCK_ALL !== 'false') return true;
  if (profile?.is_beta_tester === true) return true;
  if (profile?.is_pro === true || profile?.is_tour_pro === true) return true;
  if (profile?.subscription_tier === 'tour_pro' || profile?.tier === 'tour_pro') return true;
  if (profile?.student_pass_active === true || storedStudentPassActive()) return true;
  return false;
}
