package com.kea.scholar;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import androidx.work.Constraints;
import androidx.work.NetworkType;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * Every 15 minutes or so (Android decides the exact time), Kea asks the class site for each class's announcements and
 * grades, plus the student's messages and replies when the class site offers them, and notifies what's new. No
 * Claude, no PC: the phone talks to the class site directly. New items also go to the app's Inbox.
 */
public class CheckWorker extends Worker {
    static final String CHANNEL = "kea_classes";

    public CheckWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    /** The student's notification choices (Settings → Notifications), saved by KeaPlugin.setNotify. */
    static JSONObject prefs(Context ctx) {
        try {
            return new JSONObject(Store.plain(ctx).getString("notify", "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** Checks every `every` minutes (15 at the least, Android's limit; 0: only when Kea is opened or refreshed). */
    static void schedule(Context ctx) {
        int every = prefs(ctx).optInt("every", 15);
        SharedPreferences sp = Store.plain(ctx);
        WorkManager wm = WorkManager.getInstance(ctx);
        if (every <= 0) {
            wm.cancelUniqueWork("kea-check");
            sp.edit().putInt("everyScheduled", 0).apply();
            return;
        }
        every = Math.max(15, every);
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(CheckWorker.class, every, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        // (A new interval replaces the old schedule; the same one keeps it, so it isn't pushed back on every start.)
        boolean changed = sp.getInt("everyScheduled", -1) != every;
        wm.enqueueUniquePeriodicWork("kea-check", changed ? ExistingPeriodicWorkPolicy.REPLACE : ExistingPeriodicWorkPolicy.KEEP, req);
        sp.edit().putInt("everyScheduled", every).apply();
    }

    @NonNull
    @Override
    public Result doWork() {
        try {
            Context ctx = getApplicationContext();
            try {
                check(ctx, true);
            } catch (Exception e) {
                // (The class site not answering doesn't stop the rest.)
            }
            accountNotices(ctx);
            approvals(ctx);
            dueReminders(ctx);
            release(ctx);
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        }
    }

    /** One check. Returns the new items (also notified when `notify`). Call off the main thread. */
    static List<JSONObject> check(Context ctx, boolean notify) throws Exception {
        SharedPreferences sp = Store.plain(ctx);
        String home = Store.home(ctx);
        JSONObject watch = new JSONObject(sp.getString("watch", "{}"));
        JSONArray courses = watch.optJSONArray("courses");
        List<JSONObject> fresh = new ArrayList<>();
        if (home.isEmpty() || courses == null) return fresh;
        String le = watch.optString("le", "1.74");
        Set<String> seen = new java.util.LinkedHashSet<>();
        JSONArray seenArr = new JSONArray(sp.getString("seen", "[]"));
        for (int i = 0; i < seenArr.length(); i++) seen.add(seenArr.getString(i));
        boolean seeded = sp.getBoolean("seeded", false);
        Uri base = Uri.parse(home);

        if (ClassSite.canvas(ctx)) {
            checkCanvas(ctx, base, courses, seen, fresh);
            return finish(ctx, sp, seen, fresh, seeded, notify, courses);
        }
        for (int i = 0; i < courses.length(); i++) {
            JSONObject c = courses.getJSONObject(i);
            String code = c.optString("code"), ou = c.optString("ou");
            if (ou.isEmpty()) continue;
            try {
            // Announcements.
            ClassSite.Answer a = ClassSite.get(ctx, base.buildUpon().encodedPath("/d2l/api/le/" + le + "/" + ou + "/news/").clearQuery().build().toString());
            if (a.status == 200 && a.body.trim().startsWith("[")) {
                JSONArray news = new JSONArray(a.body);
                for (int k = 0; k < news.length(); k++) {
                    JSONObject n = news.getJSONObject(k);
                    if (n.optBoolean("IsHidden")) continue;
                    String key = "news:" + code + ":" + n.optString("Id") + ":" + n.optString("LastModifiedDate");
                    if (fresh(seen, key)) {
                        JSONObject body = n.optJSONObject("Body");
                        String text = body == null ? "" : body.optString("Text", "");
                        fresh.add(item("announcement", code, n.optString("Title"), text, n.optString("StartDate"),
                            base.buildUpon().encodedPath("/d2l/le/news/" + ou + "/" + n.optString("Id") + "/view").encodedQuery("ou=" + ou).build().toString()));
                    }
                }
            }
            // Grades (with the instructor's comment).
            ClassSite.Answer g = ClassSite.get(ctx, base.buildUpon().encodedPath("/d2l/api/le/" + le + "/" + ou + "/grades/values/myGradeValues/").clearQuery().build().toString());
            if (g.status == 200 && g.body.trim().startsWith("[")) {
                JSONArray grades = new JSONArray(g.body);
                for (int k = 0; k < grades.length(); k++) {
                    JSONObject v = grades.getJSONObject(k);
                    if (v.isNull("PointsNumerator") && v.optString("DisplayedGrade", "").trim().isEmpty()) continue;
                    JSONObject com = v.optJSONObject("Comments");
                    String comment = com == null ? "" : com.optString("Text", "");
                    String score = v.isNull("PointsDenominator") ? v.optString("DisplayedGrade") : trim(v.optDouble("PointsNumerator")) + " / " + trim(v.optDouble("PointsDenominator"));
                    String key = "grade:" + code + ":" + v.optString("GradeObjectIdentifier") + ":" + score + ":" + comment.hashCode();
                    if (fresh(seen, key)) {
                        JSONObject gi = item("grade", code, "New grade: " + v.optString("GradeObjectName"), score + (comment.isEmpty() ? "" : "\n\n" + comment), "",
                            base.buildUpon().encodedPath("/d2l/lms/grades/my_grades/main.d2l").encodedQuery("ou=" + ou).build().toString());
                        gi.put("gid", code + ":" + v.optString("GradeObjectIdentifier"));
                        gi.put("score", score);
                        fresh.add(gi);
                    }
                }
            }
            } catch (Exception ignored) {
                // (One class not answering doesn't stop the others.)
            }
        }

        // Messages and updates (replies to your posts, feedback): the class site's own alert menus.
        java.util.regex.Matcher hm = java.util.regex.Pattern.compile("/d2l/home/(\\d+)").matcher(home);
        if (hm.find()) {
            String homeOu = hm.group(1);
            int[] cats = {1, 2, 0};
            for (int cat : cats) {
                try {
                    ClassSite.Answer al = ClassSite.get(ctx, base.buildUpon().encodedPath("/d2l/MiniBar/" + homeOu + "/ActivityFeed/GetAlertsDaylight")
                        .encodedQuery("Category=" + cat + "&_d2l_prc%24headingLevel=2&_d2l_prc%24scope=&_d2l_prc%24hasActiveForm=false&isXhr=true&requestId=1").build().toString());
                    if (al.status != 200) continue;
                    String html = al.body;
                    try {
                        JSONObject j = new JSONObject(html.replaceFirst("^while\\(1\\);", ""));
                        JSONObject payload = j.optJSONObject("Payload");
                        html = payload != null ? payload.optString("Html", html) : j.optString("Html", html);
                    } catch (Exception ignored) {
                    }
                    java.util.regex.Matcher li = java.util.regex.Pattern.compile("<li[^>]*>([\\s\\S]*?)</li>", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(html);
                    while (li.find()) {
                        String inner = li.group(1);
                        String text = android.text.Html.fromHtml(inner, android.text.Html.FROM_HTML_MODE_COMPACT).toString().replaceAll("[ \\t]+", " ").trim();
                        if (text.length() < 4 || text.matches("(?is).*no (new )?(alerts|messages|updates).*")) continue;
                        String key = "alert:" + cat + ":" + text.hashCode();
                        if (!fresh(seen, key)) continue;
                        java.util.regex.Matcher href = java.util.regex.Pattern.compile("href=\"([^\"]+)\"").matcher(inner);
                        String url = "";
                        if (href.find() && !href.group(1).startsWith("javascript")) {
                            try {
                                url = new java.net.URI(home).resolve(href.group(1).replace("&amp;", "&")).toString();
                            } catch (Exception ignored) {
                            }
                        }
                        String course = "";
                        for (int i = 0; i < courses.length(); i++) if (text.contains(courses.getJSONObject(i).optString("code"))) course = courses.getJSONObject(i).optString("code");
                        String[] lines = text.split("\n", 2);
                        fresh.add(item("news", course, lines[0], lines.length > 1 ? lines[1].trim() : lines[0], "", url));
                    }
                } catch (Exception ignored) {
                }
            }
        }

        return finish(ctx, sp, seen, fresh, seeded, notify, courses);
    }

    /**
     * A Canvas school: each class's announcements and graded work (with the instructor's comments), and unread messages
     * from Canvas's Inbox, from Canvas's data API.
     */
    static void checkCanvas(Context ctx, Uri base, JSONArray courses, Set<String> seen, List<JSONObject> fresh) throws Exception {
        for (int i = 0; i < courses.length(); i++) {
            JSONObject c = courses.getJSONObject(i);
            String code = c.optString("code"), ou = c.optString("ou");
            if (ou.isEmpty()) continue;
            try {
            ClassSite.Answer a = ClassSite.get(ctx, base.buildUpon().encodedPath("/api/v1/courses/" + ou + "/discussion_topics").encodedQuery("only_announcements=true&per_page=30").build().toString());
            if (a.status == 200 && a.body.trim().startsWith("[")) {
                JSONArray news = new JSONArray(a.body);
                for (int k = 0; k < news.length(); k++) {
                    JSONObject n = news.getJSONObject(k);
                    String key = "news:" + code + ":" + n.optString("id") + ":" + n.optString("posted_at");
                    if (fresh(seen, key)) {
                        String text = android.text.Html.fromHtml(n.optString("message", ""), android.text.Html.FROM_HTML_MODE_COMPACT).toString().trim();
                        fresh.add(item("announcement", code, n.optString("title"), text, n.optString("posted_at", ""), n.optString("html_url", "")));
                    }
                }
            }
            ClassSite.Answer g = ClassSite.get(ctx, base.buildUpon().encodedPath("/api/v1/courses/" + ou + "/students/submissions").encodedQuery("per_page=100&include[]=assignment&include[]=submission_comments").build().toString());
            if (g.status == 200 && g.body.trim().startsWith("[")) {
                JSONArray subs = new JSONArray(g.body);
                for (int k = 0; k < subs.length(); k++) {
                    JSONObject s = subs.getJSONObject(k);
                    // Only a real score or grade (Canvas gives one only once the grade is posted to the student).
                    if (s.isNull("score") && s.optString("grade", "").trim().isEmpty() && !s.optBoolean("excused")) continue;
                    JSONObject asg = s.optJSONObject("assignment");
                    String name = asg == null ? "an assignment" : asg.optString("name");
                    String comment = "";
                    JSONArray cs = s.optJSONArray("submission_comments");
                    if (cs != null && cs.length() > 0) comment = cs.getJSONObject(cs.length() - 1).optString("comment", "");
                    String score = s.optBoolean("excused") ? "Excused"
                        : !s.isNull("score") && asg != null && !asg.isNull("points_possible") ? trim(s.optDouble("score")) + " / " + trim(asg.optDouble("points_possible"))
                        : s.optString("grade");
                    String key = "grade:" + code + ":" + s.optString("assignment_id") + ":" + score + ":" + comment.hashCode();
                    if (fresh(seen, key)) {
                        JSONObject gi = item("grade", code, "New grade: " + name, score + (comment.isEmpty() ? "" : "\n\n" + comment), "",
                            base.buildUpon().encodedPath("/courses/" + ou + "/grades").clearQuery().build().toString());
                        gi.put("gid", code + ":" + s.optString("assignment_id"));
                        gi.put("score", score);
                        fresh.add(gi);
                    }
                }
            }
            } catch (Exception ignored) {
                // (One class not answering doesn't stop the others.)
            }
        }
        // Unread messages in Canvas's Inbox.
        ClassSite.Answer m = ClassSite.get(ctx, base.buildUpon().encodedPath("/api/v1/conversations").encodedQuery("scope=unread&per_page=20").build().toString());
        if (m.status == 200 && m.body.trim().startsWith("[")) {
            JSONArray list = new JSONArray(m.body);
            for (int k = 0; k < list.length(); k++) {
                JSONObject cv = list.getJSONObject(k);
                String key = "msg:" + cv.optString("id") + ":" + cv.optString("last_message_at");
                if (!fresh(seen, key)) continue;
                String context = cv.optString("context_name", "");
                String course = "";
                for (int i = 0; i < courses.length(); i++) {
                    String code = courses.getJSONObject(i).optString("code");
                    String spaced = code.replaceAll("([A-Za-z]+)(\\d+)", "$1 $2");
                    if (!code.isEmpty() && (context.contains(code) || context.contains(spaced))) course = code;
                }
                // The whole message and its sender (the list only has the start of the last message).
                String body = cv.optString("last_message", "");
                String from = "";
                try {
                    ClassSite.Answer full = ClassSite.get(ctx, base.buildUpon().encodedPath("/api/v1/conversations/" + cv.optString("id")).clearQuery().build().toString());
                    if (full.status == 200 && full.body.trim().startsWith("{")) {
                        JSONObject conv = new JSONObject(full.body);
                        JSONArray msgs = conv.optJSONArray("messages");
                        JSONArray people = conv.optJSONArray("participants");
                        if (msgs != null && msgs.length() > 0) {
                            JSONObject last = msgs.getJSONObject(0);
                            if (!last.optString("body", "").trim().isEmpty()) body = last.optString("body").trim();
                            if (people != null) for (int p = 0; p < people.length(); p++) {
                                JSONObject who = people.getJSONObject(p);
                                if (who.optString("id").equals(last.optString("author_id"))) from = who.optString("name", "");
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
                JSONObject it = item("news", course, cv.optString("subject", "Message"), body, cv.optString("last_message_at", ""),
                    base.buildUpon().encodedPath("/conversations/" + cv.optString("id")).clearQuery().build().toString());
                it.put("from", from);
                it.put("conv", cv.optString("id"));
                fresh.add(it);
            }
        }
    }

    /** Remember what was seen (newest last, capped), keep the new items for the app's Inbox, and notify them. */
    static List<JSONObject> finish(Context ctx, SharedPreferences sp, Set<String> seen, List<JSONObject> fresh, boolean seeded, boolean notify, JSONArray courses) throws Exception {
        // Classes checked before (a new term's classes, or one added since, are only noted the first time).
        JSONArray known = arr(sp, "seededCourses");
        Set<String> knownSet = new HashSet<>();
        for (int i = 0; i < known.length(); i++) knownSet.add(known.getString(i));
        if (seeded) {
            List<JSONObject> kept = new ArrayList<>();
            for (JSONObject f : fresh) if (f.optString("course").isEmpty() || knownSet.contains(f.optString("course"))) kept.add(f);
            fresh = kept;
        }
        JSONArray nowKnown = new JSONArray();
        for (int i = 0; i < courses.length(); i++) nowKnown.put(courses.getJSONObject(i).optString("code"));
        sp.edit().putString("seededCourses", nowKnown.toString()).apply();
        JSONArray keep = new JSONArray();
        List<String> all = new ArrayList<>(seen);
        for (int i = Math.max(0, all.size() - 3000); i < all.size(); i++) keep.put(all.get(i));
        SharedPreferences.Editor e = sp.edit().putString("seen", keep.toString()).putBoolean("seeded", true);
        if (seeded && !fresh.isEmpty()) {
            JSONArray inbox = new JSONArray(sp.getString("phoneInbox", "[]"));
            JSONArray merged = new JSONArray();
            for (JSONObject f : fresh) merged.put(f);
            for (int i = 0; i < inbox.length() && merged.length() < 300; i++) merged.put(inbox.get(i));
            e.putString("phoneInbox", merged.toString());
        }
        e.apply();
        if (seeded && notify) announce(ctx, fresh);
        return seeded ? fresh : new ArrayList<>();
    }

    static String trim(double d) {
        return d == Math.floor(d) ? String.valueOf((long) d) : String.valueOf(Math.round(d * 100) / 100.0);
    }

    static JSONObject item(String kind, String course, String title, String body, String at, String url) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", kind + ":" + course + ":" + title.hashCode() + ":" + body.hashCode());
        o.put("kind", kind);
        o.put("course", course);
        o.put("title", title);
        o.put("body", body);
        java.text.SimpleDateFormat utc = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US);
        utc.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        o.put("at", at.isEmpty() ? utc.format(new java.util.Date()) : at);
        o.put("url", url);
        o.put("read", false);
        return o;
    }

    /** What kind of notification an item is: messages, announcements or grades (each can be turned off). */
    static String kindOf(JSONObject f) {
        int c = NotifyRules.classify(f);
        return c == NotifyRules.GRADE ? "grades" : c == NotifyRules.PERSON ? "messages" : f.optString("kind").equals("due") ? "due" : "announcements";
    }

    /** Whether the student wants this one notified: its kind and its class turned on (it's in the Inbox either way). */
    static boolean wanted(Context ctx, JSONObject f) {
        JSONObject p = prefs(ctx);
        if (kindOf(f).equals("due")) return true;
        if (p.has(kindOf(f)) && !p.optBoolean(kindOf(f), true)) return false;
        JSONObject off = p.optJSONObject("classesOff");
        return off == null || f.optString("course").isEmpty() || !off.optBoolean(f.optString("course"), false);
    }

    /** Inside the quiet hours ("22:00" to "07:00"): notified without a sound or buzz. */
    static boolean quiet(Context ctx) {
        JSONObject p = prefs(ctx);
        java.util.Calendar c = java.util.Calendar.getInstance();
        return NotifyRules.quiet(p.optString("quietFrom", ""), p.optString("quietTo", ""), c.get(java.util.Calendar.HOUR_OF_DAY) * 60 + c.get(java.util.Calendar.MINUTE));
    }

    /** The notification channels: people and class changes loud, the gathered ones quiet, grades silent. */
    static String channel(Context ctx, String id) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(id) == null) {
            String name;
            int imp;
            switch (id) {
                case "kea_messages": name = "Messages"; imp = NotificationManager.IMPORTANCE_HIGH; break;
                case "kea_urgent": name = "Class changes"; imp = NotificationManager.IMPORTANCE_HIGH; break;
                case "kea_due": name = "Due soon"; imp = NotificationManager.IMPORTANCE_DEFAULT; break;
                case "kea_approvals": name = "Approvals"; imp = NotificationManager.IMPORTANCE_HIGH; break;
                case "kea_grades": name = "Grades"; imp = NotificationManager.IMPORTANCE_LOW; break;
                default: name = "Announcements"; imp = NotificationManager.IMPORTANCE_LOW; break;
            }
            nm.createNotificationChannel(new NotificationChannel(id, name, imp));
        }
        return id;
    }

    static void post(Context ctx, JSONObject f) {
        String kind = kindOf(f);
        int cls = NotifyRules.classify(f);
        String chan = cls == NotifyRules.PERSON ? "kea_messages" : kind.equals("due") ? "kea_due" : "kea_urgent";
        Intent open = new Intent(ctx, MainActivity.class).putExtra("open", NotifyRules.classify(f) == NotifyRules.PERSON ? "messages" : kind.equals("due") ? "today" : "alerts").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int nid = f.optString("id").hashCode();
        PendingIntent pi = PendingIntent.getActivity(ctx, nid, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String course = f.optString("course"), from = f.optString("from"), title = f.optString("title"), body = f.optString("body");
        // A message: who sent it and the class, then the whole message (its subject first). Others: the class and title.
        boolean msg = kind.equals("messages");
        String head = msg && !from.isEmpty() ? from + (course.isEmpty() ? "" : " · " + course) : (course.isEmpty() ? "" : course + ": ") + title;
        String text = msg && !from.isEmpty() ? (title.isEmpty() || body.startsWith(title) ? body : title + "\n\n" + body) : body;
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel(ctx, chan))
            .setSmallIcon(R.drawable.ic_stat_kea)
            .setColor(0xFF8AB4F8)
            .setContentTitle(head)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setGroup(GROUP)
            .setSilent(f.optBoolean("silent", false))
            .setContentIntent(pi);
        if (msg) {
            if (!f.optString("conv").isEmpty() && Build.VERSION.SDK_INT >= 24) {
                // Reply right here: the answer goes to the conversation on the class site (ReplyReceiver).
                androidx.core.app.RemoteInput in = new androidx.core.app.RemoteInput.Builder(ReplyReceiver.KEY).setLabel("Reply to " + (from.isEmpty() ? "the message" : from)).build();
                Intent r = new Intent(ctx, ReplyReceiver.class).putExtra("conv", f.optString("conv")).putExtra("url", f.optString("url")).putExtra("nid", nid).putExtra("head", head);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent rp = PendingIntent.getBroadcast(ctx, nid, r, flags);
                b.addAction(new NotificationCompat.Action.Builder(R.drawable.ic_stat_kea, "Reply", rp).addRemoteInput(in).setAllowGeneratedReplies(false).build());
            } else if (!f.optString("url").isEmpty()) {
                // (No way to send it from here: Reply opens the message on the class site, in Kea.)
                Intent site = new Intent(ctx, SiteActivity.class).putExtra("mode", "open").putExtra("url", f.optString("url")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                b.addAction(R.drawable.ic_stat_kea, "Reply", PendingIntent.getActivity(ctx, nid + 1, site, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            }
        }
        try {
            NotificationManagerCompat.from(ctx).notify(f.optString("id").hashCode(), b.build());
        } catch (SecurityException ignored) {
            // Notifications not allowed yet: the item is still in the Inbox.
        }
    }

    // ---------- Sorting what's new (NotifyRules) ----------
    static final String GROUP = "kea";

    /** A key not seen before (true), or seen again: either way it becomes the newest, so it's kept longest. */
    static boolean fresh(Set<String> seen, String key) {
        boolean isNew = !seen.remove(key);
        seen.add(key);
        return isNew;
    }

    static JSONArray arr(SharedPreferences sp, String key) {
        try {
            return new JSONArray(sp.getString(key, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** New things from one check: each to its place (at once, held for quiet hours, the gathered summary, the grade digest). */
    static void announce(Context ctx, List<JSONObject> fresh) throws Exception {
        SharedPreferences sp = Store.plain(ctx);
        JSONArray held = arr(sp, "held");
        JSONArray grades = arr(sp, "gradeQueue");
        JSONArray told = arr(sp, "gradeTold");
        Set<String> toldSet = new HashSet<>();
        for (int i = 0; i < told.length(); i++) toldSet.add(told.getString(i));
        for (JSONObject f : fresh) {
            if (!wanted(ctx, f)) continue;
            if (NotifyRules.classify(f) == NotifyRules.GRADE) {
                // (A grade already told about, its score or comment changed since: in Alerts, never another buzz.)
                String gid = f.optString("gid", f.optString("id"));
                if (!toldSet.add(gid)) continue;
                told.put(gid);
                grades.put(f);
            } else held.put(f);
        }
        JSONArray toldKeep = new JSONArray();
        for (int i = Math.max(0, told.length() - 2000); i < told.length(); i++) toldKeep.put(told.get(i));
        sp.edit().putString("held", trimmed(held, 60).toString()).putString("gradeQueue", trimmed(grades, 60).toString()).putString("gradeTold", toldKeep.toString()).apply();
        release(ctx);
    }

    static JSONArray trimmed(JSONArray a, int max) throws Exception {
        JSONArray out = new JSONArray();
        for (int i = Math.max(0, a.length() - max); i < a.length(); i++) out.put(a.get(i));
        return out;
    }

    /** Out of quiet hours: what was held goes out (people and class changes one by one, the rest as one), and the grade digest when it's due. */
    static void release(Context ctx) {
        try {
            if (quiet(ctx)) return;
            SharedPreferences sp = Store.plain(ctx);
            JSONArray held = arr(sp, "held");
            List<JSONObject> gather = new ArrayList<>();
            int loud = 0;
            for (int i = 0; i < held.length(); i++) {
                JSONObject f = held.getJSONObject(i);
                int c = NotifyRules.classify(f);
                if ((c == NotifyRules.PERSON || c == NotifyRules.URGENT || c == NotifyRules.NOW) && loud < 8) {
                    post(ctx, f);
                    loud++;
                } else gather.add(f);
            }
            if (!gather.isEmpty()) summary(ctx, "kea_announcements", 7001, gather.size() == 1 ? (gather.get(0).optString("course").isEmpty() ? "" : gather.get(0).optString("course") + ": ") + gather.get(0).optString("title") : gather.size() + " new announcements", gather, false);
            sp.edit().putString("held", "[]").apply();
            JSONObject p = prefs(ctx);
            JSONArray grades = arr(sp, "gradeQueue");
            if (grades.length() > 0 && NotifyRules.gradesDue(sp.getLong("gradeAt", 0), System.currentTimeMillis(), p.optInt("gradeGap", 3), false)) {
                List<JSONObject> list = new ArrayList<>();
                for (int i = 0; i < grades.length(); i++) list.add(grades.getJSONObject(i));
                summary(ctx, "kea_grades", 7002, list.size() == 1 ? "New grade: " + list.get(0).optString("course") : list.size() + " new grades", list, !p.optBoolean("scoresOnLock", false));
                sp.edit().putString("gradeQueue", "[]").putLong("gradeAt", System.currentTimeMillis()).apply();
            }
        } catch (Exception ignored) {
        }
    }

    /** One quiet notification listing several things (each line: class, title, and the score for a grade). */
    static void summary(Context ctx, String chan, int nid, String head, List<JSONObject> items, boolean hideScores) {
        Intent open = new Intent(ctx, MainActivity.class).putExtra("open", chan.equals("kea_due") ? "today" : "alerts").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, nid, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.InboxStyle style = new NotificationCompat.InboxStyle().setBigContentTitle(head);
        StringBuilder first = new StringBuilder();
        for (int i = 0; i < items.size() && i < 7; i++) {
            JSONObject f = items.get(i);
            String course = f.optString("course");
            String title = f.optString("title").replaceFirst("^New grade: ", "");
            String score = f.optString("score");
            String line = (course.isEmpty() ? "" : course + " · ") + title + (score.isEmpty() ? "" : " · " + score);
            style.addLine(line);
            if (i == 0) first.append(line);
        }
        if (items.size() > 7) style.setSummaryText("and " + (items.size() - 7) + " more in Kea");
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel(ctx, chan))
            .setSmallIcon(R.drawable.ic_stat_kea)
            .setColor(0xFF8AB4F8)
            .setContentTitle(head)
            .setContentText(first.toString())
            .setStyle(style)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setGroup(GROUP)
            .setContentIntent(pi);
        if (hideScores) {
            // (On the lock screen: that grades came in, not what they were.)
            b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
            b.setPublicVersion(new NotificationCompat.Builder(ctx, chan).setSmallIcon(R.drawable.ic_stat_kea).setContentTitle(head).setContentText("Open Kea to see them.").build());
        }
        try {
            NotificationManagerCompat.from(ctx).notify(nid, b.build());
        } catch (SecurityException ignored) {
        }
    }

    // ---------- The Kea account's notices (KeaC /v1/me/notifications) ----------
    static void accountNotices(Context ctx) {
        try {
            if (Hub.token(ctx).isEmpty()) return;
            Hub.Answer a = Hub.request(ctx, "GET", "/v1/me/notifications?limit=20", null, null, true, null, false, false, 6000, 10000);
            if (a.status != 200) return;
            JSONArray list = new JSONObject(a.body).optJSONArray("notifications");
            if (list == null) return;
            SharedPreferences sp = Store.plain(ctx);
            boolean first = !sp.contains("acctSeen");
            JSONArray seenArr = arr(sp, "acctSeen");
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < seenArr.length(); i++) seen.add(seenArr.getString(i));
            List<JSONObject> fresh = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject n = list.getJSONObject(i);
                String id = "acct:" + n.optString("id");
                if (!n.isNull("readAt") || !seen.add(id)) continue;
                seenArr.put(id);
                JSONObject f = item("account", "", n.optString("title"), n.optString("body"), "", "");
                f.put("sub", n.optString("kind"));
                fresh.add(f);
            }
            sp.edit().putString("acctSeen", trimmed(seenArr, 500).toString()).apply();
            // (The first time: what's there already is only in Alerts, never a burst of notifications.)
            if (!first && !fresh.isEmpty()) announce(ctx, fresh);
        } catch (Exception ignored) {
        }
    }

    // ---------- Approvals (2026-12-11): what Kea on the computer asks you to approve (feed/approvals.json) ----------
    // Each new request once: an urgent one at once, even in quiet hours; the others as one "N posts waiting" (or
    // "N approvals waiting"), held through quiet hours (they're announced at the first check after). Tapping opens the
    // app's Approvals, where the answer is given and signed (the notification itself never approves).
    static void approvals(Context ctx) {
        try {
            if (Hub.token(ctx).isEmpty()) return;
            SharedPreferences sp = Store.plain(ctx);
            String path = sp.getString("approvalsPath", "");
            if (path.isEmpty()) return;
            StringBuilder enc = new StringBuilder();
            for (String seg : path.split("/")) enc.append(enc.length() == 0 ? "" : "/").append(Uri.encode(seg));
            Hub.Answer a = Hub.request(ctx, "GET", "/v1/files/" + enc, null, null, true, null, false, false, 6000, 10000);
            if (a.status != 200) return;
            JSONArray list = new JSONObject(a.body).optJSONArray("requests");
            if (list == null) return;
            JSONArray seenArr = arr(sp, "apSeen");
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < seenArr.length(); i++) seen.add(seenArr.getString(i));
            boolean q = quiet(ctx);
            long now = System.currentTimeMillis();
            List<JSONObject> later = new ArrayList<>();
            int waiting = 0, posts = 0;
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                if (!r.optString("status").equals("waiting")) continue;
                long exp = r.optLong("expiresAt", 0);
                if (exp > 0 && exp <= now) continue;
                waiting++;
                if (r.optString("kind").equals("post") || r.optString("kind").equals("reply")) posts++;
                String id = "ap:" + r.optString("id");
                if (seen.contains(id)) continue;
                if (r.optBoolean("urgent", false)) {
                    seen.add(id);
                    seenArr.put(id);
                    approvalNote(ctx, id.hashCode(), r.optString("title"), r.optString("message").isEmpty() ? "Open Kea to approve or reject." : r.optString("message"), false);
                } else if (!q) {
                    seen.add(id);
                    seenArr.put(id);
                    later.add(r);
                }
            }
            sp.edit().putString("apSeen", trimmed(seenArr, 300).toString()).apply();
            if (later.isEmpty()) return;
            String head = later.size() == 1 && waiting == 1 ? later.get(0).optString("title")
                : posts == waiting ? waiting + " posts waiting for your OK" : waiting + " approvals waiting for you";
            String text = later.size() == 1 && waiting == 1 && !later.get(0).optString("message").isEmpty() ? later.get(0).optString("message") : "Open Kea to approve or reject.";
            approvalNote(ctx, 7010, head, text, false);
        } catch (Exception ignored) {
        }
    }

    static void approvalNote(Context ctx, int nid, String head, String text, boolean silent) {
        Intent open = new Intent(ctx, MainActivity.class).putExtra("open", "approvals").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, nid, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel(ctx, "kea_approvals"))
            .setSmallIcon(R.drawable.ic_stat_kea)
            .setColor(0xFF8AB4F8)
            .setContentTitle(head)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setSilent(silent)
            .setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(nid, b.build());
        } catch (SecurityException ignored) {
        }
    }

    // ---------- Due soon (the app keeps "due": work not checked off in the next two days, KeaPlugin.setDue) ----------
    static void dueReminders(Context ctx) {
        try {
            SharedPreferences sp = Store.plain(ctx);
            JSONObject p = prefs(ctx);
            JSONArray due = arr(sp, "due");
            if (due.length() == 0) return;
            java.text.SimpleDateFormat dayFmt = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
            java.util.Calendar c = java.util.Calendar.getInstance();
            String today = dayFmt.format(c.getTime());
            java.util.Calendar t = (java.util.Calendar) c.clone();
            t.add(java.util.Calendar.DAY_OF_YEAR, 1);
            String tomorrow = dayFmt.format(t.getTime());
            int nowMin = c.get(java.util.Calendar.HOUR_OF_DAY) * 60 + c.get(java.util.Calendar.MINUTE);
            JSONArray done = arr(sp, "dueTold");
            Set<String> told = new HashSet<>();
            for (int i = 0; i < done.length(); i++) told.add(done.getString(i));
            List<JSONObject> fresh = new ArrayList<>();
            // The evening before: one line per thing due tomorrow.
            int evening = NotifyRules.minutes(p.optString("dueEvening", "19:00"));
            if (evening >= 0 && nowMin >= evening && told.add("eve:" + today)) {
                List<JSONObject> list = new ArrayList<>();
                for (int i = 0; i < due.length(); i++) if (due.getJSONObject(i).optString("date").equals(tomorrow)) list.add(due.getJSONObject(i));
                if (!list.isEmpty()) {
                    done.put("eve:" + today);
                    summary(ctx, "kea_due", 7003, list.size() == 1 ? "Due tomorrow: " + list.get(0).optString("title") : list.size() + " things due tomorrow", list, false);
                }
            }
            // A few hours before each due time.
            int hours = p.optInt("dueHours", 2);
            if (hours > 0) {
                java.text.SimpleDateFormat at = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.US);
                long now = System.currentTimeMillis();
                for (int i = 0; i < due.length(); i++) {
                    JSONObject d = due.getJSONObject(i);
                    if (d.optString("due").isEmpty()) continue;
                    long when;
                    try {
                        when = at.parse(d.optString("date") + " " + d.optString("due")).getTime();
                    } catch (Exception e) {
                        continue;
                    }
                    String key = "due:" + d.optString("id") + ":" + d.optString("date") + d.optString("due");
                    if (when > now && when - now <= hours * 3600_000L && told.add(key)) {
                        done.put(key);
                        JSONObject f = item("due", d.optString("course"), "Due " + (d.optString("date").equals(today) ? "today" : "soon") + ": " + d.optString("title"), d.optString("time"), "", "");
                        fresh.add(f);
                    }
                }
            }
            sp.edit().putString("dueTold", trimmed(done, 400).toString()).apply();
            // (Not held for quiet hours, which would bring them after the deadline: silent then instead.)
            boolean q = quiet(ctx);
            for (JSONObject f : fresh) {
                if (q) f.put("silent", true);
                post(ctx, f);
            }
        } catch (Exception ignored) {
        }
    }
}
