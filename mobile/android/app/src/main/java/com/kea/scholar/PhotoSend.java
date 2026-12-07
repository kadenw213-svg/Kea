package com.kea.scholar;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * "Send photos to my PC" (mobile/src/photoSend.ts): the person picks photos in Android's own photo picker (no storage
 * permission; only what they pick is shared with Kea), and each goes to their Kea storage as it is, full quality,
 * streamed from the phone's storage to the account server (Hub.upload), never through the app's web code.
 *
 * pick()                  → { photos: [{ id, name, size, type }] } (an empty list when the picker was closed)
 * send({ id, path })      → { status, body, version }, with "progress" events { id, sent, total } on the way
 * stop()                  the upload under way stops; the app sends nothing more
 * forget({ ids })         picked photos Kea no longer needs
 */
@CapacitorPlugin(name = "PhotoSend")
public class PhotoSend extends Plugin {
    /** The picked photos, by id: their address (readable by Kea until the app closes) and size (-1: not known). */
    private final Map<String, Uri> uris = new ConcurrentHashMap<>();
    private final Map<String, Long> sizes = new ConcurrentHashMap<>();
    /** One upload at a time, in the order asked, so the person's connection isn't split between photos. */
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private volatile boolean stopping = false;
    private PowerManager.WakeLock awake;

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i;
        try {
            // (Android's photo picker where the phone has it; Play services' copy or the files picker on older phones.)
            PickVisualMediaRequest req = new PickVisualMediaRequest.Builder().setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE).build();
            i = new ActivityResultContracts.PickMultipleVisualMedia().createIntent(getContext(), req);
        } catch (Exception e) {
            i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("image/*");
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        startActivityForResult(call, i, "onPicked");
    }

    @ActivityCallback
    private void onPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        final List<Uri> got;
        try {
            got = result.getResultCode() == Activity.RESULT_OK ? new ActivityResultContracts.PickMultipleVisualMedia().parseResult(result.getResultCode(), result.getData()) : null;
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
            return;
        }
        new Thread(() -> {
            JSArray out = new JSArray();
            if (got != null) {
                for (Uri u : got) {
                    String id = UUID.randomUUID().toString();
                    String name = null;
                    long size = -1;
                    try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                        if (c != null && c.moveToFirst()) {
                            int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), si = c.getColumnIndex(OpenableColumns.SIZE);
                            if (ni >= 0) name = c.getString(ni);
                            if (si >= 0 && !c.isNull(si)) size = c.getLong(si);
                        }
                    } catch (Exception ignored) {}
                    String type = getContext().getContentResolver().getType(u);
                    uris.put(id, u);
                    sizes.put(id, size);
                    JSObject p = new JSObject();
                    p.put("id", id);
                    p.put("name", name == null ? "" : name);
                    p.put("size", size);
                    p.put("type", type == null ? "" : type);
                    out.put(p);
                }
            }
            JSObject r = new JSObject();
            r.put("photos", out);
            call.resolve(r);
        }).start();
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id", "");
        String path = call.getString("path", "");
        Uri u = uris.get(id);
        if (u == null) {
            call.reject("That photo isn't available any more. Pick it again.");
            return;
        }
        stopping = false;
        queue.execute(() -> {
            long size = sizes.containsKey(id) ? sizes.get(id) : -1;
            stayAwake(true);
            try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
                if (in == null) throw new java.io.IOException("Kea couldn't read that photo.");
                Hub.Answer a = Hub.upload(getContext(), path, in, size, true, (sent) -> {
                    if (stopping) throw new IllegalStateException("Stopped");
                    JSObject p = new JSObject();
                    p.put("id", id);
                    p.put("sent", sent);
                    p.put("total", size);
                    notifyListeners("progress", p);
                });
                JSObject r = new JSObject();
                r.put("status", a.status);
                r.put("body", a.body);
                r.put("version", a.etag);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(stopping ? "Stopped" : String.valueOf(e.getMessage()));
            } finally {
                stayAwake(false);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopping = true;
        call.resolve();
    }

    @PluginMethod
    public void forget(PluginCall call) {
        try {
            org.json.JSONArray ids = call.getArray("ids", new JSArray());
            for (int i = 0; i < ids.length(); i++) {
                uris.remove(ids.getString(i));
                sizes.remove(ids.getString(i));
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    /**
     * While a photo goes up, the phone's processor stays on (the screen may go off or Kea go to the background): at
     * most 30 minutes for one photo, released as soon as it's sent.
     */
    private synchronized void stayAwake(boolean on) {
        try {
            if (on) {
                if (awake == null) {
                    PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                    awake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Kea:PhotoSend");
                    awake.setReferenceCounted(false);
                }
                awake.acquire(30 * 60 * 1000L);
            } else if (awake != null && awake.isHeld()) awake.release();
        } catch (Exception ignored) {}
    }
}
