import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GHIN_DIGITS = /^\d{7,8}$/;

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function finite(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function whsCount(size: number) {
  if (size < 3) return 0;
  if (size <= 5) return 1;
  if (size <= 8) return 2;
  if (size <= 11) return 3;
  if (size <= 14) return 4;
  if (size <= 16) return 5;
  if (size <= 18) return 6;
  if (size === 19) return 7;
  return 8;
}

function turnGpsIndex(rounds: Array<Record<string, unknown>>) {
  const usable = rounds
    .map((round) => {
      const gross = finite(round.adjustedGross ?? round.adjusted_gross ?? round.gross);
      const rating = finite(round.courseRating ?? round.course_rating);
      const slope = finite(round.slope ?? round.slope_rating);
      if (gross == null || rating == null || slope == null || slope <= 0) return null;
      const played = new Date(String(round.playedAt ?? round.played_at ?? '')).getTime();
      return { played: Number.isFinite(played) ? played : 0, differential: ((gross - rating) * 113) / slope };
    })
    .filter((row): row is { played: number; differential: number } => Boolean(row))
    .sort((a, b) => b.played - a.played)
    .slice(0, 20);
  const take = whsCount(usable.length);
  if (!take) return null;
  const lowest = [...usable].sort((a, b) => a.differential - b.differential).slice(0, take);
  const average = lowest.reduce((sum, row) => sum + row.differential, 0) / lowest.length;
  return Math.round(average * 0.96 * 10) / 10;
}

function liveConfig() {
  const apiKey = Deno.env.get('GHIN_API_KEY') ?? '';
  const clientId = Deno.env.get('GHIN_CLIENT_ID') ?? '';
  const clientSecret = Deno.env.get('GHIN_CLIENT_SECRET') ?? '';
  const hasKeys = Boolean(apiKey) || Boolean(clientId && clientSecret);
  const live = hasKeys && Deno.env.get('GHIN_SANDBOX_MODE') === 'false';
  return { apiKey, clientId, clientSecret, live };
}

async function officialToken(clientId: string, clientSecret: string) {
  const tokenUrl = Deno.env.get('GHIN_TOKEN_URL') ?? 'https://api.ghin.com/api/v1/oauth/token';
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }),
  });
  if (!response.ok) return '';
  const body = await response.json().catch(() => ({}));
  return String(body.access_token || body.token || '');
}

async function officialLookup(ghinNumber: string) {
  const { apiKey, clientId, clientSecret } = liveConfig();
  const base = Deno.env.get('GHIN_API_BASE') ?? 'https://api.ghin.com/api/v1';
  let bearer = apiKey;
  if (!bearer && clientId && clientSecret) bearer = await officialToken(clientId, clientSecret);
  if (!bearer) return null;
  const response = await fetch(`${base}/golfers/${encodeURIComponent(ghinNumber)}.json`, {
    headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => ({}));
  const golfer = body.golfer || body.Golfer || body;
  const index = finite(golfer.handicap_index ?? golfer.hi_display ?? golfer.rev_handicap_index ?? golfer.handicapIndex);
  return { index };
}

async function officialPost(ghinNumber: string, payload: Record<string, unknown>) {
  const { apiKey, clientId, clientSecret } = liveConfig();
  const base = Deno.env.get('GHIN_API_BASE') ?? 'https://api.ghin.com/api/v1';
  let bearer = apiKey;
  if (!bearer && clientId && clientSecret) bearer = await officialToken(clientId, clientSecret);
  if (!bearer) return false;
  const url = Deno.env.get('GHIN_SCORE_URL') ?? `${base}/golfers/${encodeURIComponent(ghinNumber)}/scores.json`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return response.ok;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const header = req.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) return json({ error: 'Sign in to sync GHIN.' }, 401);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    { global: { headers: { Authorization: header } } },
  );
  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userData?.user;
  if (userError || !user) return json({ error: 'Sign in to sync GHIN.' }, 401);

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, ghin_consent_granted, ghin_number, ghin_verified, ghin_index, handicap_source')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError || !profile) return json({ error: 'GHIN profile is unavailable.' }, 400);
  if (profile.ghin_consent_granted !== true) {
    return json({ error: 'GHIN consent is required before lookup or posting.' }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'GHIN request was empty.' }, 400);
  }

  const action = String(body.action || '');
  const config = liveConfig();

  if (action === 'lookup_handicap') {
    const ghinNumber = String(body.ghin_number || profile.ghin_number || '').trim();
    if (!GHIN_DIGITS.test(ghinNumber)) return json({ error: 'Enter a 7 or 8 digit GHIN number.' }, 400);
    const supplied = Array.isArray(body.rounds) ? body.rounds as Array<Record<string, unknown>> : [];
    const { data: stored } = await supabase.from('rounds').select('*').eq('user_id', user.id);
    const turnIndex = turnGpsIndex([...(Array.isArray(stored) ? stored : []), ...supplied]);
    const syncedAt = new Date().toISOString();
    if (!config.live) {
      const patch: Record<string, unknown> = {
        ghin_number: ghinNumber,
        ghin_verified: false,
        ghin_last_synced_at: syncedAt,
        handicap_source: turnIndex == null ? 'estimated' : 'turn_gps',
      };
      if (turnIndex != null) patch.current_handicap = turnIndex;
      await supabase.from('profiles').update(patch).eq('id', user.id);
      return json({
        sandbox: true,
        ghin_number: ghinNumber,
        ghin_verified: false,
        ghin_index: null,
        turn_gps_index: turnIndex,
        handicap_source: patch.handicap_source,
        ghin_last_synced_at: syncedAt,
      });
    }
    const official = await officialLookup(ghinNumber);
    if (!official || official.index == null) {
      return json({ error: 'USGA did not return a handicap index.', sandbox: false, ghin_verified: false }, 502);
    }
    await supabase.from('profiles').update({
      ghin_number: ghinNumber,
      ghin_verified: true,
      ghin_index: official.index,
      ghin_last_synced_at: syncedAt,
      handicap_source: 'ghin',
      current_handicap: official.index,
    }).eq('id', user.id);
    return json({
      sandbox: false,
      ghin_number: ghinNumber,
      ghin_verified: true,
      ghin_index: official.index,
      turn_gps_index: turnIndex,
      handicap_source: 'ghin',
      ghin_last_synced_at: syncedAt,
    });
  }

  if (action === 'post_score') {
    const roundId = String(body.roundId || body.clientId || '').trim();
    if (!roundId) return json({ error: 'Choose one of your rounds.' }, 400);
    const rating = finite(body.courseRating);
    const slope = finite(body.slope);
    const adjusted = finite(body.adjustedGross);
    const playedOn = String(body.date || '').slice(0, 10);
    if (rating == null || slope == null || slope <= 0 || adjusted == null || !playedOn) {
      return json({ error: 'Course rating, slope, adjusted gross, and date are required.' }, 400);
    }
    const payload = {
      course_rating: rating,
      slope_rating: slope,
      adjusted_gross_score: adjusted,
      played_on: playedOn,
      home_away: body.homeAway === 'home' || body.homeAway === 'away' ? body.homeAway : null,
      course_name: body.courseName || null,
    };
    const ghinNumber = String(profile.ghin_number || '').trim();
    const postedAt = new Date().toISOString();
    let sandbox = true;
    if (config.live) {
      if (!GHIN_DIGITS.test(ghinNumber) || profile.ghin_verified !== true) {
        return json({ error: 'Verify GHIN before posting a score.' }, 400);
      }
      const ok = await officialPost(ghinNumber, payload);
      if (!ok) return json({ error: 'USGA did not accept this score.', sandbox: false, posted: false }, 502);
      sandbox = false;
    }
    const receipt = {
      sandbox,
      user_id: user.id,
      round_id: roundId,
      payload,
      posted_at: postedAt,
    };
    const patch = { ghin_posted: true, ghin_posted_at: postedAt, ghin_post_receipt: receipt };
    await supabase.from('rounds').update(patch).eq('user_id', user.id).eq('client_id', roundId);
    await supabase.from('scorecards').update(patch).eq('user_id', user.id).eq('client_id', roundId);
    return json({ posted: true, sandbox, ghin_posted_at: postedAt, receipt });
  }

  return json({ error: 'Unknown GHIN action.' }, 400);
});
