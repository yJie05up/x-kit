/* Same-origin GraphQL feature flags and public web bearer for fetchJson requests.
 * Tokens are read per request, never cached, logged or exported. */
function createResolver(Core, env) {
  'use strict';
  const BASE_QUERY = '2ICDjqPd81tulZcYrtpTuQ';
  const BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const features = {
    articles_preview_enabled: true, c9s_tweet_anatomy_moderator_badge_enabled: true,
    communities_web_enable_tweet_community_results_fetch: false,
    creator_subscriptions_quote_tweet_preview_enabled: false, creator_subscriptions_tweet_preview_api_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true, graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    longform_notetweets_consumption_enabled: false, longform_notetweets_inline_media_enabled: true,
    longform_notetweets_rich_text_read_enabled: false, premium_content_api_read_enabled: false,
    profile_label_improvements_pcf_label_in_post_enabled: true, responsive_web_edit_tweet_api_enabled: false,
    responsive_web_enhance_cards_enabled: false, responsive_web_graphql_exclude_directive_enabled: false,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false, responsive_web_graphql_timeline_navigation_enabled: false,
    responsive_web_grok_analysis_button_from_backend: false, responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: false, responsive_web_grok_image_annotation_enabled: false,
    responsive_web_grok_share_attachment_enabled: false, responsive_web_grok_show_grok_translated_post: false,
    responsive_web_jetfuel_frame: false, responsive_web_media_download_video_enabled: false,
    responsive_web_twitter_article_tweet_consumption_enabled: true, rweb_tipjar_consumption_enabled: true,
    rweb_video_screen_enabled: false, standardized_nudges_misinfo: true, tweet_awards_web_tipping_enabled: false,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true, tweetypie_unmention_optimization_enabled: false,
    verified_phone_label_enabled: false, view_counts_everywhere_api_enabled: true
  };
  const cache = new Core.LruCache(2000, 1800000);
  const inflight = new Map();
  const templates = new Map();
  const metrics = { cacheHits: 0, apiRequests: 0, cdnRequests: 0, observedResponses: 0 };
  let cdnCooldown = 0;
  const origin = env.origin;
  function bools(obj) {
    return Object.fromEntries(Object.entries(obj || {}).slice(0, 150).filter(([k, v]) => /^[a-zA-Z0-9_]+$/.test(k) && typeof v === 'boolean'));
  }
  const ALLOWED_GQL_HOSTS = new Set([
    'x.com',
    'www.x.com',
    'mobile.x.com',
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'api.x.com',
    'api.twitter.com',
  ]);
  function learn(raw) {
    try {
      const u = new URL(raw, origin);
      if (u.protocol !== 'https:' || u.username || u.password) return null;
      const isAllowedOrigin = u.origin === origin || ALLOWED_GQL_HOSTS.has(u.hostname.toLowerCase());
      const match = u.pathname.match(/^\/(?:i\/api\/)?graphql\/([\w-]+)\/(TweetResultByRestId|TweetDetail)$/);
      if (!isAllowedOrigin || !match) return;
      const template = { queryId: match[1], op: match[2], features: bools(JSON.parse(u.searchParams.get('features') || '{}')), fieldToggles: bools(JSON.parse(u.searchParams.get('fieldToggles') || '{}')) };
      templates.set(template.op, template);
      return template;
    } catch (_) { return null; }
  }
  function ingest(json, rawUrl = '') {
    const groups = Core.groupsFromJson(json);
    for (const g of groups) {
      const ids = new Set([g.tweetId, ...g.relatedIds]);
      for (let i = 0; i < 3; i++) for (const x of groups) if (ids.has(x.tweetId)) for (const id of x.relatedIds) ids.add(id);
      cache.set(g.tweetId, groups.filter(x => ids.has(x.tweetId)));
    }
    if (groups.length) metrics.observedResponses++;
    if (rawUrl) learn(rawUrl);
    return groups;
  }
  function cookie(name) {
    const part = String(env.cookie()).split(';').map(x => x.trim()).find(x => x.startsWith(name + '='));
    return part ? part.slice(name.length + 1) : '';
  }
  async function fetchGraphql(id, template) {
    const variables = template.op === 'TweetDetail' ? { focalTweetId: id, with_rux_injections: false, includePromotedContent: false, withCommunity: true, withQuickPromoteEligibilityTweetFields: true, withBirdwatchNotes: true, withVoice: true } : { tweetId: id, with_rux_injections: false, includePromotedContent: true, withCommunity: true, withQuickPromoteEligibilityTweetFields: true, withBirdwatchNotes: true, withVoice: true, withV2Timeline: true };
    const url = new URL(`/i/api/graphql/${template.queryId}/${template.op}`, origin);
    url.searchParams.set('variables', JSON.stringify(variables));
    url.searchParams.set('features', JSON.stringify({ ...features, ...template.features }));
    url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles || {}));
    const headers = { authorization: 'Bearer ' + BEARER, 'x-twitter-active-user': 'yes', 'x-twitter-client-language': env.language || 'en' };
    const csrf = cookie('ct0'), guest = cookie('gt');
    if (csrf) headers['x-csrf-token'] = csrf;
    if (!csrf && guest) headers['x-guest-token'] = guest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.timeout || 4500);
    try {
      metrics.apiRequests++;
      const res = await env.fetch(url.href, { credentials: 'include', headers, signal: controller.signal });
      if (!res.ok) throw Core.fail('HTTP_' + res.status, res.status === 429 ? 'X 请求频率受限，请稍后重试' : res.status === 401 ? '请先在 X 登录后重试' : `X 接口返回 HTTP ${res.status}`);
      const body = await res.json();
      const groups = ingest(body, url.href);
      const relevant = cache.get(id);
      if (!relevant || !relevant.some(g => g.media.length)) {
        if (JSON.stringify(body).includes('TweetTombstone')) throw Core.fail('DELETED', '推文已删除或已隐藏');
        throw Core.fail('NO_MEDIA', groups.length ? '接口未返回此推文的媒体' : 'X 接口尚未返回媒体，请打开详情页后重试');
      }
      try { await env.saveTemplate(template); } catch (_) { /* successful media remains usable */ }
      return relevant;
    } catch (error) {
      if (controller.signal.aborted) throw Core.fail('TIMEOUT', 'X 接口响应超时，可播放一下视频后重试');
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function load(id) {
    for (const r of env.resources()) learn(typeof r === 'string' ? r : r.name);
    const cached = await env.loadTemplate();
    if (cached && /^[\w-]{8,100}$/.test(cached.queryId) && ['TweetResultByRestId', 'TweetDetail'].includes(cached.op) && !templates.has(cached.op)) templates.set(cached.op, { ...cached, features: bools(cached.features), fieldToggles: bools(cached.fieldToggles) });
    const choices = [...templates.values()].reverse();
    if (!choices.some(t => t.op === 'TweetResultByRestId' && t.queryId === BASE_QUERY)) choices.push({ op: 'TweetResultByRestId', queryId: BASE_QUERY, features: {} });
    let last;
    for (const template of choices.slice(0, 2)) {
      try { return await fetchGraphql(id, template); }
      catch (error) {
        last = error;
        if (['HTTP_401', 'HTTP_403', 'HTTP_429', 'DELETED'].includes(error.code)) throw error;
        if (error.code === 'TIMEOUT') break;
      }
    }
    if (env.gmJson && Date.now() > cdnCooldown) {
      try {
        metrics.cdnRequests++;
        const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
        const data = await env.gmJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`);
        ingest(data); const result = cache.get(id);
        if (result?.some(g => g.media.length)) return result;
      } catch (_) { cdnCooldown = Date.now() + 60000; }
    }
    throw last || Core.fail('NO_MEDIA', '暂未解析出媒体');
  }
  async function resolve(id) {
    if (!/^\d{5,25}$/.test(id)) throw Core.fail('NO_TWEET_ID', '尚未识别推文 ID，请打开单条推文');
    const hit = cache.get(id);
    if (hit?.some(g => g.media.length)) { metrics.cacheHits++; return hit; }
    if (inflight.has(id)) return inflight.get(id);
    const task = load(id).finally(() => inflight.delete(id));
    inflight.set(id, task); return task;
  }
  return { resolve, ingest, learn, metrics, cache };
}
module.exports = createResolver;
