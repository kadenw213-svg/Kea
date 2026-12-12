// The platforms the post queue posts to (2026-12-11), each through its own official API, with what it needs, its
// limits in plain words, and how it posts, reads stats and comments, and replies. Facts read from each platform's
// developer documentation on 2026-12-11 (Kea Suite/research/social-platforms-2026-12-11.md lists the pages).
//
// Pure: every request goes through `ctx.http`, handed in, so the tests check the exact requests against fakes.
//   ctx.http({ method, url, headers, body, auth }) → { status, headers (lower case), text, json }
//     auth: true sends the connection's sign-in (index.cjs adds the bearer token for the connection's own hosts).
//   ctx.file: { size(path), read(path, start, end) → Buffer, type(path) → mime }
//   ctx.sleep(ms), ctx.now()
// Each adapter: publish(item, ctx) → { id, url }; stats(posts, ctx) → { [id]: { views, likes, comments, shares,
// watchMinutes } }; comments(post, ctx) → [{ id, text, author, at }]; reply(item, ctx) → { id }. They throw
// SocialError with plain words (quota, audit, account type) and `code` for the tests.
'use strict';

class SocialError extends Error {
  constructor(message, code = 'error', extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

const isVideo = (p) => /\.(mp4|mov|m4v|webm)$/i.test(String(p));
const isImage = (p) => /\.(jpe?g|png|webp)$/i.test(String(p));
const MB = 1024 * 1024;
const qs = (o) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : String(v))}`)
    .join('&');
const jsonBody = (o) => ({ headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(o) });
const errText = (r) => String(r?.json?.error?.message || r?.json?.error_description || r?.json?.error?.code || r?.json?.detail || r?.json?.title || r?.json?.message || r?.text || '').slice(0, 300);

/** A request that must succeed (2xx): otherwise the platform's plain error. */
async function ok(ctx, platform, req) {
  const r = await ctx.http(req);
  if (r.status >= 200 && r.status < 300) return r;
  throw plainError(platform, r);
}

/** A platform's error answer in plain words, with the limit it hit when Kea knows it. */
function plainError(platform, r) {
  const s = r?.status || 0;
  const j = r?.json || {};
  const raw = errText(r);
  const reason = String(j?.error?.errors?.[0]?.reason || j?.error?.code || j?.error?.error_subcode || j?.error?.type || j?.type || j?.title || '');
  const name = PLATFORMS[platform]?.name || platform;
  if (s === 401) return new SocialError(`${name} no longer accepts the sign-in. Sign in again in Settings → Connections.`, 'auth', { signInAgain: true });
  if (platform === 'youtube') {
    if (/quotaExceeded|dailyLimitExceeded|uploadLimitExceeded|rateLimitExceeded/.test(reason)) return new SocialError('YouTube’s daily allowance for this Google project is used up (uploads have their own daily count). It resets at midnight Pacific time; the post waits until then.', 'quota', { retryAfter: 'tomorrow' });
    if (/youtubeSignupRequired/.test(reason)) return new SocialError('This Google account has no YouTube channel yet. Make one at youtube.com, then try again.', 'account');
    if (/forbidden|insufficientPermissions/.test(reason) || s === 403) return new SocialError(`YouTube refused (${raw || 'forbidden'}). Sign in again and allow uploading.`, 'forbidden');
  }
  if (platform === 'tiktok') {
    const code = String(j?.error?.code || '');
    if (/unaudited_client_can_only_post_to_private_accounts/.test(code)) return new SocialError('TikTok hasn’t audited your TikTok app yet, so it can only post to a private account, as “Only me”. Make the account private, or apply for the audit at developers.tiktok.com.', 'audit');
    if (/spam_risk_too_many_posts|spam_risk_user_banned_from_posting|reached_active_user_cap/.test(code)) return new SocialError('TikTok’s daily posting limit for this account (or your app’s daily creator limit) is reached. The post waits; try again tomorrow.', 'quota', { retryAfter: 'tomorrow' });
    if (/rate_limit_exceeded/.test(code) || s === 429) return new SocialError('TikTok says too many requests: Kea tries again in a few minutes.', 'rate', { retryAfter: 'soon' });
    if (/scope_not_authorized|access_token_invalid/.test(code)) return new SocialError('TikTok needs you to sign in again and allow posting.', 'auth', { signInAgain: true });
  }
  if (platform === 'instagram' || platform === 'facebook' || platform === 'threads') {
    const code = Number(j?.error?.code);
    if (code === 9 || code === 4 || code === 17 || code === 32 || code === 613 || /limit/i.test(String(j?.error?.error_user_title || ''))) return new SocialError(`${name}’s posting limit for this account is reached (it counts the last 24 hours). The post waits and is tried again later.`, 'quota', { retryAfter: 'later' });
    if (code === 10 || code === 200 || code === 190) return new SocialError(`${name} says Kea isn’t allowed to post for this account (${raw}). Check that the account is a role on your Meta app (tester or admin) and sign in again.`, 'forbidden');
  }
  if (platform === 'x') {
    if (s === 402 || /CreditsDepleted|credits/i.test(raw)) return new SocialError('Your X developer account has no credits left: X bills each post. Add credits at console.x.com.', 'quota');
    if (s === 429) return new SocialError('X says too many posts for now (100 per 15 minutes per account). Kea tries again shortly.', 'rate', { retryAfter: 'soon' });
  }
  if (platform === 'linkedin' && s === 429) return new SocialError('LinkedIn’s daily limit for this app is reached (150 requests per member a day). Try again tomorrow.', 'quota', { retryAfter: 'tomorrow' });
  if (s === 429) return new SocialError(`${name} says too many requests: Kea tries again later.`, 'rate', { retryAfter: 'soon' });
  return new SocialError(`${name} said no${s ? ` (${s})` : ''}: ${raw || 'no reason given'}.`, 'error');
}

/** The media for a post: local files (uploaded from this PC) or public links (some platforms fetch from a link only). */
function needUrls(item, platform, what) {
  const urls = item.mediaUrls || [];
  if (urls.length) return urls;
  throw new SocialError(`${PLATFORMS[platform].name} fetches ${what} from a public web address and can’t take a file from this PC. Give the post a public link to the file (the step’s “Public links to the media”), for example a shared link from your cloud storage.`, 'needsUrl');
}
const oneFile = (item, test, what, platform) => {
  const f = (item.media || []).find(test);
  if (!f) throw new SocialError(`This ${PLATFORMS[platform].name} post needs ${what}.`, 'media');
  return f;
};

async function poll(ctx, fn, { every = 5000, max = 120 } = {}) {
  for (let i = 0; i < max; i++) {
    const r = await fn();
    if (r !== undefined) return r;
    await ctx.sleep(every);
  }
  throw new SocialError('The platform took too long to process the video. Check the account before trying again.', 'timeout');
}

// =====================================================================================================================
// YouTube (Data API v3). Uploads: a resumable upload, sent in 8 MB pieces (a multiple of 256 KB).
const YT = 'https://www.googleapis.com/youtube/v3';
const youtube = {
  async publish(item, ctx) {
    const file = oneFile(item, isVideo, 'a video file (MP4, MOV or WebM)', 'youtube');
    const size = ctx.file.size(file);
    const type = ctx.file.type(file);
    const o = item.options || {};
    const meta = {
      snippet: { title: String(item.title || item.caption.split('\n')[0] || 'Video').slice(0, 100), description: item.caption.slice(0, 5000), categoryId: String(o.categoryId || '22'), ...(Array.isArray(o.tags) ? { tags: o.tags.slice(0, 30) } : {}) },
      status: { privacyStatus: ['public', 'unlisted', 'private'].includes(o.privacy) ? o.privacy : 'public', selfDeclaredMadeForKids: !!o.madeForKids }
    };
    const init = await ok(ctx, 'youtube', { method: 'POST', url: 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', auth: true, headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size), 'x-upload-content-type': type }, body: JSON.stringify(meta) });
    const session = init.headers.location;
    if (!session) throw new SocialError('YouTube didn’t start the upload.', 'error');
    const CHUNK = 32 * 256 * 1024; // 8 MB
    let start = 0;
    let video = null;
    while (start < size) {
      const end = Math.min(size, start + CHUNK) - 1;
      const r = await ctx.http({ method: 'PUT', url: session, auth: true, headers: { 'content-type': type, 'content-range': `bytes ${start}-${end}/${size}` }, body: ctx.file.read(file, start, end + 1) });
      if (r.status === 308) {
        const m = /bytes=0-(\d+)/.exec(r.headers.range || '');
        start = m ? Number(m[1]) + 1 : end + 1;
        continue;
      }
      if (r.status === 200 || r.status === 201) {
        video = r.json;
        break;
      }
      throw plainError('youtube', r);
    }
    if (!video?.id) throw new SocialError('YouTube didn’t say the upload finished.', 'error');
    return { id: video.id, url: item.format === 'short' ? `https://www.youtube.com/shorts/${video.id}` : `https://youtu.be/${video.id}` };
  },
  async stats(posts, ctx) {
    const out = {};
    for (let i = 0; i < posts.length; i += 50) {
      const ids = posts.slice(i, i + 50).map((p) => p.id);
      const r = await ok(ctx, 'youtube', { method: 'GET', url: `${YT}/videos?part=statistics&id=${ids.join(',')}`, auth: true });
      for (const v of r.json?.items || []) out[v.id] = { views: +v.statistics?.viewCount || 0, likes: +v.statistics?.likeCount || 0, comments: +v.statistics?.commentCount || 0 };
    }
    // (Watch time from YouTube Analytics, one request per video; skipped quietly when the sign-in lacks it.)
    for (const p of posts) {
      try {
        const start = String(p.postedAt || '').slice(0, 10) || '2020-01-01';
        const end = new Date(ctx.now()).toISOString().slice(0, 10);
        const r = await ctx.http({ method: 'GET', url: `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${start}&endDate=${end}&metrics=estimatedMinutesWatched,averageViewDuration&filters=video==${encodeURIComponent(p.id)}`, auth: true });
        const row = r.status === 200 ? r.json?.rows?.[0] : null;
        if (row && out[p.id]) out[p.id].watchMinutes = Math.round(+row[0] || 0);
      } catch {}
    }
    return out;
  },
  async comments(post, ctx) {
    const r = await ok(ctx, 'youtube', { method: 'GET', url: `${YT}/commentThreads?part=snippet&videoId=${encodeURIComponent(post.id)}&maxResults=50&order=time&textFormat=plainText`, auth: true });
    return (r.json?.items || []).map((t) => ({ id: t.snippet?.topLevelComment?.id || t.id, text: t.snippet?.topLevelComment?.snippet?.textDisplay || '', author: t.snippet?.topLevelComment?.snippet?.authorDisplayName || '', at: t.snippet?.topLevelComment?.snippet?.publishedAt || '' }));
  },
  async reply(item, ctx) {
    const r = await ok(ctx, 'youtube', { method: 'POST', url: `${YT}/comments?part=snippet`, auth: true, ...jsonBody({ snippet: { parentId: item.replyTo.commentId, textOriginal: item.caption } }) });
    return { id: r.json?.id || '' };
  }
};

// =====================================================================================================================
// Instagram (Instagram API with Instagram Login: graph.instagram.com). A container, then media_publish.
const IG = 'https://graph.instagram.com/v24.0';
async function igMe(ctx) {
  const r = await ok(ctx, 'instagram', { method: 'GET', url: `${IG}/me?fields=user_id,username,account_type`, auth: true });
  const t = String(r.json?.account_type || '');
  if (t && !/BUSINESS|MEDIA_CREATOR|CREATOR/i.test(t)) throw new SocialError('Instagram only lets apps post to a Business or Creator account. Switch the account to professional in Instagram’s settings (it’s free).', 'account');
  return { id: String(r.json?.user_id || r.json?.id || ''), username: r.json?.username || '' };
}
async function containerReady(ctx, platform, base, id) {
  return poll(
    ctx,
    async () => {
      const s = await ok(ctx, platform, { method: 'GET', url: `${base}/${id}?fields=status_code${platform === 'threads' ? ',status,error_message' : ''}`, auth: true });
      const code = String(s.json?.status_code || s.json?.status || '');
      if (code === 'FINISHED' || code === 'PUBLISHED') return true;
      if (code === 'ERROR' || code === 'EXPIRED') throw new SocialError(`${PLATFORMS[platform].name} couldn’t use the media (${s.json?.error_message || code}). Check its format: MP4 (H.264) for video, JPEG for pictures.`, 'media');
      return undefined;
    },
    { every: 10000, max: 60 }
  );
}
const instagram = {
  async publish(item, ctx) {
    const me = await igMe(ctx);
    const lim = await ctx.http({ method: 'GET', url: `${IG}/${me.id}/content_publishing_limit?fields=quota_usage,config`, auth: true });
    const l = lim.json?.data?.[0];
    if (l && l.config?.quota_total && l.quota_usage >= l.config.quota_total) throw new SocialError(`Instagram’s limit of ${l.config.quota_total} posts in 24 hours is reached for this account. The post waits and is tried again later.`, 'quota', { retryAfter: 'later' });
    const urls = needUrls(item, 'instagram', item.format === 'post' || item.format === 'carousel' ? 'pictures and videos' : 'the video');
    const make = (params) => ok(ctx, 'instagram', { method: 'POST', url: `${IG}/${me.id}/media?${qs(params)}`, auth: true });
    let creation;
    if (item.format === 'carousel') {
      if (urls.length < 2) throw new SocialError('A carousel needs 2 to 20 pictures or videos.', 'media');
      const kids = [];
      for (const u of urls.slice(0, 20)) kids.push((await make(isVideo(u) ? { media_type: 'VIDEO', video_url: u, is_carousel_item: true } : { image_url: u, is_carousel_item: true })).json.id);
      for (const k of kids) await containerReady(ctx, 'instagram', IG, k);
      creation = (await make({ media_type: 'CAROUSEL', children: kids.join(','), caption: item.caption })).json.id;
    } else if (item.format === 'story') creation = (await make(isVideo(urls[0]) ? { media_type: 'STORIES', video_url: urls[0] } : { media_type: 'STORIES', image_url: urls[0] })).json.id;
    else if (item.format === 'post') creation = (await make({ image_url: urls[0], caption: item.caption })).json.id;
    else creation = (await make({ media_type: 'REELS', video_url: urls[0], caption: item.caption, share_to_feed: item.options?.shareToFeed === false ? 'false' : 'true' })).json.id;
    await containerReady(ctx, 'instagram', IG, creation);
    const pub = await ok(ctx, 'instagram', { method: 'POST', url: `${IG}/${me.id}/media_publish?creation_id=${encodeURIComponent(creation)}`, auth: true });
    const id = String(pub.json?.id || '');
    let url = '';
    try {
      url = (await ctx.http({ method: 'GET', url: `${IG}/${id}?fields=permalink`, auth: true })).json?.permalink || '';
    } catch {}
    return { id, url: url || `https://www.instagram.com/${me.username}/` };
  },
  async stats(posts, ctx) {
    const out = {};
    for (const p of posts) {
      const reel = p.format === 'reel';
      const metrics = ['views', 'likes', 'comments', 'shares', 'saved', ...(reel ? ['ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'] : [])];
      const r = await ctx.http({ method: 'GET', url: `${IG}/${p.id}/insights?metric=${metrics.join(',')}`, auth: true });
      if (r.status !== 200) continue;
      const v = Object.fromEntries((r.json?.data || []).map((m) => [m.name, +(m.values?.[0]?.value ?? m.total_value?.value ?? 0)]));
      out[p.id] = { views: v.views || 0, likes: v.likes || 0, comments: v.comments || 0, shares: v.shares || 0, saves: v.saved || 0, ...(v.ig_reels_video_view_total_time ? { watchMinutes: Math.round(v.ig_reels_video_view_total_time / 60000) } : {}) };
    }
    return out;
  },
  async comments(post, ctx) {
    const r = await ok(ctx, 'instagram', { method: 'GET', url: `${IG}/${post.id}/comments?fields=id,text,username,timestamp&limit=50`, auth: true });
    return (r.json?.data || []).map((c) => ({ id: c.id, text: c.text || '', author: c.username || '', at: c.timestamp || '' }));
  },
  async reply(item, ctx) {
    const r = await ok(ctx, 'instagram', { method: 'POST', url: `${IG}/${encodeURIComponent(item.replyTo.commentId)}/replies?${qs({ message: item.caption })}`, auth: true });
    return { id: r.json?.id || '' };
  }
};

// =====================================================================================================================
// TikTok (Content Posting API). Direct Post (or a draft in the creator's TikTok inbox): init, upload in pieces, status.
const TT = 'https://open.tiktokapis.com/v2';
const TT_PRIVACY = { public: 'PUBLIC_TO_EVERYONE', friends: 'MUTUAL_FOLLOW_FRIENDS', followers: 'FOLLOWER_OF_CREATOR', private: 'SELF_ONLY' };
/** TikTok's pieces: one piece under 5 MB; otherwise 10 MB pieces, the last one taking the rest (up to 128 MB). */
function ttChunks(size) {
  if (size <= 5 * MB) return { chunk: size, count: 1 };
  const chunk = 10 * MB;
  return { chunk, count: Math.floor(size / chunk) };
}
async function ttCall(ctx, path, body) {
  const r = await ctx.http({ method: 'POST', url: `${TT}${path}`, auth: true, ...jsonBody(body) });
  if (r.status >= 300 || (r.json?.error?.code && r.json.error.code !== 'ok')) throw plainError('tiktok', r);
  return r.json?.data || {};
}
const tiktok = {
  async publish(item, ctx) {
    const file = oneFile(item, isVideo, 'a video file (MP4, MOV or WebM)', 'tiktok');
    const size = ctx.file.size(file);
    const { chunk, count } = ttChunks(size);
    const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: count };
    let init;
    let creator = null;
    if (item.format === 'draft') init = await ttCall(ctx, '/post/publish/inbox/video/init/', { source_info });
    else {
      creator = await ttCall(ctx, '/post/publish/creator_info/query/', {});
      const opts = creator.privacy_level_options || [];
      const want = TT_PRIVACY[item.options?.privacy] || 'PUBLIC_TO_EVERYONE';
      if (!opts.includes(want)) {
        if (opts.length === 1 && opts[0] === 'SELF_ONLY') throw new SocialError('TikTok hasn’t audited your TikTok app yet, so it can only post as “Only me” to a private account. Choose “Only me” for this post (or “Send to my TikTok drafts”), or apply for the audit at developers.tiktok.com.', 'audit');
        throw new SocialError(`This TikTok account can’t post as “${item.options?.privacy || 'public'}”. It allows: ${opts.join(', ') || 'none'}.`, 'account');
      }
      init = await ttCall(ctx, '/post/publish/video/init/', {
        post_info: { title: item.caption.slice(0, 2200), privacy_level: want, disable_comment: !!item.options?.disableComments, disable_duet: !!item.options?.disableDuet, disable_stitch: !!item.options?.disableStitch, ...(item.options?.aiGenerated ? { is_aigc: true } : {}) },
        source_info
      });
    }
    for (let i = 0; i < count; i++) {
      const start = i * chunk;
      const end = i === count - 1 ? size : start + chunk;
      const r = await ctx.http({ method: 'PUT', url: init.upload_url, headers: { 'content-type': ctx.file.type(file), 'content-range': `bytes ${start}-${end - 1}/${size}` }, body: ctx.file.read(file, start, end) });
      if (r.status >= 300) throw plainError('tiktok', r);
    }
    const done = await poll(
      ctx,
      async () => {
        const s = await ttCall(ctx, '/post/publish/status/fetch/', { publish_id: init.publish_id });
        if (s.status === 'PUBLISH_COMPLETE' || s.status === 'SEND_TO_USER_INBOX') return s;
        if (s.status === 'FAILED') throw new SocialError(`TikTok couldn’t post the video (${s.fail_reason || 'no reason given'}).`, 'media');
        return undefined;
      },
      { every: 5000, max: 120 }
    );
    const id = String(done.publicaly_available_post_id?.[0] || init.publish_id);
    const user = creator?.creator_username || '';
    return { id, url: done.status === 'SEND_TO_USER_INBOX' ? '' : user ? `https://www.tiktok.com/@${user}/video/${id}` : '', ...(done.status === 'SEND_TO_USER_INBOX' ? { note: 'In your TikTok inbox: finish it in the TikTok app.' } : {}) };
  },
  async stats(posts, ctx) {
    const out = {};
    for (let i = 0; i < posts.length; i += 20) {
      const ids = posts.slice(i, i + 20).map((p) => p.id).filter((x) => /^\d+$/.test(x));
      if (!ids.length) continue;
      const r = await ctx.http({ method: 'POST', url: `${TT}/video/query/?fields=id,view_count,like_count,comment_count,share_count`, auth: true, ...jsonBody({ filters: { video_ids: ids } }) });
      for (const v of r.json?.data?.videos || []) out[v.id] = { views: v.view_count || 0, likes: v.like_count || 0, comments: v.comment_count || 0, shares: v.share_count || 0 };
    }
    return out;
  }
};

// =====================================================================================================================
// Facebook Pages (Graph API). The Page's own token from /me/accounts; Reels through the reels upload; pictures and text.
const FB = 'https://graph.facebook.com/v24.0';
async function fbPage(ctx, item) {
  const r = await ok(ctx, 'facebook', { method: 'GET', url: `${FB}/me/accounts?fields=id,name,access_token&limit=100`, auth: true });
  const pages = r.json?.data || [];
  const want = String(item?.options?.page || '').toLowerCase();
  const p = pages.find((x) => want && (x.id === want || String(x.name).toLowerCase() === want)) || pages[0];
  if (!p) throw new SocialError('This Facebook account manages no Page Kea can post to. You need to be an admin of the Page (or have “create content” on it).', 'account');
  return p;
}
const facebook = {
  async publish(item, ctx) {
    const page = await fbPage(ctx, item);
    const T = { access_token: page.access_token };
    const video = (item.media || []).find(isVideo);
    if (video) {
      const size = ctx.file.size(video);
      const start = await ok(ctx, 'facebook', { method: 'POST', url: `${FB}/${page.id}/video_reels?${qs({ upload_phase: 'start', ...T })}` });
      const vid = start.json?.video_id;
      await ok(ctx, 'facebook', { method: 'POST', url: start.json?.upload_url || `https://rupload.facebook.com/video-upload/v24.0/${vid}`, headers: { authorization: `OAuth ${page.access_token}`, offset: '0', file_size: String(size), 'content-type': 'application/octet-stream' }, body: ctx.file.read(video, 0, size) });
      await ok(ctx, 'facebook', { method: 'POST', url: `${FB}/${page.id}/video_reels?${qs({ upload_phase: 'finish', video_id: vid, video_state: 'PUBLISHED', description: item.caption, ...T })}` });
      return { id: String(vid), url: `https://www.facebook.com/reel/${vid}` };
    }
    const pic = (item.mediaUrls || []).find((u) => !isVideo(u));
    if (pic) {
      const r = await ok(ctx, 'facebook', { method: 'POST', url: `${FB}/${page.id}/photos?${qs({ url: pic, caption: item.caption, ...T })}` });
      return { id: String(r.json?.post_id || r.json?.id), url: `https://www.facebook.com/${r.json?.post_id || r.json?.id}` };
    }
    if ((item.media || []).some(isImage)) needUrls(item, 'facebook', 'pictures');
    const r = await ok(ctx, 'facebook', { method: 'POST', url: `${FB}/${page.id}/feed?${qs({ message: item.caption, ...T })}` });
    return { id: String(r.json?.id), url: `https://www.facebook.com/${r.json?.id}` };
  },
  async stats(posts, ctx) {
    const out = {};
    const page = await fbPage(ctx, posts[0]);
    for (const p of posts) {
      const r = await ctx.http({ method: 'GET', url: `${FB}/${p.id}?${qs({ fields: 'likes.summary(true).limit(0),comments.summary(true).limit(0)', access_token: page.access_token })}` });
      if (r.status !== 200) continue;
      out[p.id] = { likes: r.json?.likes?.summary?.total_count || 0, comments: r.json?.comments?.summary?.total_count || 0 };
    }
    return out;
  },
  async comments(post, ctx) {
    const page = await fbPage(ctx, post);
    const r = await ok(ctx, 'facebook', { method: 'GET', url: `${FB}/${post.id}/comments?${qs({ fields: 'id,message,from,created_time', limit: 50, access_token: page.access_token })}` });
    return (r.json?.data || []).map((c) => ({ id: c.id, text: c.message || '', author: c.from?.name || '', at: c.created_time || '' }));
  },
  async reply(item, ctx) {
    const page = await fbPage(ctx, item);
    const r = await ok(ctx, 'facebook', { method: 'POST', url: `${FB}/${encodeURIComponent(item.replyTo.commentId)}/comments?${qs({ message: item.caption, access_token: page.access_token })}` });
    return { id: r.json?.id || '' };
  }
};

// =====================================================================================================================
// Threads (graph.threads.com). A container, then threads_publish. Text, or a picture or video from a public link.
const TH = 'https://graph.threads.com/v1.0';
async function thMe(ctx) {
  const r = await ok(ctx, 'threads', { method: 'GET', url: `${TH}/me?fields=id,username`, auth: true });
  return { id: String(r.json?.id || ''), username: r.json?.username || '' };
}
async function thPost(ctx, me, params) {
  const c = await ok(ctx, 'threads', { method: 'POST', url: `${TH}/${me.id}/threads?${qs(params)}`, auth: true });
  if (params.media_type !== 'TEXT') await containerReady(ctx, 'threads', TH, c.json.id);
  const pub = await ok(ctx, 'threads', { method: 'POST', url: `${TH}/${me.id}/threads_publish?creation_id=${encodeURIComponent(c.json.id)}`, auth: true });
  return String(pub.json?.id || '');
}
const threads = {
  async publish(item, ctx) {
    const me = await thMe(ctx);
    const lim = await ctx.http({ method: 'GET', url: `${TH}/${me.id}/threads_publishing_limit?fields=quota_usage,config`, auth: true });
    const l = lim.json?.data?.[0];
    if (l && l.config?.quota_total && l.quota_usage >= l.config.quota_total) throw new SocialError(`Threads’ limit of ${l.config.quota_total} posts in 24 hours is reached for this account. The post waits and is tried again later.`, 'quota', { retryAfter: 'later' });
    if (item.caption.length > 500) throw new SocialError('A Threads post can be at most 500 characters.', 'length');
    const hasMedia = (item.media || []).length || (item.mediaUrls || []).length;
    const u = hasMedia ? needUrls(item, 'threads', 'pictures and videos')[0] : '';
    const id = await thPost(ctx, me, u ? { media_type: isVideo(u) ? 'VIDEO' : 'IMAGE', [isVideo(u) ? 'video_url' : 'image_url']: u, text: item.caption } : { media_type: 'TEXT', text: item.caption });
    return { id, url: `https://www.threads.com/@${me.username}` };
  },
  async stats(posts, ctx) {
    const out = {};
    for (const p of posts) {
      const r = await ctx.http({ method: 'GET', url: `${TH}/${p.id}/insights?metric=views,likes,replies,reposts,quotes,shares`, auth: true });
      if (r.status !== 200) continue;
      const v = Object.fromEntries((r.json?.data || []).map((m) => [m.name, +(m.values?.[0]?.value ?? m.total_value?.value ?? 0)]));
      out[p.id] = { views: v.views || 0, likes: v.likes || 0, comments: v.replies || 0, shares: (v.reposts || 0) + (v.shares || 0) + (v.quotes || 0) };
    }
    return out;
  },
  async comments(post, ctx) {
    const r = await ok(ctx, 'threads', { method: 'GET', url: `${TH}/${post.id}/replies?fields=id,text,username,timestamp`, auth: true });
    return (r.json?.data || []).map((c) => ({ id: c.id, text: c.text || '', author: c.username || '', at: c.timestamp || '' }));
  },
  async reply(item, ctx) {
    const me = await thMe(ctx);
    return { id: await thPost(ctx, me, { media_type: 'TEXT', text: item.caption, reply_to_id: item.replyTo.commentId }) };
  }
};

// =====================================================================================================================
// LinkedIn (Posts API, "Share on LinkedIn"): a member's post, with a video or picture uploaded from this PC.
const LI = 'https://api.linkedin.com';
const LI_HEAD = { 'linkedin-version': '202611', 'x-restli-protocol-version': '2.0.0' };
const linkedin = {
  async publish(item, ctx) {
    const me = await ok(ctx, 'linkedin', { method: 'GET', url: `${LI}/v2/userinfo`, auth: true });
    const author = `urn:li:person:${me.json?.sub}`;
    let media = null;
    const video = (item.media || []).find(isVideo);
    const pic = !video && (item.media || []).find(isImage);
    if (video) {
      const size = ctx.file.size(video);
      const init = await ok(ctx, 'linkedin', { method: 'POST', url: `${LI}/rest/videos?action=initializeUpload`, auth: true, headers: { ...LI_HEAD, 'content-type': 'application/json' }, body: JSON.stringify({ initializeUploadRequest: { owner: author, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false } }) });
      const v = init.json?.value || {};
      const parts = [];
      for (const ins of v.uploadInstructions || []) {
        const r = await ok(ctx, 'linkedin', { method: 'PUT', url: ins.uploadUrl, headers: { 'content-type': 'application/octet-stream' }, body: ctx.file.read(video, ins.firstByte, ins.lastByte + 1) });
        parts.push(String(r.headers.etag || '').replace(/"/g, ''));
      }
      await ok(ctx, 'linkedin', { method: 'POST', url: `${LI}/rest/videos?action=finalizeUpload`, auth: true, headers: { ...LI_HEAD, 'content-type': 'application/json' }, body: JSON.stringify({ finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken || '', uploadedPartIds: parts } }) });
      media = { id: v.video, ...(item.title ? { title: item.title } : {}) };
    } else if (pic) {
      const init = await ok(ctx, 'linkedin', { method: 'POST', url: `${LI}/rest/images?action=initializeUpload`, auth: true, headers: { ...LI_HEAD, 'content-type': 'application/json' }, body: JSON.stringify({ initializeUploadRequest: { owner: author } }) });
      const v = init.json?.value || {};
      const size = ctx.file.size(pic);
      await ok(ctx, 'linkedin', { method: 'PUT', url: v.uploadUrl, headers: { 'content-type': 'application/octet-stream' }, body: ctx.file.read(pic, 0, size) });
      media = { id: v.image };
    }
    const r = await ok(ctx, 'linkedin', {
      method: 'POST',
      url: `${LI}/rest/posts`,
      auth: true,
      headers: { ...LI_HEAD, 'content-type': 'application/json' },
      body: JSON.stringify({ author, commentary: item.caption.slice(0, 3000), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, ...(media ? { content: { media } } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false })
    });
    const urn = r.headers['x-restli-id'] || '';
    return { id: urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : '' };
  }
};

// =====================================================================================================================
// X (API v2): media in pieces (initialize, append, finalize, status), then the post. Billed per post by X.
const XA = 'https://api.x.com/2';
function multipart(fields) {
  const boundary = `kea${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"${Buffer.isBuffer(v) ? '; filename="blob"\r\nContent-Type: application/octet-stream' : ''}\r\n\r\n`));
    parts.push(Buffer.isBuffer(v) ? v : Buffer.from(String(v)));
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, body: Buffer.concat(parts) };
}
const x = {
  async publish(item, ctx) {
    if (item.caption.length > 280 && !item.options?.longPosts) throw new SocialError('An X post can be at most 280 characters (unless your account has longer posts: turn on “Long posts” in the step).', 'length');
    const ids = [];
    for (const f of (item.media || []).slice(0, 4)) {
      const size = ctx.file.size(f);
      const video = isVideo(f);
      const init = await ok(ctx, 'x', { method: 'POST', url: `${XA}/media/upload/initialize`, auth: true, ...jsonBody({ media_type: ctx.file.type(f), total_bytes: size, media_category: video ? 'tweet_video' : 'tweet_image' }) });
      const id = String(init.json?.data?.id || '');
      const SEG = 4 * MB;
      for (let i = 0, start = 0; start < size; i++, start += SEG) await ok(ctx, 'x', { method: 'POST', url: `${XA}/media/upload/${id}/append`, auth: true, ...multipart({ segment_index: i, media: ctx.file.read(f, start, Math.min(size, start + SEG)) }) });
      const fin = await ok(ctx, 'x', { method: 'POST', url: `${XA}/media/upload/${id}/finalize`, auth: true });
      let info = fin.json?.data?.processing_info;
      while (info && info.state !== 'succeeded') {
        if (info.state === 'failed') throw new SocialError(`X couldn’t use the ${video ? 'video' : 'picture'} (${info.error?.message || 'failed'}).`, 'media');
        await ctx.sleep(Math.max(1, +info.check_after_secs || 2) * 1000);
        info = (await ok(ctx, 'x', { method: 'GET', url: `${XA}/media/upload?command=STATUS&media_id=${id}`, auth: true })).json?.data?.processing_info;
      }
      ids.push(id);
    }
    const r = await ok(ctx, 'x', { method: 'POST', url: `${XA}/tweets`, auth: true, ...jsonBody({ text: item.caption, ...(ids.length ? { media: { media_ids: ids } } : {}) }) });
    const id = String(r.json?.data?.id || '');
    return { id, url: `https://x.com/i/web/status/${id}` };
  },
  async stats(posts, ctx) {
    const out = {};
    for (let i = 0; i < posts.length; i += 100) {
      const r = await ok(ctx, 'x', { method: 'GET', url: `${XA}/tweets?ids=${posts.slice(i, i + 100).map((p) => p.id).join(',')}&tweet.fields=public_metrics`, auth: true });
      for (const t of r.json?.data || []) out[t.id] = { views: t.public_metrics?.impression_count || 0, likes: t.public_metrics?.like_count || 0, comments: t.public_metrics?.reply_count || 0, shares: (t.public_metrics?.retweet_count || 0) + (t.public_metrics?.quote_count || 0) };
    }
    return out;
  }
};

// =====================================================================================================================
/**
 * The platforms: what each needs (`needs`, `setup` with the page to go to), its limits in plain words, its formats and
 * what Kea reads back. `checked`: the day these facts were read from the platform's documentation.
 */
const PLATFORMS = {
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    preset: 'youtube',
    formats: [
      { id: 'short', label: 'Short (vertical, up to 3 minutes)' },
      { id: 'video', label: 'Video' }
    ],
    needs: 'A YouTube channel on a Google account. Kea signs in with its own Google app.',
    setup: 'Settings → Connections → Sign in with a service → YouTube, and choose the account that owns the channel. Using your own Google Cloud project instead: turn on YouTube Data API v3 and YouTube Analytics API, make a “Desktop app” OAuth client, and publish the consent screen (in “Testing”, Google ends the sign-in after 7 days).',
    setupUrl: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
    limits: ['Uploads: 100 a day per Google project (their own daily count since 2026-06-01; each costs about 1 unit).', 'Reading stats and comments: 1 unit each, from 10,000 units a day; a reply costs 50.', 'Shorts: square or vertical, up to 3 minutes.'],
    docs: 'https://developers.google.com/youtube/v3/determine_quota_cost',
    checked: '2026-12-11',
    stats: true,
    comments: true,
    adapter: youtube
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    preset: 'instagram',
    formats: [
      { id: 'reel', label: 'Reel' },
      { id: 'post', label: 'Picture post' },
      { id: 'carousel', label: 'Carousel (2-20)' },
      { id: 'story', label: 'Story' }
    ],
    needs: 'An Instagram Business or Creator account (no Facebook Page needed) and your own Meta app with Instagram login.',
    setup: 'At developers.facebook.com/apps: Create app → add Instagram → “API setup with Instagram login”. Add the redirect URL http://localhost:53682/ and your account as an Instagram tester. Then Settings → Connections → Sign in with a service → Instagram, with the app’s Instagram app ID and secret. Posting for other people’s accounts needs Meta’s App Review.',
    setupUrl: 'https://developers.facebook.com/apps',
    limits: ['100 posts per account in 24 hours (a carousel counts as one).', 'Instagram fetches pictures and videos from a public link: give each post one.', 'Reels: 3 seconds to 15 minutes, MP4 or MOV, up to 300 MB; pictures JPEG.', 'Stats can lag up to 48 hours.'],
    docs: 'https://developers.facebook.com/docs/instagram-platform/content-publishing',
    checked: '2026-12-11',
    needsUrl: true,
    stats: true,
    comments: true,
    adapter: instagram
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    preset: 'tiktok',
    formats: [
      { id: 'video', label: 'Video' },
      { id: 'draft', label: 'Send to my TikTok drafts (finish in the app)' }
    ],
    needs: 'Your own TikTok developer app with Login Kit (Desktop) and the Content Posting API.',
    setup: 'At developers.tiktok.com: Manage apps → Connect an app; add Login Kit (Desktop, redirect http://127.0.0.1:53682/) and the Content Posting API with Direct Post, scopes user.info.basic, video.publish, video.upload, video.list. Then Settings → Connections → Sign in with a service → TikTok with the Client key and secret.',
    setupUrl: 'https://developers.tiktok.com/apps',
    limits: ['Until TikTok audits your app: posts only to a private account, as “Only me”, and at most 5 people a day.', 'About 15 posts a day per creator (TikTok’s own limit, shared by every app).', 'TikTok gives apps no way to read or answer comments.'],
    docs: 'https://developers.tiktok.com/doc/content-sharing-guidelines',
    checked: '2026-12-11',
    stats: true,
    comments: false,
    adapter: tiktok
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Page',
    preset: 'facebook',
    formats: [
      { id: 'reel', label: 'Reel or video' },
      { id: 'post', label: 'Post (text or picture)' }
    ],
    needs: 'A Facebook Page you manage, and your own Meta app with Facebook Login for Business.',
    setup: 'At developers.facebook.com/apps: Create app (Business) → Facebook Login for Business; add the redirect URL http://localhost:53682/. Then Settings → Connections → Sign in with a service → Facebook Page with the App ID and secret.',
    setupUrl: 'https://developers.facebook.com/apps',
    limits: ['Reels: 3 to 90 seconds, vertical; 30 Reels a day per Page through apps.', 'Pictures come from a public link.', 'Other people’s Pages need Meta’s App Review.'],
    docs: 'https://developers.facebook.com/docs/video-api/guides/reels-publishing',
    checked: '2026-12-11',
    stats: true,
    comments: true,
    adapter: facebook
  },
  threads: {
    id: 'threads',
    name: 'Threads',
    preset: 'threads',
    formats: [{ id: 'post', label: 'Post (text, picture or video)' }],
    needs: 'Your own Meta app with the Threads API use case.',
    setup: 'At developers.facebook.com/apps: Create app → “Access the Threads API”; add the redirect URL http://localhost:53682/ and yourself as a Threads tester. Then Settings → Connections → Sign in with a service → Threads.',
    setupUrl: 'https://developers.facebook.com/apps',
    limits: ['250 posts and 1,000 replies in 24 hours.', 'Text up to 500 characters; pictures and videos from a public link.'],
    docs: 'https://developers.facebook.com/docs/threads/troubleshooting',
    checked: '2026-12-11',
    needsUrl: true,
    stats: true,
    comments: true,
    adapter: threads
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    preset: 'linkedin',
    formats: [{ id: 'post', label: 'Post (text, picture or video)' }],
    needs: 'Your own LinkedIn app with “Share on LinkedIn” (self-serve).',
    setup: 'At linkedin.com/developers/apps: Create app; Products → Share on LinkedIn and Sign In with LinkedIn using OpenID Connect; Auth → redirect URL http://127.0.0.1:53682/. Then Settings → Connections → Sign in with a service → LinkedIn.',
    setupUrl: 'https://www.linkedin.com/developers/apps',
    limits: ['The sign-in lasts 60 days, then you sign in again.', 'Stats and comments need LinkedIn’s Community Management API (an application), so Kea doesn’t read them.', 'Videos 3 seconds to 30 minutes, up to 500 MB.'],
    docs: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api',
    checked: '2026-12-11',
    stats: false,
    comments: false,
    adapter: linkedin
  },
  x: {
    id: 'x',
    name: 'X',
    preset: 'x',
    formats: [{ id: 'post', label: 'Post (text, up to 4 pictures or a video)' }],
    needs: 'Your own X developer app (Native App, OAuth 2.0) with credits.',
    setup: 'At console.x.com: New App → User authentication → OAuth 2.0, Native App, callback http://127.0.0.1:53682/; buy credits. Then Settings → Connections → Sign in with a service → X with the Client ID.',
    setupUrl: 'https://console.x.com',
    limits: ['X bills each post: $0.015, or $0.20 with a link in it (pay per use, no free tier).', '100 posts per 15 minutes per account.', 'Reading stats costs $0.005 a post read.'],
    docs: 'https://docs.x.com/x-api/getting-started/pricing',
    checked: '2026-12-11',
    stats: true,
    comments: false,
    adapter: x
  }
};

/**
 * Problems Kea can see before anything is sent (shown in the queue and the Connections box): missing media, a file
 * where only a public link works, text too long. Returns plain sentences ([] when it's fine).
 */
function precheck(item) {
  const p = PLATFORMS[item.platform];
  if (!p) return ['Unknown platform.'];
  const out = [];
  const media = item.media || [];
  const urls = item.mediaUrls || [];
  if (item.kind === 'reply') {
    if (!p.comments) out.push(`${p.name} gives apps no way to answer comments.`);
    return out;
  }
  if (['youtube', 'tiktok'].includes(p.id) && !media.some(isVideo)) out.push(`${p.name} needs a video file.`);
  if (p.id === 'instagram' && !urls.length) out.push('Instagram fetches the media from a public link: add one.');
  if (p.id === 'instagram' && item.format === 'carousel' && urls.length < 2) out.push('A carousel needs 2 to 20 pictures or videos.');
  if (p.id === 'threads' && (media.length || urls.length) && !urls.length) out.push('Threads fetches pictures and videos from a public link: add one.');
  if (p.id === 'threads' && item.caption.length > 500) out.push('Threads posts are at most 500 characters.');
  if (p.id === 'x' && item.caption.length > 280 && !item.options?.longPosts) out.push('X posts are at most 280 characters.');
  if (p.id === 'youtube' && !String(item.title || item.caption).trim()) out.push('YouTube needs a title.');
  return out;
}

module.exports = { PLATFORMS, SocialError, plainError, precheck, ttChunks, multipart, isVideo, isImage };
