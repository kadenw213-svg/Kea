package com.kea.scholar;

import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * Which notifications buzz and which wait (Kea 0.122; the owner, 2026-12-01: "useful ones go through and things like
 * graded alerts dont become obnoxious"). Everything still lands in the app's Alerts; this only decides how each new
 * thing is announced:
 *
 *   PERSON   someone wrote to you (a class-site message)               at once, with sound
 *   URGENT   a class change: cancelled, moved, a new due date, today   at once, with sound
 *   NOW      a Kea account notice for you (an approval, a reply)        at once
 *   GATHER   any other announcement or notice                          one quiet notification per check
 *   GRADE    a grade                                                   a silent digest, at most every `gradeGap` hours
 *
 * Approvals the computer asks for (CheckWorker.approvals, 2026-12-11) don't go through these: an urgent one at once
 * (even in quiet hours), the rest as one "N posts waiting" held through quiet hours.
 *
 * Pure: no Android, so the rules read in one place.
 */
final class NotifyRules {
    static final int PERSON = 0, URGENT = 1, NOW = 2, GATHER = 3, GRADE = 4;

    private NotifyRules() {
    }

    // Words in an announcement's title or first lines that mean the plan for a class changed.
    private static final Pattern URGENT_WORDS = Pattern.compile(
        "(?i)\\b(cancel+(ed|ing)?|no class(es)?|class is off|moved|postponed|rescheduled|room change|new room|changed to|"
            + "now due|due date|deadline|extended|extension|closed|closure|today|tonight|tomorrow|this (morning|afternoon|evening)|"
            + "online instead|on zoom|instead of class)\\b");
    // Kea account notices that are about you and want an answer.
    private static final Pattern NOW_KINDS = Pattern.compile("(?i)join|approv|reply|support|message|decid");

    static int classify(JSONObject f) {
        String k = f.optString("kind");
        if (k.equals("grade")) return GRADE;
        if (k.equals("account")) return NOW_KINDS.matcher(f.optString("sub")).find() ? NOW : GATHER;
        if (k.equals("message") || !f.optString("conv").isEmpty() || !f.optString("from").isEmpty()) return PERSON;
        if (k.equals("due")) return URGENT;
        String body = f.optString("body");
        String text = f.optString("title") + "\n" + (body.length() > 300 ? body.substring(0, 300) : body);
        return URGENT_WORDS.matcher(text).find() ? URGENT : GATHER;
    }

    /** "22:30" as minutes after midnight, or -1. */
    static int minutes(String hhmm) {
        if (hhmm == null || !hhmm.matches("\\d{1,2}:\\d{2}")) return -1;
        String[] p = hhmm.split(":");
        int h = Integer.parseInt(p[0]), m = Integer.parseInt(p[1]);
        return h < 24 && m < 60 ? h * 60 + m : -1;
    }

    /** Inside quiet hours (from–to, across midnight when from is later than to). */
    static boolean quiet(String from, String to, int nowMin) {
        int a = minutes(from), b = minutes(to);
        if (a < 0 || b < 0 || a == b) return false;
        return a < b ? nowMin >= a && nowMin < b : nowMin >= a || nowMin < b;
    }

    /** Whether the grade digest may go out now: never in quiet hours, and `gapHours` since the last one (0: each check). */
    static boolean gradesDue(long lastAt, long now, int gapHours, boolean quiet) {
        return !quiet && (gapHours <= 0 || now - lastAt >= gapHours * 3600_000L);
    }
}
